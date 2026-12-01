/**
 * Zero-GC TypedArray Particle Pools & Parabolic Thrown Item Physics:
 * - Sparks / Embers (220): curl turbulence, updraft, flame-tint inheritance
 * - Glowing Paper Ash (44): fluttering charred paper/leaf flakes
 * - Steam / Aroma Puffs (64): snowball steam burst, kettle steam, steak/marshmallow aroma, golden potato steam
 * - Snowflakes (110): slanted Arctic drift, transitions from cool ice-blue to golden-orange near campfire
 * - Shooting Stars (3): periodic crisp Arctic meteors
 * - Flying Thrown Items (8): parabolic trajectory with spin & landing impact callback
 */

const MAX_SPARKS = 260;
const MAX_ASH = 56;
const MAX_PUFFS = 64;
const MAX_SNOW = 110;
const MAX_MOTES = 28;
const MAX_METEORS = 3;
const MAX_THROWN = 8;
const MAX_DRIPS = 18;
const MAX_WISPS = 18;

export class ParticleSystem {
  constructor() {
    // Sparks: [x, y, vx, vy, life, maxLife, size, chemMix]
    this.sparks = new Float32Array(MAX_SPARKS * 8);
    this.sparkCursor = 0;

    // Glowing paper ash: [x, y, vx, vy, life, maxLife, rot, rotSpd] + meta [scale, shapeIdx(0..2)]
    this.ash = new Float32Array(MAX_ASH * 8);
    this.ashMeta = new Float32Array(MAX_ASH * 2);
    this.ashCursor = 0;

    // Pressurized bellows airflow streaks: [x, y, vx, vy, life, maxLife, len]
    this.wisps = new Float32Array(MAX_WISPS * 7);
    this.wispCursor = 0;

    // Puffs (steam/smoke/aroma): [x, y, vx, vy, life, maxLife, size, type]
    // type: 0 = white steam, 1 = golden potato aroma, 2 = sizzling steak/marshmallow wisp
    this.puffs = new Float32Array(MAX_PUFFS * 8);
    this.puffCursor = 0;

    // Snowflakes: [x, y, vx, vy, depthLayer(0=far,1=mid,2=bokeh), phase]
    this.snow = new Float32Array(MAX_SNOW * 6);
    for (let i = 0; i < MAX_SNOW; i++) {
      const o = i * 6;
      const r = Math.random();
      const layer = r < 0.60 ? 0 : (r < 0.90 ? 1 : 2);
      this.snow[o] = Math.random();
      this.snow[o + 1] = Math.random();
      // Parallax speed by depth: far drifts slowly, near bokeh drifts faster
      const spdScale = layer === 0 ? 0.55 : (layer === 1 ? 1.0 : 1.55);
      this.snow[o + 2] = (0.014 + Math.random() * 0.022) * spdScale;
      this.snow[o + 3] = (0.024 + Math.random() * 0.036) * spdScale;
      this.snow[o + 4] = layer;
      this.snow[o + 5] = Math.random() * Math.PI * 2;
    }

    // Warm airborne dust motes inside the fireplace light cone: [x, y, vx, vy, size, phase]
    this.motes = new Float32Array(MAX_MOTES * 6);
    for (let i = 0; i < MAX_MOTES; i++) {
      const o = i * 6;
      this.motes[o] = 0.24 + Math.random() * 0.52;
      this.motes[o + 1] = 0.28 + Math.random() * 0.58;
      this.motes[o + 2] = (Math.random() - 0.5) * 0.008;
      this.motes[o + 3] = -(0.004 + Math.random() * 0.010);
      this.motes[o + 4] = 0.9 + Math.random() * 1.4;
      this.motes[o + 5] = Math.random() * Math.PI * 2;
    }

    // Shooting stars: [active, x, y, vx, vy, life, maxLife]
    this.meteors = new Float32Array(MAX_METEORS * 7);
    this.meteorCooldown = 7.0 + Math.random() * 10.0;

    // Thrown items (small fixed object pool, zero allocations during gameplay)
    this.thrown = Array.from({ length: MAX_THROWN }, () => ({
      active: false,
      phase: 'flight',   // 'flight' | 'settle'
      itemId: 'oak',
      startX: 0.16,
      startY: 0.86,
      ctrlX: 0.33,
      ctrlY: 0.56,
      targetX: 0.50,
      targetY: 0.76,
      x: 0.16,
      y: 0.86,
      groundY: 0.86,
      arcH: 0.24,
      progress: 0,
      duration: 0.62,
      settleTime: 0,
      settleDuration: 0.9,
      bounceH: 0.022,
      bounceDirX: 0.014,
      angle: 0,
      spin: 5.5,
      flutterPhase: 0,
      trailAccum: 0
    }));

    // Hot steak fat drips falling into fire: [x, y, vx, vy, life, maxLife]
    this.drips = new Float32Array(MAX_DRIPS * 6);
    this.dripCursor = 0;

    this.ambientSparkAccum = 0;
    this.bellowsSparkAccum = 0;
    this.bellowsWispAccum = 0;
    this.kettleSteamAccum = 0;
    this.roastSteamAccum = 0;
    this.dripAccum = 0;
    this.wasRoastOnFire = false;
    this.lastEatBites = 0;
  }

