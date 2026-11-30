/**
 * Web Audio 2.0 Physical Wood-Fire Acoustic Engine (Andy Farnell "Designing Sound" Fire Model)
 * + Seamless Optional Drop-In CC0 Audio Loop Hybrid Support (assets/audio/fireplace.ogg & wind.ogg)
 *
 * Acoustic architecture (ZERO rain-like steady hiss, ZERO artificial game chimes):
 *   1) Lapping Convective Hearth Flames (32-130Hz): Brownian stochastic random-walk envelope
 *      through soft-clipping WaveShaperNode -> warm velvety hearth "whoomp-flub-puff" breath!
 *   2) Stone Hearth Early Reflections (24ms / 47ms subtle stereo delay taps): active in Fireplace
 *      theme for authentic brick chimney acoustics, fades out in open Arctic outdoor theme!
 *   3) Resonant Dry Wood-Fiber Snaps & Pops: 1.5-4.5ms crisp impulse + dual woody cavity modes,
 *      firing in irregular natural bursts separated by calm breathing silence.
 *   4) Sporadic Localized Sap-Steam Vents: brief 90-220ms downward-sweeping micro-hisses from
 *      wood sap pockets (NEVER a continuous rain-like noise floor).
 */

import { clamp, FIRE_MIN, FIRE_MAX } from '../game/state.js';

function makeSoftClipCurve() {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * 1.8);
  }
  return curve;
}

