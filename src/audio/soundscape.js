/**
 * Web Audio 2.0 Physical Wood-Fire & Arctic Wind Acoustic Engine
 * (Andy Farnell "Designing Sound" Multi-Layer Fire Model + Paul Kellet Stereo Pink Noise)
 *
 * Acoustic architecture (calibrated warm meeting-room volume, ZERO rain-hiss, ZERO periodic loops):
 *   1) Convective Hearth Flame Lapping (32-130Hz Brown Noise + Soft-Clip WaveShaper):
 *      Non-periodic Brownian random-walk envelope -> velvety "whoomp-flub-puff" hearth breath.
 *   2) Warm Burning-Wood & Ember Body (190-980Hz Stereo Paul Kellet Pink Noise -3dB/oct):
 *      Restrained mid-band glowing-timber breath modulated by live flame convection (zero harsh treble!).
 *   3) 3-Tier Poisson Wood-Fiber Crackle Engine (Spatial Stereo + Indoor Brick Early Reflections):
 *      - Delicate micro-cinder ticks (3.6-6.8kHz, 1.2-2.6ms)
 *      - Crisp dry oak fiber snaps + woody cavity resonance (1.5-3.4kHz + 440-860Hz)
 *      - Rare deep timber stress shifts & hollow splits (240-520Hz)
 *   4) Sporadic Localized Sap-Steam Vents (90-210ms brief downward-sweeping micro-hisses).
 *   5) Aurora Scene Merged Soundscape (Open-Air Campfire + Dual-Layer Stereo Arctic Wind):
 *      - Broad stereo pink-noise snowfield breeze (140-900Hz) + distant fjord formant gusts (185-640Hz)
 *      - Driven by non-periodic stochastic wind-gust swells that organically couple into flame draft!
 */

import { clamp, FIRE_MIN, FIRE_MAX } from '../game/state.js';
import { AudioSupervisor } from './audioSupervisor.js';

const MASTER_GAIN = 0.35; // Ultra-soothing low meeting-room ambient level (~-1.6dB gentler than 0.42)
const PARAM_UPDATE_INTERVAL = 0.065; // ~15Hz continuous AudioParam smoothing (matches 50-450ms TCs, prevents timeline bloat)
const PARAM_PRUNE_INTERVAL = 12.0;   // Prune AudioParam automation queues every 12s for 24/7 O(1) memory stability
const SUPERVISE_INTERVAL_MS = 500;   // Health tick on its own timer, so audio heals even if the picture loop stops
const MAX_ACTIVE_ONESHOTS = 22;      // Hard cap on concurrent crackle/Foley nodes to protect embedded audio threads

function makeSoftClipCurve() {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * 1.75);
  }
  return curve;
}

// Equal-power loop seam crossfade so multi-second noise buffers loop with 0 audible clicks
function crossfadeLoop(data, fadeSamples) {
  const len = data.length;
  const f = Math.min(fadeSamples, Math.floor(len * 0.1));
  for (let i = 0; i < f; i++) {
    const t = i / f;
    const a = Math.sin(t * Math.PI * 0.5);
    const b = Math.cos(t * Math.PI * 0.5);
    const tailIdx = len - f + i;
    data[i] = data[i] * a + data[tailIdx] * b;
  }
}

// True Paul Kellet 7-stage IIR Pink Noise (-3dB/octave) generator — stereo independent channels
function makeStereoPinkChannels(sr, durationSec) {
  const len = Math.floor(sr * durationSec);
  const channels = [new Float32Array(len), new Float32Array(len)];
  const fade = Math.floor(sr * 0.25);

  for (let ch = 0; ch < 2; ch++) {
    const out = channels[ch];
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    // Pre-warm IIR filter state so sample 0 starts settled
    for (let w = 0; w < 256; w++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      b6 = white * 0.115926;
    }
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      out[i] = pink * 0.11;
    }
    crossfadeLoop(out, fade);
  }
  return channels;
}

// Deep warm Stereo Brownian Noise (-6dB/octave) with seamless loop crossfade
function makeStereoBrownChannels(sr, durationSec) {
  const len = Math.floor(sr * durationSec);
  const channels = [new Float32Array(len), new Float32Array(len)];
  const fade = Math.floor(sr * 0.25);

  for (let ch = 0; ch < 2; ch++) {
    const out = channels[ch];
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.021 * w) / 1.021;
      out[i] = last * 3.3;
    }
    crossfadeLoop(out, fade);
  }
  return channels;
}

// Synthesize a warm damped Alpine stone-hearth Stereo Impulse Response (0.48s, <2ms init, 0KB network)
// Glues fire crackles & wood resonance into an authentic physical room like Google Nest spatial audio!
function makeHearthIRChannels(sr) {
  const dur = 0.48;
  const len = Math.floor(sr * dur);
  const channels = [new Float32Array(len), new Float32Array(len)];

  for (let ch = 0; ch < 2; ch++) {
    const out = channels[ch];
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Exponential diffuse stone-room decay + soft early brick reflection cluster (14-42ms)
      const env = Math.exp(-t * 8.2) * (t < 0.008 ? (t / 0.008) : 1.0);
      const n = (Math.random() * 2 - 1) * env;
      // Progressive high-frequency air/stone damping (warmer tail over time)
      const alpha = 0.28 * Math.exp(-t * 3.5) + 0.06;
      lp += alpha * (n - lp);
      out[i] = lp * 0.65;
    }
    // Distinct warm stone-hearth early reflection taps (slightly staggered L/R for spatial width)
    const tap1 = Math.floor(sr * (ch === 0 ? 0.017 : 0.023));
    const tap2 = Math.floor(sr * (ch === 0 ? 0.037 : 0.044));
    if (tap1 < len) out[tap1] += 0.22;
    if (tap2 < len) out[tap2] += 0.14;
  }
  return channels;
}

// Noise is generated once per sample rate and reused by every context rebuild: regenerating ~15 s of
// noise on the main thread for each rebuild stalls the picture on embedded CPUs.
let noiseCache = null;
function getNoiseData(sr) {
  if (noiseCache && noiseCache.sr === sr) return noiseCache;
  const white = new Float32Array(sr * 3);
  for (let i = 0; i < white.length; i++) white[i] = Math.random() * 2 - 1;
  noiseCache = {
    sr,
    brown: makeStereoBrownChannels(sr, 6.0),
    pink: makeStereoPinkChannels(sr, 6.0),
    white: [white],
    ir: makeHearthIRChannels(sr)
  };
  return noiseCache;
}

function bufferFromChannels(ctx, channels) {
  const buf = ctx.createBuffer(channels.length, channels[0].length, ctx.sampleRate);
  for (let ch = 0; ch < channels.length; ch++) buf.copyToChannel(channels[ch], ch);
  return buf;
}