  spawnSpark(x, y, vx, vy, maxLife, size, chemMix = 0) {
    const o = this.sparkCursor * 8;
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
    this.sparks[o] = x;
    this.sparks[o + 1] = y;
    this.sparks[o + 2] = vx;
    this.sparks[o + 3] = vy;
    this.sparks[o + 4] = maxLife;
    this.sparks[o + 5] = maxLife;
    this.sparks[o + 6] = size;
    this.sparks[o + 7] = chemMix;
  }

  spawnSparkBurst(x, y, count, speedScale = 1.0, dirX = 0, chemMix = 0) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.45;
      const spd = (0.08 + Math.random() * 0.24) * speedScale;
      const vx = Math.cos(ang) * spd + dirX * 0.18 + (Math.random() - 0.5) * 0.06;
      const vy = Math.sin(ang) * spd - 0.05 * speedScale;
      this.spawnSpark(
        x + (Math.random() - 0.5) * 0.06,
        y + (Math.random() - 0.5) * 0.02,
        vx, vy,
        0.75 + Math.random() * 1.55,
        1.2 + Math.random() * 2.4,
        chemMix
      );
    }
  }

  spawnAshBurst(x, y, count, liftScale = 1.0) {
    for (let i = 0; i < count; i++) {
      const idx = this.ashCursor;
      this.ashCursor = (this.ashCursor + 1) % MAX_ASH;
      const o = idx * 8;
      const m = idx * 2;
      this.ash[o] = x + (Math.random() - 0.5) * 0.075;
      this.ash[o + 1] = y + (Math.random() - 0.5) * 0.025;
      this.ash[o + 2] = (Math.random() - 0.5) * 0.095;
      this.ash[o + 3] = -(0.09 + Math.random() * 0.14) * liftScale;
      const maxLife = 2.6 + Math.random() * 3.0;
      this.ash[o + 4] = maxLife;
      this.ash[o + 5] = maxLife;
      this.ash[o + 6] = Math.random() * Math.PI * 2;
      this.ash[o + 7] = (Math.random() - 0.5) * 6.0;
      this.ashMeta[m] = 0.48 + Math.random() * 0.68;
      this.ashMeta[m + 1] = Math.floor(Math.random() * 3);
    }
  }

  spawnBellowsWisp(x, y, vx, vy, maxLife, len) {
    const o = this.wispCursor * 7;
    this.wispCursor = (this.wispCursor + 1) % MAX_WISPS;
    this.wisps[o] = x;
    this.wisps[o + 1] = y;
    this.wisps[o + 2] = vx;
    this.wisps[o + 3] = vy;
    this.wisps[o + 4] = maxLife;
    this.wisps[o + 5] = maxLife;
    this.wisps[o + 6] = len;
  }

  spawnPuff(x, y, vx, vy, maxLife, size, type = 0) {
    const o = this.puffCursor * 8;
    this.puffCursor = (this.puffCursor + 1) % MAX_PUFFS;
    this.puffs[o] = x;
    this.puffs[o + 1] = y;
    this.puffs[o + 2] = vx;
    this.puffs[o + 3] = vy;
    this.puffs[o + 4] = maxLife;
    this.puffs[o + 5] = maxLife;
    this.puffs[o + 6] = size;
    this.puffs[o + 7] = type;
  }

  spawnSteamBurst(x, y, count, type = 0) {
    for (let i = 0; i < count; i++) {
      this.spawnPuff(
        x + (Math.random() - 0.5) * 0.06,
        y + (Math.random() - 0.5) * 0.02,
        (Math.random() - 0.5) * 0.09,
        -(0.05 + Math.random() * 0.11),
        1.2 + Math.random() * 1.4,
        14 + Math.random() * 26,
        type
      );
    }
  }

  spawnDrip(x, y, vx = 0) {
    const o = this.dripCursor * 6;
    this.dripCursor = (this.dripCursor + 1) % MAX_DRIPS;
    this.drips[o] = x;
    this.drips[o + 1] = y;
    this.drips[o + 2] = vx + (Math.random() - 0.5) * 0.012;
    this.drips[o + 3] = 0.03 + Math.random() * 0.02;
    this.drips[o + 4] = 0.85;
    this.drips[o + 5] = 0.85;
  }

  spawnWoodpileDust(x, y, isAurora = false) {
    const count = isAurora ? 7 : 5;
    for (let i = 0; i < count; i++) {
      this.spawnPuff(
        x + (Math.random() - 0.5) * 0.045,
        y + (Math.random() - 0.5) * 0.025,
        (Math.random() - 0.5) * 0.04,
        isAurora ? (0.015 + Math.random() * 0.03) : -(0.01 + Math.random() * 0.025),
        0.55 + Math.random() * 0.45,
        isAurora ? (5 + Math.random() * 6) : (4 + Math.random() * 5),
        isAurora ? 0 : 2
      );
    }
  }

  spawnExtinguishSmoke(x, y) {
    for (let i = 0; i < 9; i++) {
      this.spawnPuff(
        x + (Math.random() - 0.5) * 0.022,
        y - 0.012 - i * 0.003,
        (Math.random() - 0.5) * 0.045,
        -(0.055 + Math.random() * 0.06),
        1.0 + Math.random() * 0.75,
        7 + Math.random() * 10,
        0
      );
    }
    this.spawnSparkBurst(x, y - 0.01, 5, 0.45, 0, 0);
  }

  spawnRoastFlipWisp(x, y, tool) {
    const count = tool === 'steak' ? 4 : 2;
    for (let i = 0; i < count; i++) {
      this.spawnPuff(
        x + (Math.random() - 0.5) * 0.02,
        y + (Math.random() - 0.5) * 0.012,
        (Math.random() - 0.5) * 0.05,
        -(0.045 + Math.random() * 0.045),
        0.75 + Math.random() * 0.45,
        8 + Math.random() * 7,
        2
      );
    }
    if (tool === 'steak') {
      this.spawnDrip(x + (Math.random() - 0.5) * 0.018, y + 0.015, (Math.random() - 0.5) * 0.02);
    }
  }

  spawnEnjoyBurst(x, y, isPerfect, biteIdx = 1) {
    const count = isPerfect ? 8 : 5;
    for (let i = 0; i < count; i++) {
      this.spawnPuff(
        x + (Math.random() - 0.5) * 0.032,
        y + (Math.random() - 0.5) * 0.022,
        (Math.random() - 0.5) * 0.06,
        -(0.05 + Math.random() * 0.065),
        1.0 + Math.random() * 0.75,
        10 + Math.random() * 12,
        isPerfect ? 1 : 2
      );
    }
    // Crisp flying toasted crumbs / golden aroma sparks on each bite!
    const sparkCount = isPerfect ? (biteIdx === 2 ? 14 : 7) : 4;
    this.spawnSparkBurst(x, y, sparkCount, isPerfect ? 0.65 : 0.40, 0, 0);
  }

  spawnThrownItem(itemId, startX, startY, targetX, targetY, flickVx = 0, flickVy = 0) {
    let slot = this.thrown.find((t) => !t.active);
    if (!slot) slot = this.thrown[0];
    const dirSign = targetX >= startX ? 1 : -1;
    const flickSpeed = Math.hypot(flickVx, flickVy);
    const speedBoost = Math.min(0.16, flickSpeed * 0.14);

    slot.active = true;
    slot.phase = 'flight';
    slot.itemId = itemId;
    slot.startX = startX;
    slot.startY = startY;
    slot.targetX = targetX + Math.max(-0.055, Math.min(0.055, flickVx * 0.045 + (Math.random() - 0.5) * 0.032));
    slot.targetY = targetY + (Math.random() - 0.5) * 0.014;
    slot.x = startX;
    slot.y = startY;
    slot.groundY = startY;
    slot.progress = 0;
    slot.settleTime = 0;
    slot.flutterPhase = Math.random() * Math.PI * 2;
    slot.trailAccum = 0;

    // Velocity-continuous Bezier control point so flick release seamlessly carries hand momentum!
    const dist = Math.hypot(slot.targetX - startX, slot.targetY - startY);
    const baseArc = Math.max(0.12, Math.min(0.28, 0.14 + dist * 0.28));
    const flickLift = Math.max(-0.06, Math.min(0.14, -flickVy * 0.09));
    const arcH = Math.max(0.10, Math.min(0.34, baseArc + flickLift));
    slot.arcH = arcH;
    slot.ctrlX = (startX + slot.targetX) * 0.5 + Math.max(-0.14, Math.min(0.14, flickVx * 0.11));
    slot.ctrlY = Math.min(startY, slot.targetY) - arcH;

    const distDur = Math.max(0.32, Math.min(0.70, 0.32 + dist * 0.52));

    if (itemId === 'oak') {
      // Heavy seasoned oak log: weighty ballistic arc, natural end-over-end tumble, longer char-in on embers
      slot.duration = Math.max(0.36, distDur * 1.04 - speedBoost * 0.65 + Math.random() * 0.05);
      slot.angle = Math.max(-0.55, Math.min(0.55, flickVx * 0.14 - 0.14));
      slot.spin = dirSign * (3.8 + Math.random() * 2.0 + speedBoost * 6.5);
      slot.settleDuration = 4.20;
      slot.bounceH = 0.020;
      slot.bounceDirX = dirSign * (0.010 + Math.random() * 0.010);
    } else if (itemId === 'pinecone') {
      slot.duration = Math.max(0.32, distDur * 0.90 - speedBoost * 0.65 + Math.random() * 0.05);
      slot.angle = Math.random() * Math.PI * 2;
      slot.spin = dirSign * (7.2 + Math.random() * 3.8);
      slot.settleDuration = 0.80;
      slot.bounceH = 0.032;
      slot.bounceDirX = dirSign * (0.016 + Math.random() * 0.012);
    } else if (itemId === 'paper') {
      // Airy parchment: graceful fluttering glide, then visible 1.45s curling glow-burn shedding soaring ash!
      slot.duration = Math.max(0.55, distDur * 1.35 + Math.random() * 0.08);
      slot.angle = (Math.random() - 0.5) * 0.7;
      slot.spin = dirSign * (2.6 + Math.random() * 1.8);
      slot.settleDuration = 1.45;
      slot.bounceH = 0.008;
      slot.bounceDirX = dirSign * 0.008;
    } else if (itemId === 'salt') {
      slot.duration = Math.max(0.30, distDur * 0.88 - speedBoost * 0.60 + Math.random() * 0.04);
      slot.angle = (Math.random() - 0.5) * 0.6;
      slot.spin = dirSign * (5.2 + Math.random() * 2.6);
      slot.settleDuration = 0.20;
      slot.bounceH = 0.012;
      slot.bounceDirX = dirSign * 0.006;
    } else {
      // Snowball: brisk toss, shatters cleanly on impact
      slot.duration = Math.max(0.28, distDur * 0.80 - speedBoost * 0.60 + Math.random() * 0.04);
      slot.angle = Math.random() * Math.PI;
      slot.spin = dirSign * (5.0 + Math.random() * 3.0);
      slot.settleDuration = 0.0;
      slot.bounceH = 0.0;
      slot.bounceDirX = 0.0;
    }
  }

  step(dt, state, onItemLand, aspect = 16 / 9) {
    const firePos = state.getFireScreenPos();
    const fireplaceW = state.getThemeWeight(0);
    const auroraW = state.getThemeWeight(1);
    const beachW = state.getThemeWeight(2);
    const outdoorW = auroraW + beachW;
    const isOutdoor = outdoorW > 0.5;
    const wind = state.windGust * 0.16 + (auroraW * 0.055 + beachW * 0.036 + fireplaceW * 0.008 * Math.sin(state.time * 1.1));

    // 1. Ambient rising embers from the fire
    const sparkRate = (7.0 + state.fire * 18.0 + state.flare * 26.0 + state.emberBoost * 14.0);
    this.ambientSparkAccum += dt * sparkRate;
    while (this.ambientSparkAccum >= 1.0) {
      this.ambientSparkAccum -= 1.0;
      const spread = isOutdoor ? 0.062 : 0.095;
      this.spawnSpark(
        firePos.x + (Math.random() - 0.5) * spread,
        firePos.y - 0.01 - Math.random() * 0.04,
        wind * 0.4 + (Math.random() - 0.5) * 0.045,
        -(0.08 + Math.random() * 0.15) * (0.7 + state.fire * 0.6),
        0.9 + Math.random() * 1.7,
        1.1 + Math.random() * 2.0,
        state.chemMix
      );
    }

    // 1b. Bellows Oxygen Jet: directional torrent of incandescent embers + pressurized air-stream wisps!
    if (state.bellowsPressure > 0.08) {
      const bp = state.bellowsPressure;
      this.bellowsSparkAccum += dt * (66.0 * bp);
      while (this.bellowsSparkAccum >= 1.0) {
        this.bellowsSparkAccum -= 1.0;
        // Dense swirling torrent of incandescent embers blasted diagonally across & up from the coal bed!
        const originX = firePos.x + (Math.random() - 0.45) * (isOutdoor ? 0.072 : 0.10);
        const originY = firePos.y + 0.008 - Math.random() * 0.032;
        const vx = (0.13 + Math.random() * 0.24) * (0.65 + 0.50 * bp);
        const vy = -(0.14 + Math.random() * 0.24) * (0.75 + 0.45 * bp);
        this.spawnSpark(
          originX, originY, vx, vy,
          0.55 + Math.random() * 0.95,
          1.3 + Math.random() * 2.1,
          state.chemMix
        );
      }
      this.bellowsWispAccum += dt * (18.0 * bp);
      while (this.bellowsWispAccum >= 1.0) {
        this.bellowsWispAccum -= 1.0;
        // Soft subtle warm draft wisps converging from lower-left into the glowing coal core
        const startX = firePos.x - (isOutdoor ? 0.135 : 0.17) - Math.random() * 0.03;
        const startY = firePos.y + 0.022 + (Math.random() - 0.5) * 0.045;
        const vx = 0.44 + Math.random() * 0.18;
        const vy = -(0.06 + Math.random() * 0.06);
        this.spawnBellowsWisp(startX, startY, vx, vy, 0.20 + Math.random() * 0.10, 0.028 + Math.random() * 0.018);
      }
    }

    // Update pressurized bellows air wisps
    for (let i = 0; i < MAX_WISPS; i++) {
      const o = i * 7;
      const life = this.wisps[o + 4];
      if (life <= 0) continue;
      this.wisps[o + 4] = life - dt;
      this.wisps[o] += this.wisps[o + 2] * dt;
      this.wisps[o + 1] += this.wisps[o + 3] * dt;
    }

    // 2. Hearth kettle steam (Theme 0 — aligned to exact aspect-corrected zoomed-out kettle spout!)
    if (fireplaceW > 0.6 && state.kettleHeat > 0.55) {
      this.kettleSteamAccum += dt * (3.5 + state.kettleHeat * 7.5);
      const spoutX = 0.50 + 0.081 / Math.max(aspect, 0.5);
      const spoutY = 0.720;
      while (this.kettleSteamAccum >= 1.0) {
        this.kettleSteamAccum -= 1.0;
        this.spawnPuff(
          spoutX + (Math.random() - 0.5) * 0.005,
          spoutY,
          -0.014 + wind * 0.25 + (Math.random() - 0.5) * 0.008,
          -(0.045 + Math.random() * 0.025),
          1.4 + Math.random() * 0.9,
          6 + Math.random() * 9,
          0
        );
      }
    }

    // 3. Roasting food sizzle aroma / smoke wisps + bite steam & crumbs + extinguish smoke ribbon
    if (state.roast.eating && state.roast.eatBites > this.lastEatBites) {
      this.lastEatBites = state.roast.eatBites;
      this.spawnEnjoyBurst(state.roast.x, state.roast.y, state.roast.eatStage === 'perfect', this.lastEatBites);
    } else if (!state.roast.eating) {
      this.lastEatBites = 0;
    }

    if (this.wasRoastOnFire && !state.roast.onFire && state.roast.tool !== 'none') {
      // Marshmallow flame was just shaken/blown out -> crisp curling white smoke ribbon!
      this.spawnExtinguishSmoke(state.roast.x, state.roast.y);
    }
    this.wasRoastOnFire = state.roast.onFire;

    if (state.roast.tool !== 'none' && (state.roast.sizzle > 0.22 || state.roast.onFire)) {
      this.roastSteamAccum += dt * (state.roast.onFire ? 18.0 : 6.0 * state.roast.sizzle);
      while (this.roastSteamAccum >= 1.0) {
        this.roastSteamAccum -= 1.0;
        const dragWind = wind * 0.3 - (state.roast.vx || 0) * 0.14;
        this.spawnPuff(
          state.roast.x + (Math.random() - 0.5) * 0.016,
          state.roast.y - (state.roast.onFire ? 0.028 : 0.012),
          dragWind + (Math.random() - 0.5) * 0.024,
          -(state.roast.onFire ? 0.075 : 0.05) - Math.random() * 0.045,
          state.roast.onFire ? (0.85 + Math.random() * 0.55) : (0.95 + Math.random() * 0.65),
          state.roast.onFire ? (7 + Math.random() * 9) : (6 + Math.random() * 8),
          state.roast.onFire ? 3 : 2
        );
        if (state.roast.onFire && Math.random() < 0.38) {
          this.spawnSpark(
            state.roast.x + (Math.random() - 0.5) * 0.018,
            state.roast.y - 0.018,
            dragWind * 1.4 + (Math.random() - 0.5) * 0.06,
            -(0.08 + Math.random() * 0.12),
            0.45 + Math.random() * 0.45,
            1.1 + Math.random() * 1.2,
            0
          );
        }
      }

      // Dripping hot fat droplets from sizzling ribeye steak into the fire!
      if (state.roast.tool === 'steak' && state.roast.sizzle > 0.36) {
        this.dripAccum += dt * (1.2 + state.roast.sizzle * 2.4);
        while (this.dripAccum >= 1.0) {
          this.dripAccum -= 1.0;
          this.spawnDrip(
            state.roast.x + (Math.random() - 0.5) * 0.022,
            state.roast.y + 0.016,
            wind * 0.15
          );
        }
      }
    }

    // Update falling steak fat drips -> mini ember flare on hitting fire
    for (let i = 0; i < MAX_DRIPS; i++) {
      const o = i * 6;
      const life = this.drips[o + 4];
      if (life <= 0) continue;
      this.drips[o + 4] = life - dt;
      this.drips[o + 3] += 0.95 * dt; // Gravity
      this.drips[o] += this.drips[o + 2] * dt;
      this.drips[o + 1] += this.drips[o + 3] * dt;
      if (this.drips[o + 1] >= firePos.y - 0.01) {
        this.drips[o + 4] = 0;
        if (Math.abs(this.drips[o] - firePos.x) < 0.14) {
          this.spawnSparkBurst(this.drips[o], firePos.y - 0.01, 4, 0.65, 0, state.chemMix);
          state.flareTarget = Math.min(1.0, state.flareTarget + 0.04);
        }
      }
    }

    // Update Sparks
    for (let i = 0; i < MAX_SPARKS; i++) {
      const o = i * 8;
      const life = this.sparks[o + 4];
      if (life <= 0) continue;
      this.sparks[o + 4] = life - dt;
      const sway = Math.sin(state.time * 5.2 + i * 1.7) * 0.075;
      this.sparks[o + 2] += (wind * 0.55 + sway) * dt;
      this.sparks[o + 3] -= 0.03 * dt; // Gentle thermal buoyancy
      this.sparks[o] += this.sparks[o + 2] * dt;
      this.sparks[o + 1] += this.sparks[o + 3] * dt;
    }

    // Update Glowing Paper Ash
    for (let i = 0; i < MAX_ASH; i++) {
      const o = i * 8;
      const life = this.ash[o + 4];
      if (life <= 0) continue;
      this.ash[o + 4] = life - dt;
      const flutter = Math.sin(state.time * 3.8 + i * 2.3) * 0.14;
      this.ash[o + 2] += (wind * 0.45 + flutter - this.ash[o + 2] * 1.4) * dt;
      this.ash[o] += this.ash[o + 2] * dt;
      this.ash[o + 1] += this.ash[o + 3] * dt;
      this.ash[o + 6] += this.ash[o + 7] * dt;
    }

    // Update Puffs
    for (let i = 0; i < MAX_PUFFS; i++) {
      const o = i * 8;
      const life = this.puffs[o + 4];
      if (life <= 0) continue;
      this.puffs[o + 4] = life - dt;
      this.puffs[o + 2] += (wind * 0.25 - this.puffs[o + 2] * 0.6) * dt;
      this.puffs[o] += this.puffs[o + 2] * dt;
      this.puffs[o + 1] += this.puffs[o + 3] * dt;
      this.puffs[o + 6] += 11.0 * dt; // Gently expands as it rises
    }

    // Update Indoor Hearth Airborne Dust Motes (Theme 0 Fireplace only)
    if (fireplaceW > 0.05) {
      for (let i = 0; i < MAX_MOTES; i++) {
        const o = i * 6;
        const ph = this.motes[o + 5];
        const driftX = Math.sin(state.time * 0.65 + ph) * 0.008;
        const driftY = Math.cos(state.time * 0.45 + ph * 1.3) * 0.004;
        this.motes[o] += (this.motes[o + 2] + driftX + wind * 0.08) * dt;
        this.motes[o + 1] += (this.motes[o + 3] + driftY) * dt;
        if (this.motes[o + 1] < 0.16) {
          this.motes[o + 1] = 0.86;
          this.motes[o] = 0.24 + Math.random() * 0.52;
        }
        if (this.motes[o] < 0.15) this.motes[o] = 0.85;
        if (this.motes[o] > 0.85) this.motes[o] = 0.15;
      }
    }

    // Update Arctic Snowflakes (Theme 1 Aurora ONLY)
    if (auroraW > 0.05) {
      for (let i = 0; i < MAX_SNOW; i++) {
        const o = i * 6;
        const sway = Math.sin(state.time * 1.4 + this.snow[o + 5]) * 0.012;
        this.snow[o] += (this.snow[o + 2] + wind * 0.25 + sway) * dt;
        this.snow[o + 1] += this.snow[o + 3] * dt;
        if (this.snow[o] > 1.04) this.snow[o] -= 1.08;
        if (this.snow[o] < -0.04) this.snow[o] += 1.08;
        if (this.snow[o + 1] > 1.02) {
          this.snow[o + 1] = -0.02;
          this.snow[o] = Math.random();
        }
      }
    }

    // Shooting Stars across both open night-sky themes (Aurora & Starry Night Beach!)
    if (outdoorW > 0.05) {
      this.meteorCooldown -= dt * (beachW > 0.5 ? 1.35 : 1.0);
      if (this.meteorCooldown <= 0) {
        this.meteorCooldown = (beachW > 0.5 ? 9.5 : 14.0) + Math.random() * 14.0;
        for (let m = 0; m < MAX_METEORS; m++) {
          const o = m * 7;
          if (this.meteors[o] <= 0) {
            this.meteors[o] = 1;
            this.meteors[o + 1] = 0.14 + Math.random() * 0.68;
            this.meteors[o + 2] = 0.05 + Math.random() * 0.24;
            const dir = Math.random() > 0.5 ? 1 : -1;
            this.meteors[o + 3] = dir * (0.34 + Math.random() * 0.18);
            this.meteors[o + 4] = 0.15 + Math.random() * 0.10;
            this.meteors[o + 5] = 0.72;
            this.meteors[o + 6] = 0.72;
            break;
          }
        }
      }
      for (let m = 0; m < MAX_METEORS; m++) {
        const o = m * 7;
        if (this.meteors[o] <= 0) continue;
        this.meteors[o + 5] -= dt;
        if (this.meteors[o + 5] <= 0) {
          this.meteors[o] = 0;
          continue;
        }
        this.meteors[o + 1] += this.meteors[o + 3] * dt;
        this.meteors[o + 2] += this.meteors[o + 4] * dt;
      }
    }

    // Update Thrown Parabolic Items (Flight -> Impact Bounce -> Char/Settle into Ember Bed)
    for (let i = 0; i < MAX_THROWN; i++) {
      const it = this.thrown[i];
      if (!it.active) continue;

      if (it.phase === 'flight') {
        it.progress += dt / it.duration;
        const p = Math.min(1.0, it.progress);
        // Smooth quadratic Bezier matching launch velocity + drag preview arc!
        const xp = it.itemId === 'paper' ? 1 - Math.pow(1 - p, 1.32) : p;
        const inv = 1.0 - xp;
        const flutterX = it.itemId === 'paper' ? Math.sin(p * Math.PI * 3.5 + it.flutterPhase) * 0.024 * Math.sin(p * Math.PI) : 0;
        const flutterY = it.itemId === 'paper' ? Math.cos(p * Math.PI * 4.0 + it.flutterPhase) * 0.012 * Math.sin(p * Math.PI) : 0;

        it.x = inv * inv * it.startX + 2 * inv * xp * it.ctrlX + xp * xp * it.targetX + flutterX;
        it.groundY = it.startY + (it.targetY - it.startY) * xp;
        it.y = inv * inv * it.startY + 2 * inv * xp * it.ctrlY + xp * xp * it.targetY + flutterY;
        it.angle += it.spin * dt * (it.itemId === 'paper' ? (0.4 + 0.6 * Math.cos(p * 8.0)) : 1.0);

        // Mid-flight micro trails (salt crystal dust, powdery snow crumbs)
        if (it.itemId === 'salt' || it.itemId === 'snowball') {
          it.trailAccum += dt * (it.itemId === 'salt' ? 22.0 : 14.0);
          while (it.trailAccum >= 1.0) {
            it.trailAccum -= 1.0;
            if (it.itemId === 'salt') {
              this.spawnSpark(
                it.x + (Math.random() - 0.5) * 0.012,
                it.y + (Math.random() - 0.5) * 0.012,
                (Math.random() - 0.5) * 0.03,
                0.02 + Math.random() * 0.03,
                0.35 + Math.random() * 0.25,
                1.4 + Math.random() * 1.0,
                1.0
              );
            } else {
              this.spawnPuff(
                it.x + (Math.random() - 0.5) * 0.01,
                it.y + (Math.random() - 0.5) * 0.01,
                (Math.random() - 0.5) * 0.02,
                0.02 + Math.random() * 0.02,
                0.38,
                3.5 + Math.random() * 3.0,
                0
              );
            }
          }
        }

        if (it.progress >= 1.0) {
          it.progress = 1.0;
          it.x = it.targetX;
          it.y = it.targetY;
          it.groundY = it.targetY;
          if (onItemLand) onItemLand(it.itemId, it.targetX, it.targetY);
          if (it.settleDuration > 0.01) {
            it.phase = 'settle';
            it.settleTime = 0;
            // Dampen spin sharply upon hitting the charred log bed
            it.spin *= 0.24;
          } else {
            it.active = false;
          }
        }
      } else {
        // Settle phase: micro-bounce off logs, then rest & char seamlessly into the glowing ember bed
        it.settleTime += dt;
        const sp = Math.min(1.0, it.settleTime / it.settleDuration);
        const bouncePhase = Math.min(1.0, it.settleTime / 0.24);
        const hop = Math.sin(bouncePhase * Math.PI) * it.bounceH * (1.0 - bouncePhase * 0.35);
        it.x = it.targetX + it.bounceDirX * Math.min(1.0, bouncePhase * 1.15);
        // Burning parchment gently lifts on hot updraft as it curls to ash!
        const paperLift = it.itemId === 'paper' ? -Math.pow(sp, 1.8) * 0.036 : sp * 0.008;
        it.y = it.targetY - hop + paperLift;
        it.groundY = it.targetY + sp * 0.008;
        it.angle += it.spin * dt * Math.max(0, 1.0 - bouncePhase * 1.1);

        // Signature continuous thermal effects during settle!
        if (it.itemId === 'paper' && sp > 0.08 && sp < 0.96) {
          // Continuously shed irregular glowing charred ash flakes rising high on thermal draft!
          it.trailAccum += dt * 19.0;
          while (it.trailAccum >= 1.0) {
            it.trailAccum -= 1.0;
            this.spawnAshBurst(it.x, it.y - 0.008, 1, 1.15);
            if (Math.random() < 0.45) {
              this.spawnSpark(
                it.x + (Math.random() - 0.5) * 0.03,
                it.y - 0.01,
                wind * 0.5 + (Math.random() - 0.5) * 0.06,
                -(0.11 + Math.random() * 0.14),
                0.7 + Math.random() * 0.8,
                1.2 + Math.random() * 1.4,
                state.chemMix
              );
            }
          }
        } else if (it.itemId === 'pinecone' && sp > 0.06 && sp < 0.85) {
          // Resinous dry pinecone scales keep bursting in rapid golden spark showers!
          it.trailAccum += dt * 26.0;
          while (it.trailAccum >= 1.0) {
            it.trailAccum -= 1.0;
            this.spawnSparkBurst(it.x, it.y - 0.008, 2, 1.35, (Math.random() - 0.5) * 0.4, state.chemMix);
          }
        }

        if (it.settleTime >= it.settleDuration) {
          it.active = false;
        }
      }
    }
  }
}
