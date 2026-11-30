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

    // Interactive Woodpile (4 dynamic upper logs over 3 baked base logs; never runs dry, smoothly restocks!)
    this.woodpile = {
      count: 4,
      maxCount: 4,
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
      fireTimer: 0.0,
      nearIgnition: 0.0,  // 0..1 pre-ignition heat glow cue
      lastTargetX: 0.65,
      shakeAccum: 0.0,
      eating: false,      // physical 2-bite pull-to-eat animation active
      eatProgress: 0.0,   // 0..1 (0..0.24 pull up, 0.24 bite 1, 0.54 bite 2, 0.54..1.0 empty stick retracts)
      eatBites: 0,        // 0, 1, 2
      eatStartX: 0.65,
      eatStartY: 0.55,
      eatStage: 'warming'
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
    const spawnX = clamp(fp.x + 0.065, 0.22, 0.82);
    const spawnY = clamp(fp.y - 0.135, 0.24, 0.72);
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
    if (maxS >= 1.12) return { stage: 'burnt', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.50 && maxS < 1.08 && (maxS - minS) < 0.46) return { stage: 'perfect', avg, evenness: 1 - (maxS - minS) };
    if (avg >= 0.18) return { stage: 'warming', avg, evenness: 1 - (maxS - minS) };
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
      const waitSec = wp.count === 0 ? 9.5 : 13.5;
      if (wp.restockTimer >= waitSec) {
        wp.count++;
        wp.restockTimer = waitSec - 3.8; // Gently restock remaining logs ~3.8s apart
        wp.restockFade = 0.0;
        wp.jostle = Math.max(wp.jostle, 0.32);
        wp.jostlePhase = 0.0;
      }
    } else {
      wp.restockTimer = 0;
    }

    // Roasting stick spring-damped motion, smooth rotation, physical eating sequence & angular doneness
    if (this.roast.tool !== 'none') {
      if (this.roast.eating) {
        this.roast.eatProgress += dt / 0.92;
        const ep = Math.min(1.0, this.roast.eatProgress);
        if (ep < 0.25) {
          // Pull eagerly toward center-right closer to viewer
          const t = 1 - Math.pow(1 - ep / 0.25, 3);
          this.roast.x = this.roast.eatStartX + (0.64 - this.roast.eatStartX) * t;
          this.roast.y = this.roast.eatStartY + (0.48 - this.roast.eatStartY) * t;
        } else if (ep < 0.56) {
          // Hold poised during Bite 1 -> Bite 2 with subtle crunch recoil
          const b1 = Math.max(0, 1 - (ep - 0.25) / 0.14);
          this.roast.x = 0.64 + Math.sin(b1 * Math.PI) * 0.015;
          this.roast.y = 0.48 + Math.sin(b1 * Math.PI) * 0.022;
        } else {
          // Empty wooden twig / gleaming steel fork glides cleanly off bottom-right
          const t = Math.pow((ep - 0.56) / 0.44, 2);
          this.roast.x = 0.64 + (1.06 - 0.64) * t;
          this.roast.y = 0.48 + (1.02 - 0.48) * t;
        }
        if (ep >= 0.25 && this.roast.eatBites < 1) this.roast.eatBites = 1;
        if (ep >= 0.55 && this.roast.eatBites < 2) this.roast.eatBites = 2;
        this.roast.sizzle = 0;
        this.roast.heatRate = 0;
        if (ep >= 1.0) {
          this.roast.tool = 'none';
          this.roast.eating = false;
          this.roast.eatProgress = 0;
          this.roast.eatBites = 0;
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
        const dx = (this.roast.x - firePos.x) * 1.32;
        const dy = (this.roast.y - (firePos.y - 0.105)) * 1.18;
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

        // Direct flame ignition check (marshmallow ignites if held deep inside core flames)
        if (this.roast.tool === 'marshmallow' && dist < 0.068 && heat > 0.72) {
          this.roast.fireTimer += dt;
          this.roast.nearIgnition = clamp(this.roast.fireTimer / 1.45, 0, 1);
          if (this.roast.fireTimer > 1.45) {
            this.roast.onFire = true;
          }
        } else {
          this.roast.fireTimer = Math.max(0, this.roast.fireTimer - dt * 0.9);
          this.roast.nearIgnition = clamp(this.roast.fireTimer / 1.45, 0, 1);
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
}
