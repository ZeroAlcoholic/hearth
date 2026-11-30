/**
 * Core Game & Thermal State Machine:
 * - Fire level, flare surge, ember boost, wind gust, bellows
 * - Flame chemistry (Copper Peacock Teal / Potassium Violet)
 * - Roasting stick (Marshmallow & Ribeye Steak with 4-quadrant rotation cooking + fire-shake extinguish)
 * - Buried ember foil sweet potato
 * - Cast-iron kettle thermal simmer (Fireplace) & 4-phase Aurora Substorm cycle
 */

export const FIRE_MIN = 0.25;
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
    this.targetTheme = 0; // 0 = Alpine Fireplace, 1 = Lofoten Aurora
    this.themeMix = 0.0;

    // Fire thermal state
    this.fire = FIRE_BASE;
    this.fireTarget = FIRE_BASE;
    this.flare = 0.0;
    this.flareTarget = 0.0;
    this.emberBoost = 0.0;
    this.windGust = 0.0;
    this.bellowsActive = false;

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

    // Roasting skewer (Marshmallow or Steak)
    this.roast = {
      tool: 'none',       // 'none' | 'marshmallow' | 'steak'
      x: 0.65,            // normalized screen x (0..1)
      y: 0.55,            // normalized screen y (0..1, top-down)
      angle: 0.0,         // radians (scroll/right-drag to rotate)
      sides: [0, 0, 0, 0],// 4 angular quadrants doneness: 0 raw, 0.55-0.82 perfect, >1.05 burnt
      heatRate: 0.0,      // current instantaneous heat
      sizzle: 0.0,        // 0..1 drives sizzling audio & oil/aroma wisps
      onFire: false,      // marshmallow caught flame! shake fast to extinguish
      fireTimer: 0.0,
      lastX: 0.65,
      shakeAccum: 0.0
    };
  }

  // Returns screen-space (0..1, top-down Y) center of current fire
  getFireScreenPos() {
    // WebGL uv.y is bottom-up: Fireplace fireUv=(0.50, 0.245) -> screenY=0.755
    // Aurora fireUv=(0.54, 0.132) -> screenY=0.868
    const fx = 0.50 * (1 - this.themeMix) + 0.54 * this.themeMix;
    const fy = (1.0 - 0.245) * (1 - this.themeMix) + (1.0 - 0.132) * this.themeMix;
    return { x: fx, y: fy };
  }

  // Returns live optical lighting parameters for 2D overlay cohesion
  getLightingSample() {
    const effFire = clamp(this.fire + this.flare * 0.44, 0.25, 1.40);
    const f1 = Math.sin(this.time * 6.8) * 0.5 + 0.5;
    const f2 = Math.sin(this.time * 14.9 + 1.9) * 0.5 + 0.5;
    const flicker = (0.85 + 0.30 * (f1 * 0.5 + f2 * 0.5)) * (0.55 + 0.65 * effFire);

    const baseR = 255, baseG = 126, baseB = 38;
    const chemR = this.flameTint[0] * 255;
    const chemG = this.flameTint[1] * 255;
    const chemB = this.flameTint[2] * 255;
    const m = this.chemMix * 0.78;
    return {
      r: Math.round(baseR + (chemR - baseR) * m),
      g: Math.round(baseG + (chemG - baseG) * m),
      b: Math.round(baseB + (chemB - baseB) * m),
      flicker,
      effFire,
      isAurora: this.themeMix > 0.5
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
        this.flareTarget = Math.min(1.0, this.flareTarget + 0.42);
        this.emberBoost = Math.min(1.2, this.emberBoost + 0.25);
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
        this.fireTarget = clamp(this.fire - 0.14, FIRE_MIN, FIRE_MAX);
        this.fire = clamp(this.fire - 0.08, FIRE_MIN, FIRE_MAX);
        this.flareTarget *= 0.25;
        this.emberBoost *= 0.35;
        break;
    }
  }

  applyPoke(vx, vy) {
    this.emberBoost = Math.min(1.35, this.emberBoost + 0.38);
    this.flareTarget = Math.min(0.75, this.flareTarget + 0.18);
    this.windGust = clamp(this.windGust + vx * 0.014, -0.95, 0.95);
    void vy;
  }

  startRoasting(tool) {
    if (this.roast.tool === tool) {
      this.roast.tool = 'none';
      return;
    }
    this.roast.tool = tool;
    this.roast.angle = 0;
    this.roast.sides = [0, 0, 0, 0];
    this.roast.onFire = false;
    this.roast.fireTimer = 0;
    this.roast.sizzle = 0;
    this.roast.shakeAccum = 0;
  }

  getRoastSummary() {
    const s = this.roast.sides;
    const avg = (s[0] + s[1] + s[2] + s[3]) * 0.25;
    const maxS = Math.max(s[0], s[1], s[2], s[3]);
    const minS = Math.min(s[0], s[1], s[2], s[3]);
    if (maxS >= 1.12) return { stage: 'burnt', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.56 && maxS < 1.05 && (maxS - minS) < 0.38) return { stage: 'perfect', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.22) return { stage: 'warming', avg, evenness: 1 - (maxS - minS) };
    return { stage: 'raw', avg, evenness: 1 };
  }

  enjoyRoast() {
    if (this.roast.tool === 'none') return null;
    const tool = this.roast.tool;
    const summary = this.getRoastSummary();
    this.roast.tool = 'none';
    this.roast.onFire = false;
    this.roast.sizzle = 0;
    return { tool, ...summary };
  }

  /**
   * Fixed-timestep update (called at 1/60s decoupled from 24/30/60fps render cadence)
   */
  step(dt) {
    this.time += dt;

    // Smooth theme transition
    const tDiff = this.targetTheme - this.themeMix;
    if (Math.abs(tDiff) > 0.001) {
      this.themeMix += Math.sign(tDiff) * Math.min(Math.abs(tDiff), dt * 1.15);
    } else {
      this.themeMix = this.targetTheme;
    }

    // Parallax damping
    const pDamp = 1.0 - Math.exp(-dt * 4.5);
    this.parallaxX += (this.parallaxTargetX - this.parallaxX) * pDamp;
    this.parallaxY += (this.parallaxTargetY - this.parallaxY) * pDamp;

    // Bellows active: blows oxygen into ember bed
    if (this.bellowsActive) {
      this.emberBoost = Math.min(1.4, this.emberBoost + dt * 1.45);
      this.flareTarget = Math.min(0.85, this.flareTarget + dt * 0.65);
      this.windGust = clamp(this.windGust + dt * 1.8, -0.95, 0.95);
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

    // Hearth kettle thermal accumulation (Fireplace theme)
    if (this.themeMix < 0.5) {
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

    // Roasting stick heat & 4-quadrant angular doneness
    if (this.roast.tool !== 'none') {
      const firePos = this.getFireScreenPos();
      const dx = (this.roast.x - firePos.x) * 1.4;
      const dy = (this.roast.y - (firePos.y - 0.10)) * 1.25;
      const dist = Math.hypot(dx, dy);
      const effFire = this.fire + this.flare * 0.4;

      // Sweet spot is ~0.07..0.19 above ember bed; <0.065 is direct flame ignition zone!
      const heat = Math.exp(-dist * dist * 26.0) * (0.65 + 0.85 * effFire);
      this.roast.heatRate = heat;
      this.roast.sizzle += (clamp(heat * 1.15, 0, 1) - this.roast.sizzle) * (1.0 - Math.exp(-dt * 5.0));

      // Detect fast horizontal mouse shake to blow out marshmallow flame!
      const moveX = Math.abs(this.roast.x - this.roast.lastX);
      this.roast.lastX = this.roast.x;
      this.roast.shakeAccum = this.roast.shakeAccum * Math.exp(-dt * 5.5) + moveX;
      if (this.roast.onFire && this.roast.shakeAccum > 0.22) {
        this.roast.onFire = false;
        this.roast.fireTimer = 0;
        this.roast.shakeAccum = 0;
      }

      // Direct flame ignition check (marshmallow ignites if held inside core flames)
      if (this.roast.tool === 'marshmallow' && dist < 0.068 && heat > 0.72) {
        this.roast.fireTimer += dt;
        if (this.roast.fireTimer > 1.35) {
          this.roast.onFire = true;
        }
      } else {
        this.roast.fireTimer = Math.max(0, this.roast.fireTimer - dt * 0.8);
      }

      // Heat distributes primarily to the quadrant currently facing downward toward the fire
      const normAng = ((this.roast.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const cookSpeed = this.roast.tool === 'steak' ? 0.105 : 0.135;
      for (let q = 0; q < 4; q++) {
        const qAng = q * (Math.PI * 0.5);
        const facing = Math.max(0.18, Math.cos(normAng - qAng) * 0.5 + 0.5);
        let delta = heat * cookSpeed * facing * dt;
        if (this.roast.onFire) delta += 0.34 * dt;
        this.roast.sides[q] = Math.min(1.4, this.roast.sides[q] + delta);
      }
    } else {
      this.roast.sizzle = 0;
      this.roast.heatRate = 0;
    }
  }
}