export class SoundscapeEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;
    this.brownBuffer = null;
    this.whiteBuffer = null;

    this.masterGain = null;
    this.compressor = null;
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.roarGain = null;
    this.windGain = null;
    this.sizzleGain = null;
    this.kettleGain = null;
    this.crackleBus = null;
    this.reverbSendGain = null;

    // Stochastic random-walk state for organic convective flame lapping (non-periodic!)
    this.lapEnv = 0.65;
    this.lapTarget = 0.65;
    this.lapTimer = 0.2;
    this.crackleCooldown = 0.55;
    this.burstRemaining = 0;
    this.sapVentCooldown = 2.8;
  }

  ensureInit() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.muted && !document.hidden) {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const sr = ctx.sampleRate;
    const len = sr * 4;

    // 1) Deep warm brownian noise (steep -6dB/oct slope -> zero treble rain hiss)
    const brownBuf = ctx.createBuffer(1, len, sr);
    const bData = brownBuf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.022 * w) / 1.022;
      bData[i] = lastOut * 3.4;
    }
    this.brownBuffer = brownBuf;

    // 2) Crisp white noise (strictly for 2-4ms wood snaps, sap vents, steam & steak sizzle)
    const whiteBuf = ctx.createBuffer(1, sr * 2, sr);
    const wData = whiteBuf.getChannelData(0);
    for (let i = 0; i < wData.length; i++) wData[i] = Math.random() * 2 - 1;
    this.whiteBuffer = whiteBuf;

    // Master bus with soft-knee DynamicsCompressor
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.18;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0.0 : 0.88;
    this.masterGain.connect(this.compressor).connect(ctx.destination);

    // Stone hearth early-reflection chamber (24ms left + 47ms right warm brick taps)
    this.reverbSendGain = ctx.createGain();
    this.reverbSendGain.gain.value = 0.24;
    const revLP = ctx.createBiquadFilter();
    revLP.type = 'lowpass';
    revLP.frequency.value = 1450;

    const dL = ctx.createDelay(0.1); dL.delayTime.value = 0.024;
    const dR = ctx.createDelay(0.1); dR.delayTime.value = 0.047;
    const gL = ctx.createGain(); gL.gain.value = 0.55;
    const gR = ctx.createGain(); gR.gain.value = 0.42;
    this.reverbSendGain.connect(revLP);
    revLP.connect(dL).connect(gL).connect(this.masterGain);
    revLP.connect(dR).connect(gR).connect(this.masterGain);

    // (A) Andy Farnell Lapping Convective Flame Breath (35-125Hz + soft-clip warmth)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = brownBuf;
    rumbleSrc.loop = true;

    const hpSub = ctx.createBiquadFilter();
    hpSub.type = 'highpass';
    hpSub.frequency.value = 32;

    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 95;
    this.rumbleFilter.Q.value = 1.25;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve();

    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.30;
    rumbleSrc.connect(hpSub).connect(this.rumbleFilter).connect(shaper).connect(this.rumbleGain).connect(this.masterGain);
    rumbleSrc.start();

    // (B) Dynamic flame draft whoosh (silent at idle, swells organically on flares/bellows)
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = brownBuf;
    roarSrc.loop = true;
    const roarFilt = ctx.createBiquadFilter();
    roarFilt.type = 'bandpass';
    roarFilt.frequency.value = 210;
    roarFilt.Q.value = 1.5;
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0.012;
    roarSrc.connect(roarFilt).connect(this.roarGain).connect(this.masterGain);
    roarSrc.start();

    // (C) Dry wood-fiber pop & sap-vent bus (fed to dry master + stone hearth reflection)
    this.crackleBus = ctx.createGain();
    this.crackleBus.gain.value = 0.86;
    this.crackleBus.connect(this.masterGain);
    this.crackleBus.connect(this.reverbSendGain);

    // (D) Polar fjord wind (tonal Arctic mountain gust, Aurora theme only)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = brownBuf;
    windSrc.loop = true;
    const wf1 = ctx.createBiquadFilter(); wf1.type = 'bandpass'; wf1.frequency.value = 220; wf1.Q.value = 4.6;
    const wf2 = ctx.createBiquadFilter(); wf2.type = 'bandpass'; wf2.frequency.value = 460; wf2.Q.value = 6.0;

    const lfo1 = ctx.createOscillator(); lfo1.frequency.value = 0.064;
    const lg1 = ctx.createGain(); lg1.gain.value = 82;
    lfo1.connect(lg1).connect(wf1.frequency); lfo1.start();

    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.109;
    const lg2 = ctx.createGain(); lg2.gain.value = 135;
    lfo2.connect(lg2).connect(wf2.frequency); lfo2.start();

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0;
    const windSub2 = ctx.createGain(); windSub2.gain.value = 0.24;
    windSrc.connect(wf1).connect(this.windGain);
    windSrc.connect(wf2).connect(windSub2).connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // (E) Roasting sizzle (strictly active when steak/marshmallow is near heat)
    const sizSrc = ctx.createBufferSource();
    sizSrc.buffer = whiteBuf;
    sizSrc.loop = true;
    const sizFilt = ctx.createBiquadFilter();
    sizFilt.type = 'bandpass';
    sizFilt.frequency.value = 5600;
    sizFilt.Q.value = 1.1;
    this.sizzleGain = ctx.createGain();
    this.sizzleGain.gain.value = 0.0;
    sizSrc.connect(sizFilt).connect(this.sizzleGain).connect(this.masterGain);
    sizSrc.start();

    // (F) Cast-iron kettle gentle simmer
    const ketSrc = ctx.createBufferSource();
    ketSrc.buffer = brownBuf;
    ketSrc.loop = true;
    const ketFilt = ctx.createBiquadFilter();
    ketFilt.type = 'bandpass';
    ketFilt.frequency.value = 1120;
    ketFilt.Q.value = 8.5;
    this.kettleGain = ctx.createGain();
    this.kettleGain.gain.value = 0.0;
    ketSrc.connect(ketFilt).connect(this.kettleGain).connect(this.masterGain);
    ketSrc.start();

    this.initialized = true;
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.initialized) {
      if (!muted) this.ensureInit();
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(muted ? 0.0 : 0.88, now, 0.08);
    if (!muted && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _canPlay() {
    return this.initialized && this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  /**
   * Modal Dry Wood-Fiber Snap & Pop (Farnell physical impulse model)
   */
  playWoodPop(strength = 0.8, sharp = false, pan = 0, whenOffset = 0) {
    if (!this._canPlay() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + whenOffset;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = (sharp ? 3400 : 1850) + Math.random() * 2300;
    filt.Q.value = 3.6 + Math.random() * 3.2;

    const env = ctx.createGain();
    const dur = (sharp ? 0.0024 : 0.0042) + Math.random() * 0.0045;
    const peak = (0.14 + Math.random() * 0.24) * strength;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.0006);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    let targetNode = this.crackleBus;
    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan + (Math.random() - 0.5) * 0.44, -0.82, 0.82);
      panner.connect(this.crackleBus);
      targetNode = panner;
    }

    const hasWoodKnock = !sharp && Math.random() < 0.46;

    src.connect(filt).connect(env).connect(targetNode);
    src.start(now, Math.random() * 1.6, dur + 0.004);
    src.onended = () => {
      src.disconnect();
      filt.disconnect();
      env.disconnect();
      // Only disconnect panner here if no longer-lived wood knock oscillator shares it!
      if (panner && !hasWoodKnock) panner.disconnect();
    };

    // Resonant timber cavity knock on deeper splits
    if (hasWoodKnock) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const f0 = 460 + Math.random() * 480;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.32, now + 0.015);
      const oEnv = ctx.createGain();
      oEnv.gain.setValueAtTime(0.0001, now);
      oEnv.gain.linearRampToValueAtTime(0.058 * strength, now + 0.001);
      oEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.017);
      osc.connect(oEnv).connect(targetNode);
      osc.start(now);
      osc.stop(now + 0.019);
      osc.onended = () => {
        osc.disconnect();
        oEnv.disconnect();
        if (panner) panner.disconnect();
      };
    }
  }

  /**
   * Rare localized wood sap-pocket steam vent (90-210ms brief sweeping hiss, never continuous!)
   */
  playSapVent(strength = 0.7) {
    if (!this._canPlay() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.09 + Math.random() * 0.13;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    const fStart = 3200 + Math.random() * 1800;
    filt.frequency.setValueAtTime(fStart, now);
    filt.frequency.exponentialRampToValueAtTime(fStart * 0.62, now + dur);
    filt.Q.value = 5.5;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.042 * strength, now + dur * 0.22);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filt).connect(env).connect(this.crackleBus);
    src.start(now, Math.random() * 1.4, dur + 0.01);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playWoodPickup() {
    this.ensureInit();
    if (!this._canPlay()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Crisp hollow dry-timber clack + soft bark rub
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const f0 = 230 + Math.random() * 80;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.42, now + 0.048);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.11, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(env).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
    osc.onended = () => { osc.disconnect(); env.disconnect(); };
    this.playWoodPop(0.55, false, -0.55, 0.015);
  }

  playExtinguishBlow() {
    this.ensureInit();
    if (!this._canPlay() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1150, now);
    filt.frequency.exponentialRampToValueAtTime(420, now + 0.32);
    filt.Q.value = 1.4;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.16, now + 0.045);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    src.connect(filt).connect(env).connect(this.masterGain);
    src.start(now, Math.random() * 1.0, 0.36);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playThrowSound(itemId) {
    this.ensureInit();
    if (!this._canPlay()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(itemId === 'paper' ? 660 : 270, now);
    filt.frequency.exponentialRampToValueAtTime(105, now + 0.20);
    filt.Q.value = 1.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.14, now + 0.04);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(filt).connect(env).connect(this.masterGain);
    src.start(now, Math.random() * 2.0, 0.24);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playItemImpact(itemId) {
    if (!this._canPlay()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (itemId === 'oak') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(114, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.15);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.26, now + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.connect(env).connect(this.masterGain);
      osc.start(now); osc.stop(now + 0.18);
      osc.onended = () => { osc.disconnect(); env.disconnect(); };

      this._playFlameWhoosh(175, 330, 1.35, 0.30);
      for (let i = 0; i < 5; i++) {
        this.playWoodPop(1.25 - i * 0.12, i < 3, (Math.random() - 0.5) * 0.4, 0.04 + i * 0.11);
      }
    } else if (itemId === 'pinecone') {
      this._playFlameWhoosh(235, 470, 0.95, 0.28);
      for (let i = 0; i < 9; i++) {
        this.playWoodPop(1.3, true, (Math.random() - 0.5) * 0.5, 0.02 + i * 0.065 + Math.random() * 0.02);
      }
    } else if (itemId === 'paper') {
      this._playFlameWhoosh(310, 175, 0.72, 0.22);
    } else if (itemId === 'salt') {
      // Pure natural powder flare + crystalline crackle (ZERO musical chime!)
      this._playFlameWhoosh(215, 410, 1.15, 0.26);
      for (let i = 0; i < 8; i++) {
        this.playWoodPop(0.85, true, (Math.random() - 0.5) * 0.5, 0.03 + i * 0.075 + Math.random() * 0.03);
      }
    } else if (itemId === 'snowball') {
      const src = ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(2900, now);
      filt.frequency.exponentialRampToValueAtTime(1050, now + 1.25);
      filt.Q.value = 0.85;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.24, now + 0.06);
      env.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
      src.connect(filt).connect(env).connect(this.masterGain);
      src.start(now, Math.random() * 1.0);
      src.stop(now + 1.35);
      src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
    }
  }

  _playFlameWhoosh(fStart, fEnd, dur, peak) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(fStart, now);
    filt.frequency.exponentialRampToValueAtTime(Math.max(55, fEnd), now + dur);
    filt.Q.value = 1.0;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(peak, now + Math.min(0.16, dur * 0.22));
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filt).connect(env).connect(this.masterGain);
    src.start(now, Math.random() * 2.0);
    src.stop(now + dur + 0.05);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playPokeSound(pan = 0) {
    this.ensureInit();
    if (!this._canPlay()) return;
    this._playFlameWhoosh(310, 145, 0.28, 0.20);
    this.playWoodPop(1.15, true, pan, 0);
    this.playWoodPop(0.85, false, pan, 0.05);
  }

  playBellowsBurst() {
    this.ensureInit();
    if (!this._canPlay()) return;
    this._playFlameWhoosh(145, 370, 0.55, 0.26);
  }

  playEnjoySound(isPerfect = false, tool = 'marshmallow') {
    // Organic physical Foley bite-crunch (2 crisp natural bites matching visual eat anim; ZERO game chimes!)
    this.ensureInit();
    if (!this._canPlay() || !this.whiteBuffer) return;
    this._playBiteFoley(0.23, tool, isPerfect ? 1.15 : 0.9);
    this._playBiteFoley(0.53, tool, isPerfect ? 1.05 : 0.85);
  }

  _playBiteFoley(delaySec, tool, strength) {
    const ctx = this.ctx;
    const now = ctx.currentTime + delaySec;
    // Crisp outer caramel/sear crust crunch burst (3 micro-snaps clustered within 45ms)
    const bursts = tool === 'steak' ? 3 : 4;
    for (let i = 0; i < bursts; i++) {
      const t = now + i * 0.016 + Math.random() * 0.008;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = (tool === 'steak' ? 1400 : 2400) + Math.random() * 1600;
      filt.Q.value = tool === 'steak' ? 2.2 : 3.4;
      const env = ctx.createGain();
      const dur = 0.022 + Math.random() * 0.018;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime((0.12 + Math.random() * 0.06) * strength, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(filt).connect(env).connect(this.masterGain);
      src.start(t, Math.random() * 1.2, dur + 0.005);
      src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
    }
    // Soft low bite thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(tool === 'steak' ? 145 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.065);
    const oEnv = ctx.createGain();
    oEnv.gain.setValueAtTime(0.0001, now);
    oEnv.gain.linearRampToValueAtTime(0.09 * strength, now + 0.008);
    oEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    osc.connect(oEnv).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);
    osc.onended = () => { osc.disconnect(); oEnv.disconnect(); };
  }

  update(dt, state) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const stepDt = Math.min(dt, 0.1);
    const effFire = state.fire + state.flare * 0.38;
    const fireNorm = clamp((effFire - FIRE_MIN) / (FIRE_MAX - FIRE_MIN), 0, 1.3);

    // Non-periodic Brownian stochastic flame-lapping envelope (real "whoomp-flub-puff" hearth breath!)
    this.lapTimer -= stepDt;
    if (this.lapTimer <= 0) {
      this.lapTarget = 0.42 + Math.random() * 0.72 + state.flare * 0.25;
      this.lapTimer = 0.09 + Math.random() * 0.28;
    }
    this.lapEnv += (this.lapTarget - this.lapEnv) * (1.0 - Math.exp(-stepDt * 7.5));

    const indoorWarmth = 1.0 - state.themeMix * 0.24;
    const rumbleLevel = (0.18 + fireNorm * 0.34) * indoorWarmth * this.lapEnv;
    this.rumbleGain.gain.setTargetAtTime(rumbleLevel, now, 0.045);
    this.rumbleFilter.frequency.setTargetAtTime(68 + this.lapEnv * 48 + fireNorm * 22, now, 0.06);

    // Stone hearth reflection active indoors, vanishes outdoors in open Arctic snow!
    this.reverbSendGain.gain.setTargetAtTime((1.0 - state.themeMix) * 0.26, now, 0.20);

    // Draft whoosh stays nearly silent at idle, swells organically on flares/bellows/gusts
    const draftBoost = state.flare * 0.18 + Math.abs(state.windGust) * 0.08 + (state.bellowsActive ? 0.12 : 0);
    this.roarGain.gain.setTargetAtTime(0.008 + fireNorm * 0.032 + draftBoost, now, 0.10);
    this.crackleBus.gain.setTargetAtTime(0.58 + fireNorm * 0.44, now, 0.14);
    this.windGain.gain.setTargetAtTime(state.themeMix * (0.19 - fireNorm * 0.03), now, 0.24);

    // Roasting sizzle strictly when steak/marshmallow is near heat
    const sizMult = state.roast.tool === 'steak' ? 0.11 : 0.045;
    this.sizzleGain.gain.setTargetAtTime(state.roast.sizzle * sizMult, now, 0.10);

    // Kettle gentle simmer
    this.kettleGain.gain.setTargetAtTime(state.kettleSimmering ? 0.035 : 0.0, now, 0.35);

    // Clustered modal wood-fiber pops
    this.crackleCooldown -= stepDt;
    if (this.crackleCooldown <= 0) {
      this.playWoodPop(0.55 + 0.65 * fireNorm, Math.random() < 0.42, (Math.random() - 0.5) * 0.55, 0);
      if (this.burstRemaining > 0) {
        this.burstRemaining--;
        this.crackleCooldown = 0.05 + Math.random() * 0.13;
      } else if (Math.random() < 0.35 + fireNorm * 0.18) {
        this.burstRemaining = 1 + Math.floor(Math.random() * 3);
        this.crackleCooldown = 0.07 + Math.random() * 0.14;
      } else {
        this.crackleCooldown = (0.48 + Math.random() * 1.75) / (0.7 + fireNorm * 0.55);
      }
    }

    // Rare localized sap-steam vent
    this.sapVentCooldown -= stepDt;
    if (this.sapVentCooldown <= 0) {
      this.playSapVent(0.5 + 0.6 * fireNorm);
      this.sapVentCooldown = (2.6 + Math.random() * 5.2) / (0.7 + fireNorm * 0.5);
    }
  }
}
