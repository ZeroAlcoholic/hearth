/**
 * Core Game & Thermal State Machine:
 * - Fire level, flare surge, ember boost, wind gust, bellows
 * - Flame chemistry (Copper Peacock Teal / Potassium Violet)
 * - Roasting stick (Marshmallow & Ribeye Steak with 4-quadrant rotation cooking + fire-shake extinguish)
 * - Buried ember foil sweet potato
 * - Cast-iron kettle thermal simmer (Fireplace) & 4-phase Aurora Substorm cycle
 */

export const FIRE_MIN = 0.06;
export const FIRE_MAX = 1.0;
export const FIRE_BASE = 0.58;

export const THROW_ITEMS = [
  { id: 'oak',      name: '橡木柴',     auroraOnly: false },
  { id: 'pinecone', name: '乾燥松果',   auroraOnly: false },
  { id: 'paper',    name: '舊信紙',     auroraOnly: false },
  { id: 'salt',     name: '海鹽銅粉包', auroraOnly: false },
  { id: 'snowball', name: '雪球',       auroraOnly: true  }
];

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class GameState {
  constructor() {
    this.time = 0;
    this.targetTheme = 0; // 0 = Alpine Fireplace, 1 = Lofoten Aurora, 2 = Starry Night Beach
    this.fromTheme = 0;
    this.toTheme = 0;
    this.themeMix = 0.0;  // 0..1 smooth crossfade from fromTheme -> toTheme (0 when settled)

    // Fire thermal state
    this.fire = FIRE_BASE;
    this.fireTarget = FIRE_BASE;
    this.flare = 0.0;
    this.flareTarget = 0.0;
    this.emberBoost = 0.0;
    this.windGust = 0.0;
    this.bellowsActive = false;
    this.bellowsPressure = 0.0; // 0..1 smooth pneumatic bellows pressure (drives air-jet, sparks & coal glow)
    this.bellowsPulse = 0.0;    // >0 guarantees a crisp 0.78s puff even on a single quick touchscreen tap!
    this.paperFlash = 0.0;      // 0..1 brief bright golden parchment flash-ignition envelope

    // Flame chemistry (Copper teal vs Potassium violet alternating)
    this.chemTimer = 0.0;
    this.chemDuration = 15.0;
    this.chemMix = 0.0;
    this.chemVariant = 0;
    this.flameTint = [0.10, 0.96, 0.78];

    // Parallax
    this.parallaxTargetX = 0;
    this.parallaxTargetY = 0;
    this.parallaxX = 0;
    this.parallaxY = 0;

    // Hearth kettle (Theme 0)
    this.kettleHeat = 0.0;
    this.kettleSimmering = false;

    // Aurora substorm wave (Theme 1)
    this.auroraSubstorm = 0.18;

    // Non-periodic asymmetric Ocean Surf & Wet-Sand Retention state machine (Theme 2)
    // Shared 1:1 between Beach GLSL shader and 3-layer stereo surf audio!
    this.ocean = {
      phase: 'swell',       // 'swell' (3-4s) -> 'crest' (0.8s) -> 'recede' (4-6s) -> 'trough' (2-4s)
      phaseTime: 1.2,
      phaseDur: 3.4,
      waveStrength: 0.78,   // 0.62..0.90 regular wave, 0.96..1.24 occasional big long-period swell
      swashLine: 0.24,      // 0..1 live water run-up edge on sand
      wetLine: 0.42,        // 0..1 delayed wet-sand mirror edge (lags 4-6s behind swashLine!)
      swellEnergy: 0.35,    // 0..1 deep sub-bass ocean buildup
      crestEnergy: 0.0,     // 0..1 sharp breaking-crest peak
      foamEnergy: 0.22,     // 0..1 trailing bubble-lace foam fizz
      stereoSweep: 0.0      // -1..1 gentle lateral wave approach angle
    };

    // Interactive Woodpile (10 dynamic logs over 1 grounded base log = 11->1 full dynamic range; gently restocks!)
    this.woodpile = {
      count: 10,
      maxCount: 10,
      jostle: 0.0,
      jostlePhase: 0.0,
      restockTimer: 0.0,
      restockFade: 1.0,
      hoverGlow: 0.0,
      hoverTarget: 0.0
    };

    // Roasting skewer (Marshmallow or Steak) with spring-damped physical motion & smooth flip
    this.roast = {
      tool: 'none',       // 'none' | 'marshmallow' | 'steak'
      x: 0.65,            // rendered normalized screen x (0..1)
      y: 0.55,            // rendered normalized screen y (0..1, top-down)
      targetX: 0.65,      // input target x (0..1)
      targetY: 0.55,      // input target y (0..1)
      vx: 0.0,            // rendered velocity for organic sway & flame wind-bend
      vy: 0.0,
      angle: 0.0,         // rendered rotation radians
      targetAngle: 0.0,   // target rotation radians (tap/click/wheel/hold-rotate smoothly animates toward this)
      flipKick: 0.0,      // subtle vertical wrist-flick pulse on 90-degree flip
      holdRotating: false,// true while holding the Rotate button for hands-free slow rotisserie turn
      sides: [0, 0, 0, 0],// 4 angular quadrants doneness: 0 raw, 0.52-0.86 perfect, >1.08 burnt
      heatRate: 0.0,      // current instantaneous heat
      sizzle: 0.0,        // 0..1 drives sizzling audio & oil/aroma wisps
      onFire: false,      // marshmallow caught flame! shake fast or tap blow button to extinguish
      fireLevel: 0.0,     // smooth 0..1 visual flame ignition/extinguish envelope
      fireTimer: 0.0,
      nearIgnition: 0.0,  // 0..1 pre-ignition heat glow cue
      lastTargetX: 0.65,
      shakeAccum: 0.0,
      eating: false,      // physical 1.35s 2-bite pull-to-eat animation active
      eatProgress: 0.0,   // 0..1 (0..0.22 pull up, 0.22 bite 1, 0.58 bite 2, 0.92..1.0 empty stick retracts)
      eatBites: 0,        // 0, 1, 2
      eatStartX: 0.65,
      eatStartY: 0.55,
      eatStage: 'warming'
    };
  }

  setTargetTheme(idx) {
    const next = ((idx % 3) + 3) % 3;
    if (next === this.targetTheme) return;
    this.targetTheme = next;
    if (this.fromTheme === this.toTheme) {
      this.toTheme = next;
      this.themeMix = 0.0;
    } else if (next === this.fromTheme) {
      // Smoothly reverse mid-transition without visual pop
      const prevTo = this.toTheme;
      this.toTheme = this.fromTheme;
      this.fromTheme = prevTo;
      this.themeMix = 1.0 - this.themeMix;
    } else {
      // Switching to the 3rd theme mid-transition: anchor from dominant visible theme
      this.fromTheme = this.themeMix >= 0.5 ? this.toTheme : this.fromTheme;
      this.toTheme = next;
      this.themeMix = 0.0;
    }
  }

  setThemeImmediate(idx) {
    const t = ((idx % 3) + 3) % 3;
    this.targetTheme = t;
    this.fromTheme = t;
    this.toTheme = t;
    this.themeMix = 0.0;
  }

  getThemeWeight(themeId) {
    if (this.fromTheme === this.toTheme) {
      return this.fromTheme === themeId ? 1.0 : 0.0;
    }
    let w = 0.0;
    if (this.fromTheme === themeId) w += (1.0 - this.themeMix);
    if (this.toTheme === themeId) w += this.themeMix;
    return w;
  }

  getOutdoorWeight() {
    return 1.0 - this.getThemeWeight(0);
  }

  isTransitioningTheme() {
    return this.fromTheme !== this.toTheme;
  }

  // Exact screen-space parallax offset matching WebGL fgUv/midUv = uv + uParallax * gain
  // Ensures landed logs, embers & kettle steam stay 100% pixel-locked to the static background when moving cursor!
  getParallaxOffset(plane = 'fg') {
    const w0 = this.getThemeWeight(0);
    const g = plane === 'mid'
      ? (0.012 * w0 + 0.011 * (1.0 - w0))
      : (0.017 * w0 + 0.016 * (1.0 - w0));
    return {
      dx: -this.parallaxX * g,
      dy: this.parallaxY * g
    };
  }

  // Returns world-space (0..1, top-down Y) center of current fire (add getParallaxOffset('fg') for screen coords)
  getFireScreenPos() {
    // WebGL uv.y is bottom-up:
    // Theme 0 Fireplace (pulled-back): (0.50, 0.218) -> screenY=0.782
    // Theme 1 Aurora:                  (0.54, 0.132) -> screenY=0.868
    // Theme 2 Beach:                   (0.53, 0.125) -> screenY=0.875
    const w0 = this.getThemeWeight(0);
    const w1 = this.getThemeWeight(1);
    const w2 = this.getThemeWeight(2);
    const fx = 0.50 * w0 + 0.54 * w1 + 0.53 * w2;
    const fy = (1.0 - 0.218) * w0 + (1.0 - 0.132) * w1 + (1.0 - 0.125) * w2;
    return { x: fx, y: fy };
  }

  // Returns world-space (0..1, top-down Y) center of interactive woodpile
  getWoodpileScreenPos() {
    const w0 = this.getThemeWeight(0);
    const w1 = this.getThemeWeight(1);
    const w2 = this.getThemeWeight(2);
    return {
      x: 0.158 * w0 + 0.215 * w1 + 0.200 * w2,
      y: 0.872 * w0 + 0.888 * w1 + 0.890 * w2
    };
  }

  // Returns live optical lighting parameters for 2D overlay cohesion
  getLightingSample() {
    const effFire = clamp(this.fire + this.flare * 0.44, FIRE_MIN, 1.40);
    const f1 = Math.sin(this.time * 6.8) * 0.5 + 0.5;
    const f2 = Math.sin(this.time * 14.9 + 1.9) * 0.5 + 0.5;
    const flicker = (0.85 + 0.30 * (f1 * 0.5 + f2 * 0.5)) * (0.35 + 0.80 * effFire);

    const baseR = 255, baseG = 126, baseB = 38;
    const chemR = this.flameTint[0] * 255;
    const chemG = this.flameTint[1] * 255;
    const chemB = this.flameTint[2] * 255;
    const m = this.chemMix * 0.78;
    const outdoor = this.getOutdoorWeight();
    return {
      r: Math.round(baseR + (chemR - baseR) * m),
      g: Math.round(baseG + (chemG - baseG) * m),
      b: Math.round(baseB + (chemB - baseB) * m),
      flicker,
      effFire,
      isAurora: this.getThemeWeight(1) > 0.5,
      isBeach: this.getThemeWeight(2) > 0.5,
      isOutdoor: outdoor > 0.5
    };
  }

  applyItemImpact(itemId) {
    switch (itemId) {
      case 'oak':
        this.fireTarget = clamp(Math.max(this.fire, this.fireTarget) + 0.16, FIRE_MIN, FIRE_MAX);
        this.flareTarget = Math.min(1.0, this.flareTarget + 0.52);
        this.emberBoost = Math.min(1.35, this.emberBoost + 0.85);
        this.windGust = clamp(this.windGust + (Math.random() - 0.5) * 0.45, -0.9, 0.9);
        break;
      case 'pinecone':
        this.fireTarget = clamp(Math.max(this.fire, this.fireTarget) + 0.10, FIRE_MIN, FIRE_MAX);
        this.flareTarget = Math.min(1.0, this.flareTarget + 0.88);
        this.emberBoost = Math.min(1.35, this.emberBoost + 0.65);
        break;
      case 'paper':
        // Bright brief golden flash-flare as dry parchment catches flame!
        this.flareTarget = Math.min(1.0, this.flareTarget + 0.72);
        this.emberBoost = Math.min(1.35, this.emberBoost + 0.36);
        this.paperFlash = 1.0;
        break;
      case 'salt':
        this.chemVariant = (this.chemVariant + 1) % 2;
        this.flameTint = this.chemVariant === 1
          ? [0.08, 0.96, 0.78]   // Copper Peacock Teal
          : [0.66, 0.22, 1.00];  // Potassium Aurora Violet
        this.chemTimer = this.chemDuration;
        this.flareTarget = Math.min(1.0, this.flareTarget + 0.46);
        break;
      case 'snowball':
        this.fireTarget = clamp(Math.min(this.fire, this.fireTarget) - 0.22, FIRE_MIN, FIRE_MAX);
        this.fire = clamp(this.fire - 0.18, FIRE_MIN, FIRE_MAX);
        this.flareTarget *= 0.15;
        this.emberBoost *= 0.25;
        break;
    }
  }

  applyPoke(vx, vy) {
    this.emberBoost = Math.min(1.35, this.emberBoost + 0.38);
    this.flareTarget = Math.min(0.75, this.flareTarget + 0.18);
    this.windGust = clamp(this.windGust + vx * 0.014, -0.95, 0.95);
    void vy;
  }

  triggerBellowsPulse(duration = 0.55) {
    this.bellowsPulse = Math.max(this.bellowsPulse, duration);
  }

  takeWoodpileLog() {
    const wp = this.woodpile;
    const liftedSlot = Math.max(0, wp.count - 1);
    if (wp.count > 0) {
      wp.count--;
    }
    wp.jostle = 1.0;
    wp.jostlePhase = 0.0;
    wp.restockTimer = 0.0;
    wp.restockFade = 1.0;
    return liftedSlot;
  }

  extinguishRoast() {
    if (!this.roast.onFire) return false;
    this.roast.onFire = false;
    this.roast.fireTimer = 0;
    this.roast.nearIgnition = 0;
    this.roast.shakeAccum = 0;
    return true;
  }

  startRoasting(tool) {
    if (this.roast.tool === tool && !this.roast.eating) {
      this.roast.tool = 'none';
      this.roast.onFire = false;
      this.roast.holdRotating = false;
      this.roast.eating = false;
      this.roast.sizzle = 0;
      this.roast.nearIgnition = 0;
      return;
    }
    // Glide straight into the golden sweet-spot so standing users don't have to hold their arm up!
    const fp = this.getFireScreenPos();
    const pOff = this.getParallaxOffset('fg');
    const spawnX = clamp(fp.x + pOff.dx + 0.058, 0.22, 0.82);
    const spawnY = clamp(fp.y + pOff.dy - 0.122, 0.24, 0.74);
    this.roast.tool = tool;
    this.roast.targetX = spawnX;
    this.roast.targetY = spawnY;
    this.roast.x = clamp(spawnX + 0.16, 0, 1);
    this.roast.y = clamp(spawnY + 0.09, 0, 1);
    this.roast.vx = 0;
    this.roast.vy = 0;
    this.roast.angle = 0;
    this.roast.targetAngle = 0;
    this.roast.flipKick = 0;
    this.roast.holdRotating = false;
    this.roast.sides = [0, 0, 0, 0];
    this.roast.onFire = false;
    this.roast.fireLevel = 0;
    this.roast.fireTimer = 0;
    this.roast.nearIgnition = 0;
    this.roast.sizzle = 0;
    this.roast.lastTargetX = spawnX;
    this.roast.shakeAccum = 0;
    this.roast.eating = false;
    this.roast.eatProgress = 0;
    this.roast.eatBites = 0;
  }

  rotateRoast(deltaRad) {
    if (this.roast.tool === 'none' || this.roast.eating) return;
    // Steak flips 180 deg (front <-> back); Marshmallow turns 90 deg around all 4 sides!
    const step = deltaRad !== undefined ? deltaRad : (this.roast.tool === 'steak' ? Math.PI : Math.PI * 0.5);
    this.roast.targetAngle += step;
    this.roast.flipKick = Math.min(1.0, this.roast.flipKick + Math.min(0.95, Math.abs(step) * 0.52));
  }

  setRoastTarget(nx, ny) {
    if (this.roast.eating) return;
    this.roast.targetX = clamp(nx, 0.06, 0.94);
    this.roast.targetY = clamp(ny, 0.08, 0.88);
  }

  getRoastSummary() {
    const s = this.roast.sides;
    const avg = (s[0] + s[1] + s[2] + s[3]) * 0.25;
    const maxS = Math.max(s[0], s[1], s[2], s[3]);
    const minS = Math.min(s[0], s[1], s[2], s[3]);
    const burntLim = this.roast.tool === 'marshmallow' ? 1.22 : 1.12;
    const perfMax = this.roast.tool === 'marshmallow' ? 1.16 : 1.08;
    if (maxS >= burntLim) return { stage: 'burnt', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.48 && maxS < perfMax && (maxS - minS) < 0.48) return { stage: 'perfect', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.14) return { stage: 'warming', avg, evenness: 1 - (maxS - minS) };
    return { stage: 'raw', avg, evenness: 1 };
  }

  enjoyRoast() {
    if (this.roast.tool === 'none' || this.roast.eating) return null;
    const tool = this.roast.tool;
    const x = this.roast.x;
    const y = this.roast.y;
    const summary = this.getRoastSummary();
    // Trigger realistic 0.92s 2-bite pull-to-eat sequence instead of vanishing instantly!
    this.roast.eating = true;
    this.roast.eatProgress = 0.0;
    this.roast.eatBites = 0;
    this.roast.eatStartX = x;
    this.roast.eatStartY = y;
    this.roast.eatStage = summary.stage;
    this.roast.onFire = false;
    this.roast.holdRotating = false;
    this.roast.nearIgnition = 0;
    this.roast.sizzle = 0;
    return { tool, x, y, ...summary };
  }

  /**
   * Fixed-timestep update (called at 1/60s decoupled from 24/30/60fps render cadence)
   */
  step(dt) {
    this.time += dt;

    // Smooth 3-theme crossfade (fromTheme -> toTheme)
    if (this.fromTheme !== this.toTheme) {
      this.themeMix = Math.min(1.0, this.themeMix + dt * 1.15);
      if (this.themeMix >= 0.999) {
        this.fromTheme = this.toTheme;
        this.themeMix = 0.0;
      }
    }

    // Parallax damping
    const pDamp = 1.0 - Math.exp(-dt * 4.5);
    this.parallaxX += (this.parallaxTargetX - this.parallaxX) * pDamp;
    this.parallaxY += (this.parallaxTargetY - this.parallaxY) * pDamp;

    // Bellows pneumatic oxygen blast (supports BOTH quick tap-puff AND sustained hold!)
    if (this.bellowsPulse > 0) {
      this.bellowsPulse = Math.max(0, this.bellowsPulse - dt);
    }
    const blowing = this.bellowsActive || this.bellowsPulse > 0;
    const targetPressure = blowing ? 1.0 : 0.0;
    const pRate = blowing ? 8.0 : 3.6;
    this.bellowsPressure += (targetPressure - this.bellowsPressure) * (1.0 - Math.exp(-dt * pRate));
    if (this.bellowsPressure < 0.002) this.bellowsPressure = 0;

    if (this.bellowsPressure > 0.02) {
      const bp = this.bellowsPressure;
      // Blowing oxygen revives even low smoldering coals back into roaring flame!
      this.fireTarget = clamp(Math.max(this.fire, this.fireTarget) + dt * 0.30 * bp, FIRE_MIN, FIRE_MAX);
      this.emberBoost = Math.min(2.05, this.emberBoost + dt * 2.95 * bp);
      this.flareTarget = Math.min(0.96, this.flareTarget + dt * 1.05 * bp);
      this.windGust = clamp(this.windGust + dt * 2.6 * bp, -0.95, 0.98);
    }

    if (this.paperFlash > 0.001) {
      this.paperFlash *= Math.exp(-dt * 2.4);
    } else {
      this.paperFlash = 0;
    }

    // Fire level ramp toward target, then gentle 120s decay back to baseline
    if (Math.abs(this.fireTarget - this.fire) > 0.002) {
      this.fire += (this.fireTarget - this.fire) * (1.0 - Math.exp(-dt * 1.6));
    }
    this.fireTarget += (FIRE_BASE - this.fireTarget) * (dt / 115.0);
    this.fire = clamp(this.fire, FIRE_MIN, FIRE_MAX);

    // Flare, ember, wind decay
    this.flare += (this.flareTarget - this.flare) * (1.0 - Math.exp(-dt * 4.2));
    this.flareTarget *= Math.exp(-dt * 0.58);
    if (this.flare < 0.001) this.flare = 0;
    if (this.flareTarget < 0.001) this.flareTarget = 0;

    this.emberBoost *= Math.exp(-dt * 0.82);
    if (this.emberBoost < 0.001) this.emberBoost = 0;

    this.windGust *= Math.exp(-dt * 2.0);
    if (Math.abs(this.windGust) < 0.001) this.windGust = 0;

    // Flame chemistry timer & smooth fade envelope
    if (this.chemTimer > 0) {
      this.chemTimer = Math.max(0, this.chemTimer - dt);
      const fadeIn = clamp((this.chemDuration - this.chemTimer) / 0.8, 0, 1);
      const fadeOut = clamp(this.chemTimer / 2.2, 0, 1);
      this.chemMix = Math.min(fadeIn, fadeOut);
    } else {
      this.chemMix = 0;
    }

    // Hearth kettle thermal accumulation (Theme 0 Fireplace only)
    if (this.getThemeWeight(0) > 0.5) {
      const heatIn = this.fire > 0.62 ? (this.fire - 0.55) * 0.16 : -0.04;
      this.kettleHeat = clamp(this.kettleHeat + heatIn * dt, 0, 1);
      this.kettleSimmering = this.kettleHeat > 0.82;
    } else {
      this.kettleHeat = Math.max(0, this.kettleHeat - dt * 0.05);
      this.kettleSimmering = false;
    }

    // Dynamic 4-phase Aurora Substorm story arc (~2-minute cycle: calm -> swelling -> vibrant breakup -> afterglow)
    const slowPhase = (Math.sin(this.time * 0.048 - 0.6) * 0.5 + 0.5);
    const surge = Math.pow(Math.sin(this.time * 0.029 + 1.1) * 0.5 + 0.5, 2.2);
    const shimmer = 0.08 * (Math.sin(this.time * 0.23) * 0.5 + 0.5);
    this.auroraSubstorm = clamp(0.18 + 0.36 * slowPhase + 0.44 * surge + shimmer, 0.12, 1.0);

    // Non-periodic asymmetric Ocean Surf & 4-6s Delayed Wet-Sand Retention (Theme 2)
    // Always steps cheaply (~10 FLOPs) so switching to Beach enters mid-breath naturally!
    this._stepOcean(dt);

    // Dynamic woodpile micro-settle rattle & gentle auto-restock (stays stocked without feeling static!)
    const wp = this.woodpile;
    if (wp.jostle > 0.001) {
      wp.jostle *= Math.exp(-dt * 7.5);
      wp.jostlePhase += dt * 34.0;
    } else {
      wp.jostle = 0;
    }
    wp.hoverGlow += (wp.hoverTarget - wp.hoverGlow) * (1.0 - Math.exp(-dt * 8.0));
    if (wp.restockFade < 1.0) {
      wp.restockFade = Math.min(1.0, wp.restockFade + dt * 1.8);
    }
    if (wp.count < wp.maxCount) {
      wp.restockTimer += dt;
      const waitSec = wp.count <= 1 ? 10.0 : 14.5;
      if (wp.restockTimer >= waitSec) {
        wp.count++;
        wp.restockTimer = waitSec - 3.6; // Gently restock remaining logs ~3.6s apart when idle
        wp.restockFade = 0.0;
        wp.jostle = Math.max(wp.jostle, 0.32);
        wp.jostlePhase = 0.0;
      }
    } else {
      wp.restockTimer = 0;
    }

    // Roasting stick spring-damped motion, smooth rotation, physical 1.35s eating sequence & angular doneness
    if (this.roast.tool !== 'none') {
      // Smooth ignition / extinguish flame envelope (never snaps abruptly!)
      const fireTarget = (this.roast.onFire && !this.roast.eating) ? 1.0 : 0.0;
      const fireRate = fireTarget > this.roast.fireLevel ? 5.5 : 8.5;
      this.roast.fireLevel += (fireTarget - this.roast.fireLevel) * (1.0 - Math.exp(-dt * fireRate));
      if (this.roast.fireLevel < 0.005) this.roast.fireLevel = 0;

      if (this.roast.eating) {
        this.roast.eatProgress += dt / 1.35;
        const ep = Math.min(1.0, this.roast.eatProgress);
        if (ep < 0.30) {
          // Natural wrist arc: lift food out of the heat smoothly toward lower-right foreground (toward viewer!)
          const t = 1 - Math.pow(1 - ep / 0.30, 3);
          const liftArc = Math.sin(t * Math.PI) * 0.045;
          this.roast.x = this.roast.eatStartX + (0.74 - this.roast.eatStartX) * t;
          this.roast.y = this.roast.eatStartY + (0.68 - this.roast.eatStartY) * t - liftArc;
        } else if (ep < 0.68) {
          // Gentle tactile slide-off pause near foreground (food slides smoothly off the skewer tip toward viewer)
          const t = (ep - 0.30) / 0.38;
          const settle = Math.sin(t * Math.PI) * 0.014;
          this.roast.x = 0.74 + t * 0.04 + settle;
          this.roast.y = 0.68 + t * 0.05 + settle * 0.6;
        } else {
          // Bare steaming wooden twig / gleaming steel fork glides cleanly off bottom-right
          const t = Math.pow((ep - 0.68) / 0.32, 2);
          this.roast.x = 0.78 + (1.08 - 0.78) * t;
          this.roast.y = 0.73 + (1.04 - 0.73) * t;
        }
        if (ep >= 0.24 && this.roast.eatBites < 1) this.roast.eatBites = 1;
        if (ep >= 0.58 && this.roast.eatBites < 2) this.roast.eatBites = 2;
        this.roast.sizzle = 0;
        this.roast.heatRate = 0;
        if (ep >= 1.0) {
          this.roast.tool = 'none';
          this.roast.eating = false;
          this.roast.eatProgress = 0;
          this.roast.eatBites = 0;
          this.roast.fireLevel = 0;
        }
      } else {
        if (this.roast.holdRotating) {
          this.roast.targetAngle += dt * 2.6;
        }
        // Critically-damped smooth follow filters touchscreen jitter while staying ultra-responsive!
        const prevX = this.roast.x;
        const prevY = this.roast.y;
        const posDamp = 1.0 - Math.exp(-dt * 20.0);
        this.roast.x += (this.roast.targetX - this.roast.x) * posDamp;
        this.roast.y += (this.roast.targetY - this.roast.y) * posDamp;
        const safeDt = Math.max(dt, 0.001);
        this.roast.vx = (this.roast.x - prevX) / safeDt;
        this.roast.vy = (this.roast.y - prevY) / safeDt;

        // Snappy wrist-rotation easing + subtle flip kick decay
        const angDamp = 1.0 - Math.exp(-dt * 14.0);
        this.roast.angle += (this.roast.targetAngle - this.roast.angle) * angDamp;
        this.roast.flipKick *= Math.exp(-dt * 11.0);
        if (this.roast.flipKick < 0.002) this.roast.flipKick = 0;

        const firePos = this.getFireScreenPos();
        const pOff = this.getParallaxOffset('fg');
        const dx = (this.roast.x - (firePos.x + pOff.dx)) * 1.32;
        const dy = (this.roast.y - (firePos.y + pOff.dy - 0.105)) * 1.18;
        const dist = Math.hypot(dx, dy);
        const effFire = this.fire + this.flare * 0.4;

        // Generous sweet spot above ember bed; <0.068 is direct flame ignition zone!
        const heat = Math.exp(-dist * dist * 21.0) * (0.68 + 0.85 * effFire);
        this.roast.heatRate = heat;
        this.roast.sizzle += (clamp(heat * 1.20, 0, 1) - this.roast.sizzle) * (1.0 - Math.exp(-dt * 5.5));

        // Detect fast horizontal shake directly on targetX so damping never blunts shake-to-extinguish!
        const moveX = Math.abs(this.roast.targetX - this.roast.lastTargetX);
        this.roast.lastTargetX = this.roast.targetX;
        this.roast.shakeAccum = this.roast.shakeAccum * Math.exp(-dt * 5.0) + moveX;
        if (this.roast.onFire && this.roast.shakeAccum > 0.17) {
          this.roast.onFire = false;
          this.roast.fireTimer = 0;
          this.roast.nearIgnition = 0;
          this.roast.shakeAccum = 0;
        }

        // Direct flame ignition check: marshmallow toasts caramel-brown first, only ignites after sustained 2.35s in deep flame core!
        if (this.roast.tool === 'marshmallow' && dist < 0.062 && heat > 0.78) {
          this.roast.fireTimer += dt;
          this.roast.nearIgnition = clamp(this.roast.fireTimer / 2.35, 0, 1);
          if (this.roast.fireTimer > 2.35) {
            this.roast.onFire = true;
          }
        } else {
          this.roast.fireTimer = Math.max(0, this.roast.fireTimer - dt * 1.1);
          this.roast.nearIgnition = clamp(this.roast.fireTimer / 2.35, 0, 1);
        }

        const normAng = ((this.roast.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        if (this.roast.tool === 'steak') {
          // Realistic 2-sided ribeye cooking: Side A (sides 0,1) vs Side B (sides 2,3)
          const cosA = Math.cos(normAng); // +1 when Side A faces down toward fire, -1 when Side B faces down
          const faceA = Math.max(0.16, cosA * 0.5 + 0.5);
          const faceB = Math.max(0.16, -cosA * 0.5 + 0.5);
          const dA = heat * 0.135 * faceA * dt;
          const dB = heat * 0.135 * faceB * dt;
          this.roast.sides[0] = Math.min(1.4, this.roast.sides[0] + dA);
          this.roast.sides[1] = this.roast.sides[0];
          this.roast.sides[2] = Math.min(1.4, this.roast.sides[2] + dB);
          this.roast.sides[3] = this.roast.sides[2];
        } else {
          // 4-quadrant cylindrical marshmallow cooking
          for (let q = 0; q < 4; q++) {
            const qAng = q * (Math.PI * 0.5);
            const facing = Math.max(0.20, Math.cos(normAng - qAng) * 0.5 + 0.5);
            let delta = heat * 0.148 * facing * dt;
            if (this.roast.onFire) delta += 0.30 * dt;
            this.roast.sides[q] = Math.min(1.4, this.roast.sides[q] + delta);
          }
        }
      }
    } else {
      this.roast.sizzle = 0;
      this.roast.heatRate = 0;
      this.roast.nearIgnition = 0;
    }
  }

  /**
   * Non-periodic asymmetric natural ocean surf cycle (7-12s total period + occasional big swells):
   *   swell (3-4s slow low-pass gather) -> crest (0.8s sharp breaking lip)
   *   -> recede (4-6s long foam lace pull-back) -> trough (1.8-3.6s calm breath)
   * Wet-sand mirror line expands instantly on run-up and drains slowly with 4-6s lag!
   */
  _stepOcean(dt) {
    const oc = this.ocean;
    oc.phaseTime += dt;
    const p = clamp(oc.phaseTime / Math.max(oc.phaseDur, 0.05), 0, 1);

    let targetSwash = 0.14;
    let targetSwell = 0.25;
    let targetCrest = 0.0;
    let targetFoam = 0.12;
    let swashRate = 2.4;

    if (oc.phase === 'swell') {
      // Slow gathering deep swell; water draws slightly back before cresting!
      const easeIn = p * p;
      targetSwash = clamp(0.14 - 0.05 * Math.sin(p * Math.PI) + easeIn * 0.22 * oc.waveStrength, 0.04, 1.0);
      targetSwell = clamp((0.28 + 0.72 * easeIn) * oc.waveStrength, 0, 1.25);
      targetCrest = p > 0.78 ? ((p - 0.78) / 0.22) * 0.45 * oc.waveStrength : 0.0;
      targetFoam = 0.10 + 0.12 * (1.0 - p);
      swashRate = 2.0;
      if (oc.phaseTime >= oc.phaseDur) {
        oc.phase = 'crest';
        oc.phaseTime = 0;
        oc.phaseDur = 0.74 + Math.random() * 0.24; // ~0.8s crisp breaking crest!
      }
    } else if (oc.phase === 'crest') {
      // Energetic breaking crest & rapid foamy rush up the beach sand!
      const rush = 1.0 - Math.pow(1.0 - p, 2.2);
      targetSwash = clamp(0.30 + 0.62 * rush * oc.waveStrength, 0.10, 1.0);
      targetSwell = clamp(0.85 * oc.waveStrength, 0, 1.25);
      targetCrest = clamp(Math.sin(p * Math.PI) * 1.05 * oc.waveStrength, 0, 1.25);
      targetFoam = clamp((0.45 + 0.55 * rush) * oc.waveStrength, 0, 1.2);
      swashRate = 6.2;
      if (oc.phaseTime >= oc.phaseDur) {
        oc.phase = 'recede';
        oc.phaseTime = 0;
        oc.phaseDur = 3.8 + Math.random() * 2.1; // 4-6s silky receding foam hiss
      }
    } else if (oc.phase === 'recede') {
      // Long gentle slide back into the surf as bubble-lace foam fizzles out
      const back = 1.0 - Math.pow(1.0 - p, 1.65);
      targetSwash = clamp((0.30 + 0.62 * oc.waveStrength) * (1.0 - back) + 0.14 * back, 0.08, 1.0);
      targetSwell = clamp((0.55 * (1.0 - p) + 0.18) * oc.waveStrength, 0, 1.0);
      targetCrest = Math.max(0, (1.0 - p * 3.2) * 0.35 * oc.waveStrength);
      // Foam trails longer (~1.5-2.5s fizz tail) before fading cleanly
      targetFoam = clamp(Math.pow(1.0 - p, 1.35) * 0.92 * oc.waveStrength, 0, 1.15);
      swashRate = 1.85;
      if (oc.phaseTime >= oc.phaseDur) {
        oc.phase = 'trough';
        oc.phaseTime = 0;
        oc.phaseDur = 1.7 + Math.random() * 1.9; // 1.7-3.6s calm trough breath
      }
    } else {
      // Calm resting trough between wave sets
      targetSwash = 0.12 + 0.04 * Math.sin(p * Math.PI);
      targetSwell = 0.18 + 0.10 * p;
      targetCrest = 0.0;
      targetFoam = 0.05 * (1.0 - p);
      swashRate = 1.6;
      if (oc.phaseTime >= oc.phaseDur) {
        oc.phase = 'swell';
        oc.phaseTime = 0;
        oc.phaseDur = 2.9 + Math.random() * 1.3; // 2.9-4.2s swell gather
        // ~26% chance of a memorable long-period big coastal swell!
        oc.waveStrength = Math.random() < 0.26
          ? (0.98 + Math.random() * 0.24)
          : (0.64 + Math.random() * 0.26);
        oc.stereoSweep = (Math.random() - 0.5) * 1.4;
      }
    }

    oc.swashLine += (targetSwash - oc.swashLine) * (1.0 - Math.exp(-dt * swashRate));
    oc.swellEnergy += (targetSwell - oc.swellEnergy) * (1.0 - Math.exp(-dt * 2.4));
    oc.crestEnergy += (targetCrest - oc.crestEnergy) * (1.0 - Math.exp(-dt * 7.5));
    oc.foamEnergy += (targetFoam - oc.foamEnergy) * (1.0 - Math.exp(-dt * 3.0));

    // Delayed wet-sand mirror line: wets INSTANTLY when wave runs up, drains slowly over ~5s!
    if (oc.swashLine > oc.wetLine) {
      oc.wetLine = oc.swashLine;
    } else {
      oc.wetLine += (oc.swashLine - oc.wetLine) * (1.0 - Math.exp(-dt * 0.21));
    }
    oc.wetLine = clamp(oc.wetLine, oc.swashLine, 1.0);
  }
}