export class SoundscapeEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;
    this.brownBuffer = null;
    this.pinkBuffer = null;
    this.whiteBuffer = null;

    this.masterGain = null;
    this.compressor = null;
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.fireBodyGain = null;
    this.fireBodyFilter = null;
    this.roarGain = null;
    this.windBedGain = null;
    this.windBedFilter = null;
    this.windGustGain = null;
    this.windFormant1 = null;
    this.windFormant2 = null;
    this.sizzleGain = null;
    this.kettleGain = null;
    this.bellowsGain = null;
    this.bellowsFilter = null;
    this.oceanSwellGain = null;
    this.oceanSwellFilter = null;
    this.oceanSurfGain = null;
    this.oceanSurfFilter = null;
    this.oceanSurfDelay = null;
    this.oceanFoamGain = null;
    this.oceanFoamFilter = null;
    this.crackleBus = null;
    this.reverbSendGain = null;

    // Non-periodic multi-timescale stochastic state (fast flame lap + slow 5-11s coal breath + Arctic wind!)
    this.lapEnv = 0.65;
    this.lapTarget = 0.65;
    this.lapTimer = 0.2;

    this.breathEnv = 0.85;
    this.breathTarget = 0.90;
    this.breathTimer = 4.5;

    this.windEnv = 0.42;
    this.windTarget = 0.48;
    this.windTimer = 1.8;

    // 3-tier Poisson crackle & timber-shift schedulers
    this.crackleCooldown = 0.45;
    this.cinderCooldown = 0.22;
    this.timberCooldown = 6.5;
    this.burstRemaining = 0;
    this.sapVentCooldown = 3.2;

    // 24/7 long-run stability & self-healing state (policy lives in AudioSupervisor)
    this.supervisor = new AudioSupervisor();
    this.onEvent = null;          // (type, detail) => void, set by the app for the field event log
    this._everStarted = false;    // true once a user gesture has asked for sound
    this._unsupported = false;    // the browser has no Web Audio at all
    this._superviseTimer = null;
    this._analyser = null;
    this._analyserBuf = null;
    this._loopSources = [];
    this._activeOneShots = 0;
    this._paramAccum = PARAM_UPDATE_INTERVAL; // Apply immediately on first update
    this._pruneAccum = 0;
    this._clockHealthy = true;
    this._recovering = false;
    this._deviceListenerBound = false;
  }

  _emit(type, detail) {
    if (this.onEvent) this.onEvent(type, detail);
  }

  _safeFreq(freq) {
    const nyq = Math.min(18000, ((this.ctx && this.ctx.sampleRate) || 48000) * 0.45);
    return clamp(Number.isFinite(freq) ? freq : 440, 20, nyq);
  }

  _smoothParam(param, value, now, tc, minVal, maxVal, prune) {
    if (!param || !Number.isFinite(value) || !Number.isFinite(now)) return;
    const v = clamp(value, minVal, maxVal);
    try {
      if (prune) {
        if (typeof param.cancelAndHoldAtTime === 'function') {
          param.cancelAndHoldAtTime(now);
        } else {
          param.cancelScheduledValues(now);
          param.setValueAtTime(clamp(Number.isFinite(param.value) ? param.value : v, minVal, maxVal), now);
        }
      }
      param.setTargetAtTime(v, now, tc);
    } catch (_) {}
  }

  _bindDeviceChangeOnce() {
    if (this._deviceListenerBound) return;
    this._deviceListenerBound = true;
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
        navigator.mediaDevices.addEventListener('devicechange', () => {
          this._emit('audio', 'output device changed');
          setTimeout(() => this.supervise(true), 350);
        });
      }
    } catch (_) {}
  }

  _teardown() {
    for (const src of this._loopSources) {
      try { src.stop(); } catch (_) {}
      try { src.disconnect(); } catch (_) {}
    }
    this._loopSources = [];
    this._activeOneShots = 0;

    const oldCtx = this.ctx;
    this.ctx = null;
    this.initialized = false;
    this.brownBuffer = null;
    this.pinkBuffer = null;
    this.whiteBuffer = null;
    this.masterGain = null;
    this.compressor = null;
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.fireBodyGain = null;
    this.fireBodyFilter = null;
    this.roarGain = null;
    this.windBedGain = null;
    this.windBedFilter = null;
    this.windGustGain = null;
    this.windFormant1 = null;
    this.windFormant2 = null;
    this.sizzleGain = null;
    this.kettleGain = null;
    this.bellowsGain = null;
    this.bellowsFilter = null;
    this.oceanSwellGain = null;
    this.oceanSwellFilter = null;
    this.oceanSurfGain = null;
    this.oceanSurfFilter = null;
    this.oceanSurfDelay = null;
    this.oceanFoamGain = null;
    this.oceanFoamFilter = null;
    this.crackleBus = null;
    this.reverbSendGain = null;
    this._analyser = null;

    if (oldCtx) {
      try { oldCtx.onstatechange = null; } catch (_) {}
      if (oldCtx.state !== 'closed' && typeof oldCtx.close === 'function') {
        oldCtx.close().catch(() => {});
      }
    }
  }

  _rebuildContext(reason) {
    if (this._recovering) return;
    this._recovering = true;
    try {
      this._teardown();
      this._paramAccum = PARAM_UPDATE_INTERVAL;
      this._pruneAccum = 0;
      const ok = this._tryBuild();
      // No counter in the text: identical lines fold in the event log (the count is in the debug HUD).
      this._emit('audio', `rebuild (${reason || 'manual'}) ${ok ? 'ok' : 'failed'}`);
    } finally {
      // Count failed attempts too, so a browser that keeps refusing a context is retried with backoff.
      this.supervisor.noteRebuild(performance.now());
      this._recovering = false;
    }
  }

  /** Builds the graph. Never throws: a refused context is reported and retried by the supervisor. */
  _tryBuild() {
    try {
      this._buildGraph();
      return true;
    } catch (err) {
      this._teardown();
      this._emit('audio', `build failed: ${(err && err.message) || err}`);
      return false;
    }
  }

  _readPeak() {
    const an = this._analyser;
    if (!an) return null;
    if (!this._analyserBuf) this._analyserBuf = new Float32Array(an.fftSize);
    const buf = this._analyserBuf;
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      if (v !== v) return NaN;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    return peak;
  }

  /**
   * One health tick: observe, ask the supervisor, act. Runs on its own timer and on user gestures,
   * also while muted, so a context that died silently is already replaced when the user unmutes.
   */
  supervise(force = false) {
    if (!this._everStarted || this._unsupported || this._recovering) return;
    const ctx = this.ctx;
    const hasContext = Boolean(ctx) && this.initialized;
    const decision = this.supervisor.observe({
      nowMs: performance.now(),
      hidden: document.hidden,
      hasContext,
      state: hasContext ? ctx.state : 'closed',
      audioTime: hasContext ? ctx.currentTime : 0,
      peak: hasContext && ctx.state === 'running' ? this._readPeak() : null,
      muted: this.muted
    }, force);
    this._clockHealthy = this.supervisor.clockHealthy;

    if (decision.action === 'resume') {
      ctx.resume().catch((err) => this._emit('audio', `resume refused: ${(err && err.message) || err}`));
    } else if (decision.action === 'kick') {
      this._emit('audio', 'clock stalled: suspend/resume kick');
      ctx.suspend()
        .then(() => {
          if (this.ctx === ctx && !document.hidden) return ctx.resume();
          return undefined;
        })
        .catch((err) => this._emit('audio', `kick failed: ${(err && err.message) || err}`));
    } else if (decision.action === 'rebuild') {
      this._rebuildContext(decision.reason);
    }
  }

  // Kept for callers in the app: "check now, a user gesture may be in progress".
  checkHealth(force = false) {
    this.supervise(force);
  }

  ensureInit() {
    if (this._unsupported) return;
    if (!this._everStarted) {
      this._everStarted = true;
      this._superviseTimer = setInterval(() => this.supervise(false), SUPERVISE_INTERVAL_MS);
      if (this._tryBuild()) this._emit('audio', 'started');
      return;
    }
    // Already started: a gesture is the best moment to resume, or to retry a build that was refused.
    this.supervise(true);
  }

  _buildGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      this._unsupported = true;
      throw new Error('Web Audio is not available in this browser');
    }

    const ctx = new AudioCtx();
    this.ctx = ctx;
    this._loopSources = [];
    this._bindDeviceChangeOnce();

    ctx.onstatechange = () => {
      if (this.ctx !== ctx) return;
      this._emit('audio', `state ${ctx.state}`);
    };


    // 1) 6-second seamless Stereo Brownian (-6dB/oct) & Paul Kellet Pink (-3dB/oct) noise buffers
    const noise = getNoiseData(ctx.sampleRate);
    this.brownBuffer = bufferFromChannels(ctx, noise.brown);
    this.pinkBuffer = bufferFromChannels(ctx, noise.pink);

    // 2) 3-second crisp white noise strictly for 1.2-6ms snaps, micro-cinders, sap vents, sizzle & Foley
    const whiteBuf = bufferFromChannels(ctx, noise.white);
    this.whiteBuffer = whiteBuf;

    // Master bus: Google-Nest-inspired Psychoacoustic Fatigue-Free Warmth EQ + Soft-Knee Compressor
    // Gentle dip around ear-canal fatigue resonance (3.1kHz) + silky high shelf -> hours of velvety listening!
    const comfortDip = ctx.createBiquadFilter();
    comfortDip.type = 'peaking';
    comfortDip.frequency.value = 3100;
    comfortDip.Q.value = 1.1;
    comfortDip.gain.value = -3.2;

    const airSoft = ctx.createBiquadFilter();
    airSoft.type = 'highshelf';
    airSoft.frequency.value = 6800;
    airSoft.gain.value = -3.0;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 20;
    this.compressor.ratio.value = 3.5;
    this.compressor.attack.value = 0.006;
    this.compressor.release.value = 0.22;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0.0 : MASTER_GAIN;
    this.masterGain.connect(comfortDip).connect(airSoft).connect(this.compressor).connect(ctx.destination);

    // Output tap for the supervisor: detects "clock runs but nothing (or NaN) comes out".
    this._analyser = ctx.createAnalyser();
    this._analyser.fftSize = 256;
    this.compressor.connect(this._analyser);

    // True Stereo ConvolverNode Stone-Hearth Spatial Chamber (0.48s synthetic warm IR; fades to 0 outdoors!)
    this.reverbSendGain = ctx.createGain();
    this.reverbSendGain.gain.value = 0.30;
    const revLP = ctx.createBiquadFilter();
    revLP.type = 'lowpass';
    revLP.frequency.value = 1650;
    const convolver = ctx.createConvolver();
    convolver.buffer = bufferFromChannels(ctx, noise.ir);
    this.reverbSendGain.connect(revLP).connect(convolver).connect(this.masterGain);

    // (A) Andy Farnell Convective Flame Lapping (34-128Hz Stereo Brown Noise + Soft-Clip Warmth)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.brownBuffer;
    rumbleSrc.loop = true;

    const hpSub = ctx.createBiquadFilter();
    hpSub.type = 'highpass';
    hpSub.frequency.value = 34;

    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 92;
    this.rumbleFilter.Q.value = 1.15;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve();

    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.26;
    rumbleSrc.connect(hpSub).connect(this.rumbleFilter).connect(shaper).connect(this.rumbleGain).connect(this.masterGain);
    rumbleSrc.start();

    // (B) Warm Burning-Timber & Glowing-Ember Pink Noise Body (190-980Hz, -3dB/oct — ZERO rain-hiss treble!)
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.pinkBuffer;
    bodySrc.loop = true;

    const bodyHP = ctx.createBiquadFilter();
    bodyHP.type = 'highpass';
    bodyHP.frequency.value = 185;

    this.fireBodyFilter = ctx.createBiquadFilter();
    this.fireBodyFilter.type = 'lowpass';
    this.fireBodyFilter.frequency.value = 760;
    this.fireBodyFilter.Q.value = 0.72;

    this.fireBodyGain = ctx.createGain();
    this.fireBodyGain.gain.value = 0.075;
    bodySrc.connect(bodyHP).connect(this.fireBodyFilter).connect(this.fireBodyGain).connect(this.masterGain);
    this.fireBodyGain.connect(this.reverbSendGain);
    bodySrc.start();

    // (C) Dynamic flame draft whoosh (quiet at idle, swells organically on flares/bellows/Arctic gusts)
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.pinkBuffer;
    roarSrc.loop = true;
    const roarFilt = ctx.createBiquadFilter();
    roarFilt.type = 'bandpass';
    roarFilt.frequency.value = 230;
    roarFilt.Q.value = 1.25;
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0.015;
    roarSrc.connect(roarFilt).connect(this.roarGain).connect(this.masterGain);
    roarSrc.start();

    // (D) 3-Tier Wood-Fiber Crackle & Timber Pop Bus (dry + stone hearth reflection)
    this.crackleBus = ctx.createGain();
    this.crackleBus.gain.value = 0.78;
    this.crackleBus.connect(this.masterGain);
    this.crackleBus.connect(this.reverbSendGain);

    // (E1) Aurora Broad Stereo Arctic Snowfield Breeze (Pink Noise 140-850Hz — wide, silky, non-periodic!)
    const windBedSrc = ctx.createBufferSource();
    windBedSrc.buffer = this.pinkBuffer;
    windBedSrc.loop = true;
    const windBedHP = ctx.createBiquadFilter();
    windBedHP.type = 'highpass';
    windBedHP.frequency.value = 140;
    this.windBedFilter = ctx.createBiquadFilter();
    this.windBedFilter.type = 'lowpass';
    this.windBedFilter.frequency.value = 640;
    this.windBedFilter.Q.value = 0.85;
    this.windBedGain = ctx.createGain();
    this.windBedGain.gain.value = 0.0;
    windBedSrc.connect(windBedHP).connect(this.windBedFilter).connect(this.windBedGain).connect(this.masterGain);
    windBedSrc.start(0, 1.3);

    // (E2) Aurora Distant Fjord Mountain Wind Gust Formants (dual warm resonant air-sweep bands)
    const windGustSrc = ctx.createBufferSource();
    windGustSrc.buffer = this.pinkBuffer;
    windGustSrc.loop = true;
    this.windFormant1 = ctx.createBiquadFilter();
    this.windFormant1.type = 'bandpass';
    this.windFormant1.frequency.value = 240;
    this.windFormant1.Q.value = 2.2;
    this.windFormant2 = ctx.createBiquadFilter();
    this.windFormant2.type = 'bandpass';
    this.windFormant2.frequency.value = 490;
    this.windFormant2.Q.value = 2.8;

    this.windGustGain = ctx.createGain();
    this.windGustGain.gain.value = 0.0;
    const windSub2 = ctx.createGain();
    windSub2.gain.value = 0.42;
    windGustSrc.connect(this.windFormant1).connect(this.windGustGain);
    windGustSrc.connect(this.windFormant2).connect(windSub2).connect(this.windGustGain);
    this.windGustGain.connect(this.masterGain);
    windGustSrc.start(0, 3.1);

    // (F) Roasting sizzle (strictly active when steak/marshmallow is near heat)
    const sizSrc = ctx.createBufferSource();
    sizSrc.buffer = whiteBuf;
    sizSrc.loop = true;
    const sizFilt = ctx.createBiquadFilter();
    sizFilt.type = 'bandpass';
    sizFilt.frequency.value = 5400;
    sizFilt.Q.value = 1.15;
    this.sizzleGain = ctx.createGain();
    this.sizzleGain.gain.value = 0.0;
    sizSrc.connect(sizFilt).connect(this.sizzleGain).connect(this.masterGain);
    sizSrc.start();

    // (G) Cast-iron kettle gentle simmer
    const ketSrc = ctx.createBufferSource();
    ketSrc.buffer = this.brownBuffer;
    ketSrc.loop = true;
    const ketFilt = ctx.createBiquadFilter();
    ketFilt.type = 'bandpass';
    ketFilt.frequency.value = 1120;
    ketFilt.Q.value = 8.5;
    this.kettleGain = ctx.createGain();
    this.kettleGain.gain.value = 0.0;
    ketSrc.connect(ketFilt).connect(this.kettleGain).connect(this.masterGain);
    ketSrc.start();

    // (H) Continuous Pressurized Bellows Air-Jet Bus (leather nozzle airflow sweeping into glowing coals!)
    const belSrc = ctx.createBufferSource();
    belSrc.buffer = this.pinkBuffer;
    belSrc.loop = true;
    this.bellowsFilter = ctx.createBiquadFilter();
    this.bellowsFilter.type = 'bandpass';
    this.bellowsFilter.frequency.value = 340;
    this.bellowsFilter.Q.value = 1.35;
    const belAirFilt = ctx.createBiquadFilter();
    belAirFilt.type = 'bandpass';
    belAirFilt.frequency.value = 1480;
    belAirFilt.Q.value = 1.8;
    const belAirSub = ctx.createGain();
    belAirSub.gain.value = 0.34;
    this.bellowsGain = ctx.createGain();
    this.bellowsGain.gain.value = 0.0;
    belSrc.connect(this.bellowsFilter).connect(this.bellowsGain);
    belSrc.connect(belAirFilt).connect(belAirSub).connect(this.bellowsGain);
    this.bellowsGain.connect(this.masterGain);
    belSrc.start(0, 2.2);

    // (I) Starry Night Beach 3-Layer Synced Stereo Ocean Surf (0 new buffers — reuses brownBuffer & pinkBuffer!)
    // (I1) Far Deep Sub-Swell (Stereo Brown Noise, 40-155Hz, ~22% share)
    const swSrc = ctx.createBufferSource();
    swSrc.buffer = this.brownBuffer;
    swSrc.loop = true;
    const swHP = ctx.createBiquadFilter();
    swHP.type = 'highpass';
    swHP.frequency.value = 38;
    this.oceanSwellFilter = ctx.createBiquadFilter();
    this.oceanSwellFilter.type = 'lowpass';
    this.oceanSwellFilter.frequency.value = 85;
    this.oceanSwellFilter.Q.value = 0.85;
    this.oceanSwellGain = ctx.createGain();
    this.oceanSwellGain.gain.value = 0.0;
    swSrc.connect(swHP).connect(this.oceanSwellFilter).connect(this.oceanSwellGain).connect(this.masterGain);
    swSrc.start(0, 0.8);

    // (I2) Near Breaking Surf Body (Stereo Pink Noise, 180-1550Hz + 0.35-0.65s L/R shoreline sweep delay, ~46% share)
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = this.pinkBuffer;
    surfSrc.loop = true;
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    this.oceanSurfDelay = ctx.createDelay(1.0);
    this.oceanSurfDelay.delayTime.value = 0.45;
    surfSrc.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(this.oceanSurfDelay, 1);
    this.oceanSurfDelay.connect(merger, 0, 1);

    const surfHP = ctx.createBiquadFilter();
    surfHP.type = 'highpass';
    surfHP.frequency.value = 155;
    this.oceanSurfFilter = ctx.createBiquadFilter();
    this.oceanSurfFilter.type = 'lowpass';
    this.oceanSurfFilter.frequency.value = 420;
    this.oceanSurfFilter.Q.value = 0.80;
    this.oceanSurfGain = ctx.createGain();
    this.oceanSurfGain.gain.value = 0.0;
    merger.connect(surfHP).connect(this.oceanSurfFilter).connect(this.oceanSurfGain).connect(this.masterGain);
    surfSrc.start(0, 2.7);

    // (I3) Receding Sand Foam Fizz (High-Band Stereo Pink Noise, 1600-3400Hz tail, ~12% share)
    const foamSrc = ctx.createBufferSource();
    foamSrc.buffer = this.pinkBuffer;
    foamSrc.loop = true;
    this.oceanFoamFilter = ctx.createBiquadFilter();
    this.oceanFoamFilter.type = 'bandpass';
    this.oceanFoamFilter.frequency.value = 2300;
    this.oceanFoamFilter.Q.value = 0.85;
    this.oceanFoamGain = ctx.createGain();
    this.oceanFoamGain.gain.value = 0.0;
    foamSrc.connect(this.oceanFoamFilter).connect(this.oceanFoamGain).connect(this.masterGain);
    foamSrc.start(0, 4.4);

    this._loopSources = [
      rumbleSrc, bodySrc, roarSrc, windBedSrc, windGustSrc,
      sizSrc, ketSrc, belSrc, swSrc, surfSrc, foamSrc
    ];

    this.initialized = true;
    if (!document.hidden && ctx.state === 'suspended') {
      ctx.resume().catch((err) => this._emit('audio', `resume refused: ${(err && err.message) || err}`));
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    this.supervise(true);
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this._everStarted) {
      if (!muted) this.ensureInit();
      return;
    }
    if (this.initialized && this.ctx && this.ctx.state !== 'closed') {
      this._smoothParam(this.masterGain.gain, muted ? 0.0 : MASTER_GAIN, this.ctx.currentTime, 0.08, 0.0, 1.0, true);
    }
    if (!muted) {
      // The user expects sound now: decide within a fraction of a second whether this context is alive.
      this.supervisor.requestFastCheck();
      this.supervise(true);
    }
  }

  _canPlay() {
    return this.initialized && this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  _canSpawnOneShot() {
    return this._canPlay() && this._clockHealthy && this._activeOneShots < MAX_ACTIVE_ONESHOTS;
  }

  _trackOneShot(node, cleanupFn) {
    this._activeOneShots++;
    let done = false;
    node.onended = () => {
      if (done) return;
      done = true;
      this._activeOneShots = Math.max(0, this._activeOneShots - 1);
      try { cleanupFn(); } catch (_) {}
    };
  }

  /**
   * Tier 1: Delicate dry-bark / glowing-cinder micro-tick (1.2-2.6ms, very subtle texture)
   */
  playMicroCinder(strength = 0.5, pan = 0) {
    if (!this._canSpawnOneShot() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = this._safeFreq(3600 + Math.random() * 3200);
    filt.Q.value = 4.2 + Math.random() * 3.0;

    const env = ctx.createGain();
    const dur = 0.0014 + Math.random() * 0.0018;
    const peak = Math.max(0.0002, (0.045 + Math.random() * 0.055) * strength);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.0004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    let target = this.crackleBus;
    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan + (Math.random() - 0.5) * 0.65, -0.85, 0.85);
      panner.connect(this.crackleBus);
      target = panner;
    }
    src.connect(filt).connect(env).connect(target);
    src.start(now, Math.random() * 2.4, dur + 0.003);
    this._trackOneShot(src, () => {
      src.disconnect(); filt.disconnect(); env.disconnect();
      if (panner) panner.disconnect();
    });
  }

  /**
   * Tier 2: Modal Dry Wood-Fiber Snap & Pop (Farnell physical impulse + woody cavity resonance)
   */
  playWoodPop(strength = 0.8, sharp = false, pan = 0, whenOffset = 0) {
    if (!this._canSpawnOneShot() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + whenOffset;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = this._safeFreq((sharp ? 2900 : 1550) + Math.random() * 2100);
    filt.Q.value = 3.2 + Math.random() * 3.0;

    const env = ctx.createGain();
    const dur = (sharp ? 0.0024 : 0.0044) + Math.random() * 0.0042;
    const peak = Math.max(0.0002, (0.12 + Math.random() * 0.20) * strength);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.0006);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    let targetNode = this.crackleBus;
    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan + (Math.random() - 0.5) * 0.48, -0.82, 0.82);
      panner.connect(this.crackleBus);
      targetNode = panner;
    }

    const hasWoodKnock = !sharp && Math.random() < 0.52;

    src.connect(filt).connect(env).connect(targetNode);
    src.start(now, Math.random() * 2.2, dur + 0.004);
    this._trackOneShot(src, () => {
      src.disconnect();
      filt.disconnect();
      env.disconnect();
      if (panner && !hasWoodKnock) panner.disconnect();
    });

    // Resonant timber cavity knock on deeper oak splits
    if (hasWoodKnock) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const f0 = 420 + Math.random() * 440;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.34, now + 0.016);
      const oEnv = ctx.createGain();
      oEnv.gain.setValueAtTime(0.0001, now);
      oEnv.gain.linearRampToValueAtTime(0.052 * strength, now + 0.0012);
      oEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
      osc.connect(oEnv).connect(targetNode);
      osc.start(now);
      osc.stop(now + 0.020);
      this._trackOneShot(osc, () => {
        osc.disconnect();
        oEnv.disconnect();
        if (panner) panner.disconnect();
      });
    }
  }

  /**
   * Tier 3: Rare deep burning-log stress split & hollow settle knock
   */
  playTimberShift(strength = 0.7) {
    if (!this._canSpawnOneShot()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pan = (Math.random() - 0.5) * 0.45;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const f0 = 240 + Math.random() * 220;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.36, now + 0.042);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.068 * strength, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
    osc.connect(env).connect(this.crackleBus);
    osc.start(now);
    osc.stop(now + 0.052);
    this._trackOneShot(osc, () => { osc.disconnect(); env.disconnect(); });
    // Followed immediately by 2 dry splitting fibers
    this.playWoodPop(0.65 * strength, true, pan, 0.012);
    this.playWoodPop(0.48 * strength, false, pan, 0.045);
  }

  /**
   * Rare localized wood sap-pocket steam vent (90-210ms brief sweeping hiss, never continuous!)
   */
  playSapVent(strength = 0.65) {
    if (!this._canSpawnOneShot() || !this.whiteBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.09 + Math.random() * 0.13;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    const fStart = this._safeFreq(2600 + Math.random() * 1600);
    filt.frequency.setValueAtTime(fStart, now);
    filt.frequency.exponentialRampToValueAtTime(this._safeFreq(fStart * 0.58), now + dur);
    filt.Q.value = 5.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.036 * strength, now + dur * 0.22);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filt).connect(env).connect(this.crackleBus);
    src.start(now, Math.random() * 2.2, dur + 0.01);
    this._trackOneShot(src, () => { src.disconnect(); filt.disconnect(); env.disconnect(); });
  }

  playWoodPickup() {
    this.ensureInit();
    if (!this._canPlay()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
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
    src.start(now, Math.random() * 1.5, 0.36);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playThrowSound(itemId) {
    this.ensureInit();
    if (!this._canPlay()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = itemId === 'paper' ? this.pinkBuffer : this.brownBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(itemId === 'paper' ? 920 : 270, now);
    filt.frequency.exponentialRampToValueAtTime(itemId === 'paper' ? 380 : 105, now + 0.22);
    filt.Q.value = 1.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(itemId === 'paper' ? 0.11 : 0.14, now + 0.04);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(filt).connect(env).connect(this.masterGain);
    src.start(now, Math.random() * 3.0, 0.26);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };

    // Signature crisp parchment crinkle-flutter on letter toss!
    if (itemId === 'paper' && this.whiteBuffer) {
      for (let i = 0; i < 3; i++) {
        const t = now + i * 0.055 + Math.random() * 0.02;
        const cSrc = ctx.createBufferSource();
        cSrc.buffer = this.whiteBuffer;
        const cFilt = ctx.createBiquadFilter();
        cFilt.type = 'bandpass';
        cFilt.frequency.value = 2600 + Math.random() * 1900;
        cFilt.Q.value = 2.6;
        const cEnv = ctx.createGain();
        const dur = 0.028 + Math.random() * 0.02;
        cEnv.gain.setValueAtTime(0.0001, t);
        cEnv.gain.linearRampToValueAtTime(0.065, t + 0.005);
        cEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        cSrc.connect(cFilt).connect(cEnv).connect(this.masterGain);
        cSrc.start(t, Math.random() * 2.0, dur + 0.005);
        cSrc.onended = () => { cSrc.disconnect(); cFilt.disconnect(); cEnv.disconnect(); };
      }
    }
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
      env.gain.linearRampToValueAtTime(0.24, now + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.connect(env).connect(this.masterGain);
      osc.start(now); osc.stop(now + 0.18);
      osc.onended = () => { osc.disconnect(); env.disconnect(); };

      this._playFlameWhoosh(175, 330, 1.35, 0.26);
      for (let i = 0; i < 5; i++) {
        this.playWoodPop(1.2 - i * 0.12, i < 3, (Math.random() - 0.5) * 0.4, 0.04 + i * 0.11);
      }
    } else if (itemId === 'pinecone') {
      this._playFlameWhoosh(235, 470, 0.95, 0.25);
      for (let i = 0; i < 9; i++) {
        this.playWoodPop(1.25, true, (Math.random() - 0.5) * 0.5, 0.02 + i * 0.065 + Math.random() * 0.02);
      }
    } else if (itemId === 'paper') {
      // Signature parchment flash-ignition whoosh (airy upward-then-downward flame catch) + brittle paper crackle!
      const pSrc = ctx.createBufferSource();
      pSrc.buffer = this.pinkBuffer;
      pSrc.loop = true;
      const pFilt = ctx.createBiquadFilter();
      pFilt.type = 'bandpass';
      pFilt.frequency.setValueAtTime(380, now);
      pFilt.frequency.exponentialRampToValueAtTime(1180, now + 0.14);
      pFilt.frequency.exponentialRampToValueAtTime(240, now + 1.05);
      pFilt.Q.value = 1.15;
      const pEnv = ctx.createGain();
      pEnv.gain.setValueAtTime(0.001, now);
      pEnv.gain.linearRampToValueAtTime(0.26, now + 0.10);
      pEnv.gain.exponentialRampToValueAtTime(0.001, now + 1.10);
      pSrc.connect(pFilt).connect(pEnv).connect(this.masterGain);
      pSrc.start(now, Math.random() * 3.0);
      pSrc.stop(now + 1.14);
      pSrc.onended = () => { pSrc.disconnect(); pFilt.disconnect(); pEnv.disconnect(); };

      // Delicate brittle burning-paper crackles over 1.0s as the letter curls into rising ash!
      if (this.whiteBuffer) {
        for (let i = 0; i < 8; i++) {
          const t = now + 0.08 + i * 0.11 + Math.random() * 0.05;
          const bSrc = ctx.createBufferSource();
          bSrc.buffer = this.whiteBuffer;
          const bFilt = ctx.createBiquadFilter();
          bFilt.type = 'bandpass';
          bFilt.frequency.value = 3400 + Math.random() * 2600;
          bFilt.Q.value = 3.2;
          const bEnv = ctx.createGain();
          const dur = 0.012 + Math.random() * 0.016;
          bEnv.gain.setValueAtTime(0.0001, t);
          bEnv.gain.linearRampToValueAtTime(0.075 * (1.0 - i * 0.08), t + 0.002);
          bEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          bSrc.connect(bFilt).connect(bEnv).connect(this.crackleBus);
          bSrc.start(t, Math.random() * 2.2, dur + 0.004);
          bSrc.onended = () => { bSrc.disconnect(); bFilt.disconnect(); bEnv.disconnect(); };
        }
      }
    } else if (itemId === 'salt') {
      this._playFlameWhoosh(230, 480, 1.15, 0.24);
      for (let i = 0; i < 10; i++) {
        this.playWoodPop(0.85, true, (Math.random() - 0.5) * 0.65, 0.02 + i * 0.065 + Math.random() * 0.03);
      }
      // Subtle ethereal crystalline shimmer fizz as mineral salts vaporize into colored flame
      if (this.whiteBuffer) {
        const sSrc = ctx.createBufferSource();
        sSrc.buffer = this.whiteBuffer;
        const sFilt = ctx.createBiquadFilter();
        sFilt.type = 'bandpass';
        sFilt.frequency.setValueAtTime(5200, now);
        sFilt.frequency.exponentialRampToValueAtTime(7400, now + 0.45);
        sFilt.Q.value = 4.5;
        const sEnv = ctx.createGain();
        sEnv.gain.setValueAtTime(0.0001, now);
        sEnv.gain.linearRampToValueAtTime(0.065, now + 0.05);
        sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
        sSrc.connect(sFilt).connect(sEnv).connect(this.masterGain);
        sSrc.start(now, Math.random() * 1.5, 0.68);
        sSrc.onended = () => { sSrc.disconnect(); sFilt.disconnect(); sEnv.disconnect(); };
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
      env.gain.linearRampToValueAtTime(0.22, now + 0.06);
      env.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
      src.connect(filt).connect(env).connect(this.masterGain);
      src.start(now, Math.random() * 1.5);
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
    src.start(now, Math.random() * 3.0);
    src.stop(now + dur + 0.05);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playPokeSound(pan = 0) {
    this.ensureInit();
    if (!this._canPlay()) return;
    this._playFlameWhoosh(310, 145, 0.28, 0.18);
    this.playWoodPop(1.10, true, pan, 0);
    this.playWoodPop(0.82, false, pan, 0.05);
  }

  playBellowsBurst() {
    this.ensureInit();
    if (!this._canPlay()) return;
    // Initial crisp pressurized nozzle blast + 2 immediate coal pops
    this._playFlameWhoosh(180, 520, 0.42, 0.22);
    this.playWoodPop(0.95, true, 0.15, 0.05);
    this.playWoodPop(0.75, false, 0.28, 0.14);
  }

  playBellowsRelease() {
    if (!this._canPlay() || !this.pinkBuffer) return;
    // Subtle soft leather-valve air intake sigh when bellows handles open back up
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(520, now);
    filt.frequency.exponentialRampToValueAtTime(240, now + 0.24);
    filt.Q.value = 1.8;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.055, now + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    src.connect(filt).connect(env).connect(this.masterGain);
    src.start(now, Math.random() * 3.0, 0.28);
    src.onended = () => { src.disconnect(); filt.disconnect(); env.disconnect(); };
  }

  playEnjoySound(isPerfect = false, tool = 'marshmallow') {
    this.ensureInit();
    if (!this._canPlay() || !this.whiteBuffer || !this.pinkBuffer) return;
    // Organic restrained Foley synced to the 1.35s foreground slide-off enjoyment (ZERO cartoon sine-bloops!)
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const str = isPerfect ? 1.0 : 0.82;

    // 1) Gentle warm air-movement / lift away from the hearth (0.04s -> 0.36s)
    const liftSrc = ctx.createBufferSource();
    liftSrc.buffer = this.pinkBuffer;
    const liftFilt = ctx.createBiquadFilter();
    liftFilt.type = 'bandpass';
    liftFilt.frequency.setValueAtTime(this._safeFreq(420), now);
    liftFilt.frequency.exponentialRampToValueAtTime(this._safeFreq(260), now + 0.32);
    liftFilt.Q.value = 1.2;
    const liftEnv = ctx.createGain();
    liftEnv.gain.setValueAtTime(0.0001, now);
    liftEnv.gain.linearRampToValueAtTime(0.048 * str, now + 0.08);
    liftEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    liftSrc.connect(liftFilt).connect(liftEnv).connect(this.masterGain);
    liftSrc.start(now, Math.random() * 2.5, 0.36);
    this._trackOneShot(liftSrc, () => { liftSrc.disconnect(); liftFilt.disconnect(); liftEnv.disconnect(); });

    // 2) Authentic subtle culinary texture right as food slides off the skewer (~0.32s)
    const tSlide = now + 0.30;
    if (tool === 'steak') {
      // Soft fading hot seared-crust sizzle + delicate muted forged-steel prong slide
      const sSrc = ctx.createBufferSource();
      sSrc.buffer = this.whiteBuffer;
      const sFilt = ctx.createBiquadFilter();
      sFilt.type = 'bandpass';
      sFilt.frequency.setValueAtTime(this._safeFreq(4600), tSlide);
      sFilt.frequency.exponentialRampToValueAtTime(this._safeFreq(2400), tSlide + 0.42);
      sFilt.Q.value = 1.6;
      const sEnv = ctx.createGain();
      sEnv.gain.setValueAtTime(0.0001, tSlide);
      sEnv.gain.linearRampToValueAtTime(0.052 * str, tSlide + 0.04);
      sEnv.gain.exponentialRampToValueAtTime(0.0001, tSlide + 0.44);
      sSrc.connect(sFilt).connect(sEnv).connect(this.masterGain);
      sSrc.start(tSlide, Math.random() * 1.5, 0.46);
      this._trackOneShot(sSrc, () => { sSrc.disconnect(); sFilt.disconnect(); sEnv.disconnect(); });
    } else {
      // Delicate caramelized-sugar crust micro-crackle as toasted marshmallow pulls cleanly off wooden twig
      for (let i = 0; i < 4; i++) {
        const t = tSlide + i * 0.042 + Math.random() * 0.018;
        const cSrc = ctx.createBufferSource();
        cSrc.buffer = this.whiteBuffer;
        const cFilt = ctx.createBiquadFilter();
        cFilt.type = 'bandpass';
        cFilt.frequency.value = this._safeFreq(2800 + Math.random() * 2200);
        cFilt.Q.value = 3.8;
        const cEnv = ctx.createGain();
        const dur = 0.014 + Math.random() * 0.012;
        cEnv.gain.setValueAtTime(0.0001, t);
        cEnv.gain.linearRampToValueAtTime(0.042 * str * (1.0 - i * 0.16), t + 0.002);
        cEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        cSrc.connect(cFilt).connect(cEnv).connect(this.masterGain);
        cSrc.start(t, Math.random() * 1.8, dur + 0.005);
        this._trackOneShot(cSrc, () => { cSrc.disconnect(); cFilt.disconnect(); cEnv.disconnect(); });
      }
    }
  }

  update(dt, state) {
    if (!this.initialized || this.muted || document.hidden) return;
    const stepDt = Math.min(Math.max(dt || 0, 0), 0.1);

    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;

    const effFire = state.fire + state.flare * 0.38;
    const fireNorm = clamp((effFire - FIRE_MIN) / (FIRE_MAX - FIRE_MIN), 0, 1.3);
    const fireplaceMix = state.getThemeWeight(0);
    const auroraMix = state.getThemeWeight(1);
    const beachMix = state.getThemeWeight(2);
    const bp = state.bellowsPressure || 0;

    // 1) Non-periodic Brownian stochastic flame-lapping envelope ("whoomp-flub-puff" wood-fire breath!)
    this.lapTimer -= stepDt;
    if (this.lapTimer <= 0) {
      this.lapTarget = 0.42 + Math.random() * 0.72 + state.flare * 0.25;
      this.lapTimer = 0.09 + Math.random() * 0.26;
    }
    this.lapEnv += (this.lapTarget - this.lapEnv) * (1.0 - Math.exp(-stepDt * 7.2));

    // 1b) Slow 5-11s deep coal-bed thermal breath (prevents any flat static floor over hours!)
    this.breathTimer -= stepDt;
    if (this.breathTimer <= 0) {
      this.breathTarget = 0.76 + Math.random() * 0.36;
      this.breathTimer = 4.8 + Math.random() * 6.2;
    }
    this.breathEnv += (this.breathTarget - this.breathEnv) * (1.0 - Math.exp(-stepDt * 0.38));

    // 2) Non-periodic Arctic wind gust swell generator (natural 2.2-6.5s snowfield gusts!)
    this.windTimer -= stepDt;
    if (this.windTimer <= 0) {
      // Occasional deeper coastal gusts mixed with calm breathing lulls
      const gustBurst = Math.random() < 0.34 ? (0.68 + Math.random() * 0.32) : (0.24 + Math.random() * 0.40);
      this.windTarget = gustBurst;
      this.windTimer = 2.0 + Math.random() * 4.6;
    }
    this.windEnv += (this.windTarget - this.windEnv) * (1.0 - Math.exp(-stepDt * 0.85));

    // Dynamic acoustic hierarchy per scene:
    // - Scene 0 Fireplace: Wood fire is primary protagonist (100% fire + stone-hearth reverb)
    // - Scene 1 Aurora:    Arctic wind is primary protagonist; campfire is gentle warm support (~36% idle -> warms on interaction)
    // - Scene 2 Beach:     Ocean surf is primary protagonist; campfire is a delicate subtle whisper (~16% idle -> warms on interaction)
    const interactWarmup = clamp(
      state.flare * 1.15 + bp * 0.95 + state.roast.sizzle * 0.75 + Math.max(0, state.fire - 0.66) * 1.1,
      0, 1
    );
    const auroraFireScale = 0.36 + 0.42 * interactWarmup;
    const beachFireScale  = 0.16 + 0.42 * interactWarmup;
    const firePresence = (fireplaceMix * 1.0 + auroraMix * auroraFireScale + beachMix * beachFireScale) * this.breathEnv;

    // Throttle continuous AudioParam updates to ~15Hz & prune timelines every 12s -> O(1) memory over 24/7 runs!
    this._paramAccum += stepDt;
    this._pruneAccum += stepDt;
    if (this._paramAccum >= PARAM_UPDATE_INTERVAL) {
      this._paramAccum = 0;
      const prune = this._pruneAccum >= PARAM_PRUNE_INTERVAL;
      if (prune) this._pruneAccum = 0;

      const maxF = this._safeFreq(18000);
      // Warm cozy indoor stone-hearth convective rumble + timber body (richer oak character, same gentle Master gain!)
      const rumbleLevel = (0.175 + fireNorm * 0.31) * firePresence * this.lapEnv;
      this._smoothParam(this.rumbleGain.gain, rumbleLevel, now, 0.05, 0, 1.5, prune);
      this._smoothParam(this.rumbleFilter.frequency, 66 + this.lapEnv * 48 + fireNorm * 24, now, 0.065, 25, maxF, prune);

      // Warm Pink-Noise burning wood & glowing-coal body (the authentic organic texture of seasoned oak!)
      const bodyLevel = (0.048 + fireNorm * 0.072) * firePresence * (0.74 + 0.34 * this.lapEnv);
      this._smoothParam(this.fireBodyGain.gain, bodyLevel, now, 0.08, 0, 1.0, prune);
      this._smoothParam(this.fireBodyFilter.frequency, 490 + this.lapEnv * 250 + fireNorm * 185, now, 0.10, 120, maxF, prune);

      // True Stereo Convolver room reflections strictly indoors (enveloping stone hearth chamber warmth!)
      this._smoothParam(this.reverbSendGain.gain, fireplaceMix * 0.35, now, 0.22, 0, 1.0, prune);

      // Convective draft whoosh swells on flares, bellows, AND when Arctic wind hits the campfire!
      const windFireCoupling = auroraMix * Math.max(0, this.windEnv - 0.52) * 0.07;
      const draftBoost = state.flare * 0.15 + Math.abs(state.windGust) * 0.07 + bp * 0.17 + windFireCoupling;
      this._smoothParam(
        this.roarGain.gain,
        (0.010 + fireNorm * 0.028) * (fireplaceMix + auroraMix * 0.42 + beachMix * 0.20) + draftBoost,
        now, 0.09, 0, 1.0, prune
      );

      // Continuous pressurized bellows nozzle air-jet (swells smoothly with bellowsPressure!)
      if (this.bellowsGain && this.bellowsFilter) {
        this._smoothParam(this.bellowsGain.gain, bp * 0.25, now, 0.06, 0, 1.0, prune);
        this._smoothParam(this.bellowsFilter.frequency, 260 + bp * 620, now, 0.08, 80, maxF, prune);
      }

      // 3-tier wood crackles: full indoors, gentle companion in Aurora, delicate whisper behind surf on Beach!
      const crackleSceneScale =
        fireplaceMix * 1.0 +
        auroraMix * (0.44 + 0.40 * interactWarmup) +
        beachMix * (0.22 + 0.46 * interactWarmup);
      this._smoothParam(this.crackleBus.gain, (0.54 + fireNorm * 0.42) * crackleSceneScale, now, 0.14, 0, 1.5, prune);

      // Aurora Primary Soundscape: Wide Organic Stereo Arctic Breeze + Subtle Dual-Harmonic Fjord Gusts (zero whistle!)
      const bedLevel = auroraMix * (0.125 + this.windEnv * 0.150);
      this._smoothParam(this.windBedGain.gain, bedLevel, now, 0.28, 0, 1.0, prune);
      this._smoothParam(this.windBedFilter.frequency, 320 + this.windEnv * 460 + Math.sin(state.time * 0.23) * 45, now, 0.34, 120, maxF, prune);

      const gustLevel = auroraMix * (0.062 + Math.pow(Math.max(0, this.windEnv), 1.48) * 0.178);
      this._smoothParam(this.windGustGain.gain, gustLevel, now, 0.30, 0, 1.0, prune);
      this._smoothParam(this.windFormant1.frequency, 165 + this.windEnv * 135 + Math.sin(state.time * 0.19) * 18, now, 0.38, 80, maxF, prune);
      this._smoothParam(this.windFormant2.frequency, 345 + this.windEnv * 245 + Math.cos(state.time * 0.15) * 26, now, 0.40, 120, maxF, prune);

      // Starry Night Beach Primary Soundscape: 1:1 Synced Asymmetric 3-Layer Stereo Ocean Surf (Theme 2 — waves lead!)
      if (this.oceanSwellGain && this.oceanSurfGain && this.oceanFoamGain) {
        const oc = state.ocean;
        const swE = clamp(oc.swellEnergy, 0, 1.25);
        const crE = clamp(oc.crestEnergy, 0, 1.25);
        const fmE = clamp(oc.foamEnergy, 0, 1.20);

        // Layer 1: Far deep ocean sub-swell (40-155Hz Brown Noise)
        this._smoothParam(this.oceanSwellGain.gain, beachMix * (0.10 + swE * 0.24), now, 0.22, 0, 1.0, prune);
        this._smoothParam(this.oceanSwellFilter.frequency, 44 + swE * 96 + crE * 18, now, 0.22, 30, maxF, prune);

        // Layer 2: Near breaking surf main body (180-1550Hz Pink Noise + 0.35-0.65s L/R shoreline sweep + crest Q!)
        const surfEnv = 0.070 + swE * 0.095 + crE * 0.230 + fmE * 0.115;
        this._smoothParam(this.oceanSurfGain.gain, beachMix * surfEnv, now, 0.12, 0, 1.0, prune);
        this._smoothParam(this.oceanSurfFilter.frequency, 195 + swE * 280 + crE * 960 + fmE * 210, now, 0.14, 100, maxF, prune);
        this._smoothParam(this.oceanSurfFilter.Q, 0.72 + crE * 1.05, now, 0.14, 0.3, 6.0, prune);
        if (this.oceanSurfDelay) {
          const stereoDelay = clamp(0.46 + (oc.stereoSweep || 0) * 0.11, 0.34, 0.65);
          this._smoothParam(this.oceanSurfDelay.delayTime, stereoDelay, now, 0.45, 0.05, 0.95, prune);
        }

        // Layer 3: Receding fine sand bubble-lace foam hiss (1600-3400Hz tail)
        this._smoothParam(this.oceanFoamGain.gain, beachMix * (0.012 + fmE * 0.088 + crE * 0.030), now, 0.16, 0, 1.0, prune);
        this._smoothParam(this.oceanFoamFilter.frequency, 1750 + fmE * 1250 + crE * 420, now, 0.18, 400, maxF, prune);
      }

      // Roasting sizzle strictly when steak/marshmallow is near heat
      const sizMult = state.roast.tool === 'steak' ? 0.105 : 0.042;
      this._smoothParam(this.sizzleGain.gain, state.roast.sizzle * sizMult, now, 0.10, 0, 0.5, prune);

      // Kettle gentle simmer (Indoor Hearth only)
      this._smoothParam(this.kettleGain.gain, state.kettleSimmering ? 0.032 : 0.0, now, 0.35, 0, 0.2, prune);
    }

    // Halt one-shot spawning whenever audio hardware clock isn't advancing (prevents node pileup on stall!)
    if (!this._clockHealthy) return;

    // Scale crackle arrival density gently when fire is in supporting/background role (Aurora/Beach idle)
    const crackleRate = fireplaceMix * 1.0 + auroraMix * (0.68 + 0.32 * interactWarmup) + beachMix * (0.44 + 0.50 * interactWarmup);

    // Tier 1: Poisson micro-cinder ticks (speeds up 3.2x under bellows oxygen blast!)
    this.cinderCooldown -= stepDt * (crackleRate + bp * 2.4);
    if (this.cinderCooldown <= 0) {
      this.playMicroCinder(0.45 + 0.55 * fireNorm + bp * 0.55, (Math.random() - 0.5) * 0.5 + bp * 0.25);
      const u = Math.max(0.04, Math.random());
      this.cinderCooldown = (-Math.log(u) * 0.36) / (0.65 + fireNorm * 0.75);
    }

    // Tier 2: Clustered modal dry oak pops & snaps (Poisson-burst clusters)
    this.crackleCooldown -= stepDt * crackleRate;
    if (this.crackleCooldown <= 0) {
      this.playWoodPop(0.52 + 0.62 * fireNorm, Math.random() < 0.44, (Math.random() - 0.5) * 0.55, 0);
      if (this.burstRemaining > 0) {
        this.burstRemaining--;
        this.crackleCooldown = 0.045 + Math.random() * 0.125;
      } else if (Math.random() < 0.36 + fireNorm * 0.20) {
        this.burstRemaining = 1 + Math.floor(Math.random() * 3);
        this.crackleCooldown = 0.065 + Math.random() * 0.14;
      } else {
        const u = Math.max(0.05, Math.random());
        this.crackleCooldown = (0.38 + -Math.log(u) * 0.95) / (0.72 + fireNorm * 0.55);
      }
    }

    // Tier 3: Occasional deep burning-timber stress crack / log shift
    this.timberCooldown -= stepDt * crackleRate;
    if (this.timberCooldown <= 0) {
      this.playTimberShift(0.55 + 0.45 * fireNorm);
      this.timberCooldown = (6.5 + Math.random() * 8.5) / (0.75 + fireNorm * 0.45);
    }

    // Rare localized sap-steam vent
    this.sapVentCooldown -= stepDt * crackleRate;
    if (this.sapVentCooldown <= 0) {
      this.playSapVent(0.48 + 0.55 * fireNorm);
      this.sapVentCooldown = (2.8 + Math.random() * 5.4) / (0.7 + fireNorm * 0.5);
    }
  }
}
