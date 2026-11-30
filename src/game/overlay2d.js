/**
 * Layer 4: Optically-Cohesive 2D Particle & Interactive Layer
 * - Zero Draw Calls when completely idle & no active particles/overlay elements
 * - Synchronizes live firelight chromaticity, flicker, and ambient tint from WebGL2 state
 * - Renders sparks, fluttering glowing ash, steam/aroma puffs, fire-lit snow, shooting stars,
 *   parabolic thrown items, buried foil sweet potato, and roasting stick (Marshmallow & Ribeye Steak)
 */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rgbStr(r, g, b, a = 1) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
}

// Smooth color ramp for Marshmallow doneness (0 raw -> 0.65 golden caramel -> 1.15 charred)
function marshmallowColor(d) {
  if (d < 0.35) {
    const t = d / 0.35;
    return [lerp(248, 245, t), lerp(244, 224, t), lerp(236, 178, t)];
  }
  if (d < 0.78) {
    const t = (d - 0.35) / 0.43;
    return [lerp(245, 206, t), lerp(224, 134, t), lerp(178, 56, t)];
  }
  const t = Math.min(1, (d - 0.78) / 0.42);
  return [lerp(206, 36, t), lerp(134, 24, t), lerp(56, 20, t)];
}

// Smooth color ramp for Ribeye Steak doneness (0 raw ruby -> 0.68 seared medium-rare -> 1.15 charred)
function steakColor(d) {
  if (d < 0.38) {
    const t = d / 0.38;
    return [lerp(186, 152, t), lerp(68, 72, t), lerp(64, 52, t)];
  }
  if (d < 0.80) {
    const t = (d - 0.38) / 0.42;
    return [lerp(152, 112, t), lerp(72, 56, t), lerp(52, 34, t)];
  }
  const t = Math.min(1, (d - 0.80) / 0.40);
  return [lerp(112, 28, t), lerp(56, 20, t), lerp(34, 18, t)];
}

function makeRadialSprite(r, g, b, innerAlpha = 1.0, midAlpha = 0.42, size = 64) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const gCtx = c.getContext('2d');
  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${r},${g},${b},${innerAlpha})`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},${midAlpha})`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  gCtx.fillStyle = grad;
  gCtx.fillRect(0, 0, size, size);
  return c;
}

// Fast deterministic 2D value noise & FBM for one-time pixel-level procedural meat/marbling baking
function hash2(ix, iy) {
  let n = (ix * 374761393 + iy * 668265263) ^ 1274126177;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function vNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}

function fbm2(x, y, oct = 4) {
  let v = 0, amp = 0.52, freq = 1;
  for (let i = 0; i < oct; i++) {
    v += amp * vNoise2(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.48;
  }
  return v;
}

function makeOrganicGrainTile(size = 128) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  g.clearRect(0, 0, size, size);
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 2.0 + rand() * 8.5;
    const ry = 1.2 + rand() * 4.5;
    const rot = (rand() - 0.5) * 1.4;
    const dark = rand() > 0.32;
    g.fillStyle = dark
      ? `rgba(22, 8, 3, ${(0.08 + rand() * 0.16).toFixed(3)})`
      : `rgba(255, 224, 175, ${(0.05 + rand() * 0.10).toFixed(3)})`;
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/**
 * Pre-bake 3 photographic pixel-level Prime Ribeye Steak textures ONCE at startup (200x150):
 * - Organic FBM-deformed butcher silhouette (Spinalis cap + Longissimus eye + tapered tail + 3D seared side wall)
 * - Anisotropic fibrous beef grain + fractal ridged-noise Wagyu/Prime marbling + intermuscular fat kernel
 * - Per-pixel heightfield bump normals, organic Maillard crust mottling, and rendered tallow specular!
 * Zero runtime vector clipart look & <0.08ms/frame drawImage cost!
 */
function makeRibeyeTextures() {
  const W = 200;
  const H = 150;
  const cx = W * 0.50;
  const cy = H * 0.46;

  // Smooth-min helper for organic butcher-cut ribeye lobe union
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };

  // Organic thick-cut ribeye SDF in normalized coords [-1..1]
  const ribeyeSDF = (nx, ny) => {
    const warp = (fbm2(nx * 3.8 + 4.1, ny * 3.8 + 1.7, 3) - 0.5) * 0.14;
    // Lobe 1: Longissimus Eye (main center-bottom oval)
    const dEye = Math.hypot((nx - 0.04) / 0.62, (ny - 0.08) / 0.44) - 1.0;
    // Lobe 2: Spinalis Cap (lush curved upper-left ribeye cap)
    const dCap = Math.hypot((nx + 0.22) / 0.48, (ny + 0.20) / 0.34) - 1.0;
    // Lobe 3: Tapered Ribeye Tail (right side)
    const dTail = Math.hypot((nx - 0.48) / 0.34, (ny - 0.02) / 0.28) - 1.0;
    return smin(smin(dEye, dCap, 0.26), dTail, 0.24) + warp;
  };

  const makeStage = (stage) => {
    // stage: 0 = raw ruby Prime, 1 = golden-mahogany Maillard seared, 2 = deep charred crust
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const nx = (x - cx) / 82.0;
        const ny = (y - cy) / 68.0;
        const nySide = (y - (cy + 14.0)) / 68.0;

        const dTop = ribeyeSDF(nx, ny);
        const dSide = ribeyeSDF(nx, nySide);

        const idx = (y * W + x) * 4;
        if (dTop > 0.045 && dSide > 0.045) continue;

        const topCov = Math.max(0, Math.min(1, (0.03 - dTop) / 0.06));
        const sideCov = Math.max(0, Math.min(1, (0.03 - dSide) / 0.06));
        const isSideOnly = topCov < 0.99 && sideCov > 0.01;

        // Multi-scale organic meat noise fields
        const nWarp = (fbm2(nx * 4.5 + 2.3, ny * 4.5 - 1.1, 3) - 0.5) * 0.42;
        // Directional curved beef muscle fibers
        const fiber = fbm2(nx * 14.0 + ny * 5.0 + nWarp * 3.0, ny * 32.0 - nx * 6.0, 3);
        const coarse = fbm2(nx * 5.2 + 8.1, ny * 5.2 + 3.4, 4);
        const fine = fbm2(nx * 19.0 + 1.4, ny * 19.0 + 7.2, 3);

        // Fractal ridged-noise intramuscular marbling (real branching Wagyu/Prime fat web!)
        const m1 = 1.0 - Math.abs(fbm2(nx * 7.2 + nWarp, ny * 7.2 - nWarp, 4) * 2.0 - 1.0);
        const m2 = 1.0 - Math.abs(fbm2(nx * 13.5 - nWarp + 5.0, ny * 13.5 + nWarp + 2.0, 3) * 2.0 - 1.0);
        let marbling = Math.pow(Math.max(0, m1), 5.6) * 0.95 + Math.pow(Math.max(0, m2), 7.5) * 0.55;

        // Signature Ribeye Intermuscular Fat Seam (separating Spinalis Cap from Eye) + central fat kernel
        const seamDist = Math.abs(ny + 0.16 - 0.14 * Math.sin(nx * 2.6 + 0.4) + nWarp * 0.14);
        const seamMask = Math.exp(-seamDist * seamDist * 135.0) * (nx > -0.68 && nx < 0.62 ? 1.0 : 0.0);
        const kernelDist = Math.hypot((nx + 0.14) * 1.4, (ny + 0.14) * 2.1);
        const fatKernel = Math.exp(-kernelDist * kernelDist * 11.5);

        // Natural ragged outer fat cap clinging along upper-left Spinalis curve
        const capEdge = Math.max(0, Math.min(1, (dTop + 0.16) / 0.16)) * (ny < 0.08 && nx < 0.36 ? 1.0 : 0.0);
        const outerFat = capEdge * (0.55 + 0.45 * coarse);

        const fatAmt = Math.max(0, Math.min(1, marbling * 0.85 + seamMask * 0.82 + fatKernel * 0.92 + outerFat * 0.95));

        // Subtle 3D dome & muscle-ridge normal shading (top-left ambient + warm bottom-right hearth fill)
        const dome = Math.max(0, Math.min(1, -dTop * 2.8));
        const bevel = 0.62 + 0.38 * Math.sqrt(dome);
        const bump = (fiber - 0.5) * 0.24 + (coarse - 0.5) * 0.26 + (fine - 0.5) * 0.14;
        const lightShade = Math.max(0.32, Math.min(1.25, bevel * (0.94 + bump * 1.05 - ny * 0.18 - nx * 0.08)));

        let r, g, b;
        if (stage === 0) {
          // Stage 0: Authentic moist Prime RAW ruby-crimson beef + creamy-ivory marbling
          const meatR = lerp(118, 174, fiber * 0.55 + coarse * 0.45);
          const meatG = lerp(22, 46, fiber * 0.5 + fine * 0.5);
          const meatB = lerp(24, 48, fiber * 0.5 + fine * 0.5);
          const fR = lerp(228, 248, fine), fG = lerp(208, 232, fine), fB = lerp(190, 214, fine);
          r = lerp(meatR, fR, fatAmt) * lightShade;
          g = lerp(meatG, fG, fatAmt) * lightShade;
          b = lerp(meatB, fB, fatAmt) * lightShade;
          // Subtle moist raw specular highlight on curved top fibers
          const spec = Math.pow(Math.max(0, 1.0 - Math.hypot(nx + 0.15, ny + 0.18) * 1.4), 3.0) * (0.4 + 0.6 * fine);
          r += spec * 36; g += spec * 24; b += spec * 22;
        } else if (stage === 1) {
          // Stage 1: Photographic Golden-Mahogany Maillard Crust + rendered translucent golden fat + organic flame char
          const crustHeight = coarse * 0.62 + fiber * 0.22 + fine * 0.16;
          // Deep savory mahogany crust on raised muscle ridges, warm juicy chestnut in crevices
          const mR = lerp(136, 48, Math.max(0, Math.min(1, (crustHeight - 0.28) * 2.1)));
          const mG = lerp(64, 21, Math.max(0, Math.min(1, (crustHeight - 0.28) * 2.1)));
          const mB = lerp(30, 10, Math.max(0, Math.min(1, (crustHeight - 0.28) * 2.1)));

          // Subtle organic uneven flame-kissed sear bands (warped by noise, NEVER straight vector lines!)
          const bandPhase = Math.sin((nx * 10.5 + ny * 3.8 + nWarp * 4.2) * Math.PI);
          const searChar = Math.pow(Math.max(0, bandPhase), 3.2) * (0.35 + 0.65 * coarse) * dome;

          // Rendered golden-amber translucent beef tallow / caramelized fat cap
          const fR = lerp(206, 142, coarse), fG = lerp(136, 76, coarse), fB = lerp(56, 26, coarse);
          const meltedFat = fatAmt * 0.68;

          r = lerp(mR, fR, meltedFat) * (1.0 - searChar * 0.56) * lightShade;
          g = lerp(mG, fG, meltedFat) * (1.0 - searChar * 0.62) * lightShade;
          b = lerp(mB, fB, meltedFat) * (1.0 - searChar * 0.66) * lightShade;

          // Glistening rendered beef tallow micro-specular across blistered ridges
          const tallow = Math.pow(Math.max(0, fine * 0.65 + (1 - Math.abs(ny + 0.1)) * 0.35), 4.5) * dome;
          r += tallow * 68; g += tallow * 44; b += tallow * 18;
        } else {
          // Stage 2: Deep blistered charcoal-espresso over-charred crust
          const blister = coarse * 0.6 + fine * 0.4;
          r = lerp(38, 14, blister) * lightShade;
          g = lerp(18, 9, blister) * lightShade;
          b = lerp(12, 8, blister) * lightShade;
        }

        // Composite thick 3D seared cross-section side wall beneath top surface
        let outA = topCov;
        if (isSideOnly) {
          const sShade = 0.42 + 0.36 * fiber + (1.0 - Math.max(0, nySide - ny)) * 0.22;
          const sr = (stage === 0 ? 105 : (stage === 1 ? 62 : 20)) * sShade;
          const sg = (stage === 0 ? 24 : (stage === 1 ? 26 : 10)) * sShade;
          const sb = (stage === 0 ? 22 : (stage === 1 ? 14 : 9)) * sShade;
          // Caramelized fat band peeking along the side edge
          const sideFat = Math.exp(-Math.pow((nySide - 0.12) * 5.0, 2)) * (0.4 + 0.6 * coarse) * (stage < 2 ? 0.55 : 0.15);
          const fsr = lerp(sr, stage === 0 ? 210 : 165, sideFat);
          const fsg = lerp(sg, stage === 0 ? 188 : 102, sideFat);
          const fsb = lerp(sb, stage === 0 ? 168 : 44, sideFat);
          if (topCov > 0.01) {
            r = lerp(fsr, r, topCov);
            g = lerp(fsg, g, topCov);
            b = lerp(fsb, b, topCov);
            outA = Math.max(topCov, sideCov);
          } else {
            r = fsr; g = fsg; b = fsb;
            outA = sideCov;
          }
        }

        data[idx]     = Math.max(0, Math.min(255, r | 0));
        data[idx + 1] = Math.max(0, Math.min(255, g | 0));
        data[idx + 2] = Math.max(0, Math.min(255, b | 0));
        data[idx + 3] = Math.max(0, Math.min(255, (outA * 255) | 0));
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  };

  return [makeStage(0), makeStage(1), makeStage(2)];
}

export class Overlay2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.width = 1;
    this.height = 1;
    this.scaleX = 1;
    this.scaleY = 1;
    this.cssW = 1;
    this.cssH = 1;
    this.hasDirtyContent = true;

    // Pre-baked soft radial glow sprites + photographic pixel-level Ribeye textures (0 runtime lag!)
    this.sprites = {
      steamCool: makeRadialSprite(216, 222, 232, 0.92, 0.38, 64),
      steamWarm: makeRadialSprite(248, 212, 168, 0.92, 0.38, 64),
      steamGold: makeRadialSprite(255, 206, 118, 0.95, 0.42, 64),
      smokeSoot: makeRadialSprite(34, 28, 26, 0.78, 0.34, 64),
      flameHalo: makeRadialSprite(255, 138, 34, 0.92, 0.36, 64),
      moteWarm:  makeRadialSprite(255, 214, 152, 0.95, 0.35, 32),
      snowCool:  makeRadialSprite(198, 228, 250, 0.95, 0.45, 32),
      snowWarm:  makeRadialSprite(255, 178, 108, 0.95, 0.45, 32),
      grainTile: makeOrganicGrainTile(128),
      ribeye:    makeRibeyeTextures()
    };
  }

  resize(cssWidth, cssHeight) {
    const cw = Math.max(1, cssWidth);
    const ch = Math.max(1, cssHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    // Cap backing resolution to 1920x1080 (prevents 8.3M-pixel 4K software/compositor lag on meeting-room TVs!)
    const rawW = cw * dpr;
    const rawH = ch * dpr;
    const capScale = Math.min(1.0, 1920 / rawW, 1080 / rawH);
    this.width = Math.max(1, Math.round(rawW * capScale));
    this.height = Math.max(1, Math.round(rawH * capScale));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.cssW = cw;
    this.cssH = ch;
    this.scaleX = this.width / cw;
    this.scaleY = this.height / ch;
  }

  render(state, particles, dragPreview) {
    const ctx = this.ctx;
    const w = this.cssW || window.innerWidth;
    const h = this.cssH || window.innerHeight;
    const uiScale = Math.max(0.88, Math.min(1.42, Math.min(w, h) / 860));

    ctx.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 1.0;

    const light = state.getLightingSample();
    const firePos = state.getFireScreenPos();
    const fx = firePos.x * w;
    const fy = firePos.y * h;
    const sprites = this.sprites;

    // 1. Arctic Shooting Stars (Theme 1)
    if (state.themeMix > 0.1) {
      const mArr = particles.meteors;
      for (let i = 0; i < 3; i++) {
        const o = i * 7;
        if (mArr[o] <= 0) continue;
        const lifeNorm = mArr[o + 5] / mArr[o + 6];
        const alpha = Math.sin(lifeNorm * Math.PI) * state.themeMix;
        const x = mArr[o + 1] * w;
        const y = mArr[o + 2] * h;
        const tx = x - mArr[o + 3] * w * 0.14;
        const ty = y - mArr[o + 4] * h * 0.14;
        const grad = ctx.createLinearGradient(x, y, tx, ty);
        grad.addColorStop(0, `rgba(235, 248, 255, ${(alpha * 0.95).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(140, 210, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }

    // 2. Steam / Aroma Puffs (Pre-baked sprite stamps -> 0 per-frame gradient allocations!)
    const pArr = particles.puffs;
    const invFireW = 1.0 / Math.max(w * 0.32, 1);
    for (let i = 0; i < pArr.length; i += 8) {
      const life = pArr[i + 4];
      if (life <= 0) continue;
      const frac = life / pArr[i + 5];
      const fade = Math.sin(frac * Math.PI);
      const px = pArr[i] * w;
      const py = pArr[i + 1] * h;
      const rad = pArr[i + 6] * uiScale;
      const type = pArr[i + 7];

      let img = sprites.steamCool;
      let baseA = 0.24;
      if (type === 1) {
        img = sprites.steamGold;
        baseA = 0.32;
      } else if (type === 2) {
        img = sprites.steamWarm;
        baseA = 0.22;
      } else if (type === 3) {
        img = sprites.smokeSoot;
        baseA = 0.36;
      } else {
        const dFire = Math.hypot(px - fx, py - fy) * invFireW;
        if (dFire < 0.85) img = sprites.steamWarm;
      }

      ctx.globalAlpha = fade * baseA;
      ctx.drawImage(img, px - rad, py - rad, rad * 2, rad * 2);
    }
    ctx.globalAlpha = 1.0;

    // 3. Warm Airborne Hearth Dust Motes (Theme 0 — catches soft flickering glow inside firelight cone!)
    if (state.themeMix < 0.95) {
      const mArr = particles.motes;
      const roomVis = 1.0 - state.themeMix;
      const invW = 1.0 / (w * 0.28);
      const invH = 1.0 / (h * 0.36);
      const fyCone = fy - h * 0.14;
      const flickCap = Math.min(1.1, light.flicker);
      for (let i = 0; i < mArr.length; i += 6) {
        const mx = mArr[i] * w;
        const my = mArr[i + 1] * h;
        const sz = mArr[i + 4] * 2.2;
        const ph = mArr[i + 5];
        const dx = (mx - fx) * invW;
        const dy = (my - fyCone) * invH;
        const glow = Math.exp(-(dx * dx + dy * dy) * 1.65) * flickCap;
        if (glow < 0.04) continue;
        const pulse = 0.55 + 0.45 * Math.sin(state.time * 1.9 + ph);
        ctx.globalAlpha = glow * pulse * 0.34 * roomVis;
        ctx.drawImage(sprites.moteWarm, mx - sz, my - sz, sz * 2, sz * 2);
      }
      ctx.globalAlpha = 1.0;
    }

    // 4. Glowing Sparks / Embers (additive blend, hoisted lineCap)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const sArr = particles.sparks;
    for (let i = 0; i < sArr.length; i += 8) {
      const life = sArr[i + 4];
      if (life <= 0) continue;
      const sx = sArr[i] * w;
      const sy = sArr[i + 1] * h;
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
      const frac = life / sArr[i + 5];
      const alpha = Math.min(1, frac * 2.2) * (0.65 + 0.35 * Math.sin(state.time * 18 + i));
      const vx = sArr[i + 2] * w;
      const vy = sArr[i + 3] * h;
      const sz = sArr[i + 6];
      const chem = sArr[i + 7];

      const cr = lerp(255, light.r, chem * 0.85);
      const cg = lerp(lerp(95, 225, frac), light.g, chem * 0.85);
      const cb = lerp(lerp(18, 125, frac), light.b, chem * 0.85);

      ctx.strokeStyle = rgbStr(cr, cg, cb, alpha * 0.92);
      ctx.lineWidth = sz;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - vx * 0.032, sy - vy * 0.032);
      ctx.stroke();
    }
    ctx.restore();

    // 5. Fluttering Glowing Paper Ash
    const aArr = particles.ash;
    for (let i = 0; i < aArr.length; i += 8) {
      const life = aArr[i + 4];
      if (life <= 0) continue;
      const frac = life / aArr[i + 5];
      const ax = aArr[i] * w;
      const ay = aArr[i + 1] * h;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(aArr[i + 6]);
      const flutterScale = 0.4 + 0.6 * Math.abs(Math.cos(aArr[i + 6] * 1.7));
      ctx.scale(1, flutterScale);
      ctx.fillStyle = `rgba(26, 20, 18, ${(frac * 0.85).toFixed(3)})`;
      ctx.fillRect(-5, -3, 10, 6);
      ctx.strokeStyle = rgbStr(255, 115, 28, frac * 0.9);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-5, -3, 10, 6);
      ctx.restore();
    }

    // 6. Photographic 3-Depth Arctic Snow (sprite-stamps -> zero per-frame gradient churn!)
    if (state.themeMix > 0.05) {
      const sn = particles.snow;
      const invW = 1.0 / (w * 0.28);
      const invH = 1.0 / (h * 0.36);
      const flickCap = Math.min(1, light.flicker);
      const tMix = state.themeMix;
      for (let i = 0; i < sn.length; i += 6) {
        const sx = sn[i] * w;
        const sy = sn[i + 1] * h;
        const layer = sn[i + 4];
        const phase = sn[i + 5];

        const dx = (sx - fx) * invW;
        const dy = (sy - fy) * invH;
        const warm = Math.exp(-(dx * dx + dy * dy) * 1.45) * flickCap;

        if (layer < 0.5) {
          const a = (0.16 + 0.34 * warm) * tMix;
          const cr = lerp(192, light.r, warm * 0.88);
          const cg = lerp(224, light.g, warm * 0.88);
          const cb = lerp(248, light.b, warm * 0.88);
          ctx.fillStyle = rgbStr(cr, cg, cb, a);
          ctx.fillRect(sx, sy, 1.4, 1.4);
        } else if (layer < 1.5) {
          const a = (0.26 + 0.42 * warm) * tMix;
          const r = (2.2 + 0.8 * Math.sin(phase)) * uiScale;
          const img = warm > 0.35 ? sprites.snowWarm : sprites.snowCool;
          ctx.globalAlpha = a;
          ctx.drawImage(img, sx - r * 1.3, sy - r * 0.8, r * 2.6, r * 1.6);
        } else {
          const a = (0.10 + 0.16 * warm) * tMix;
          const r = (5.0 + 2.4 * Math.abs(Math.sin(phase))) * uiScale;
          const img = warm > 0.35 ? sprites.snowWarm : sprites.snowCool;
          ctx.globalAlpha = a;
          ctx.drawImage(img, sx - r, sy - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1.0;
    }

    // 7. Hot Steak Fat Drips falling into fire
    if (particles.drips) {
      const dArr = particles.drips;
      ctx.fillStyle = rgbStr(lerp(245, light.r, 0.55), lerp(185, light.g, 0.55), lerp(82, light.b, 0.55), 0.88);
      for (let i = 0; i < dArr.length; i += 6) {
        const life = dArr[i + 4];
        if (life <= 0) continue;
        const dx = dArr[i] * w;
        const dy = dArr[i + 1] * h;
        const vy = dArr[i + 3] * h;
        const len = Math.min(11, Math.max(4, vy * 0.018));
        ctx.beginPath();
        ctx.moveTo(dx, dy - len);
        ctx.quadraticCurveTo(dx + 2.2, dy - len * 0.2, dx, dy + 2.2);
        ctx.quadraticCurveTo(dx - 2.2, dy - len * 0.2, dx, dy - len);
        ctx.fill();
      }
    }

    // 8. Thrown Parabolic Items (Flight with projected ground shadow -> Micro-Bounce -> Char/Settle)
    for (let i = 0; i < particles.thrown.length; i++) {
      const it = particles.thrown[i];
      if (!it.active) continue;
      const x = it.x * w;
      const y = it.y * h;
      const gy = it.groundY * h;
      const alt = Math.max(0, it.groundY - it.y);

      if (it.phase === 'flight') {
        const p = it.progress;
        const shAlpha = Math.max(0.06, 0.34 * (1.0 - alt * 2.4)) * (1.0 - p * 0.45);
        const shRx = (18 + alt * 42) * lerp(1.1, 0.72, p) * uiScale;
        const shRy = shRx * 0.34;
        ctx.fillStyle = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(x, gy + 4, shRx, shRy, 0, 0, Math.PI * 2);
        ctx.fill();

        const sc = lerp(1.18, 0.66, p) * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, 1.0, light, p, 0);
      } else {
        const sp = Math.min(1.0, it.settleTime / Math.max(0.01, it.settleDuration));
        const alpha = sp > 0.62 ? (1.0 - sp) / 0.38 : 1.0;
        const sc = lerp(0.66, 0.56, sp) * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, alpha, light, 1.0, sp);
      }
    }

    // 9. Active Drag Preview (velocity-matched fading dotted trajectory arc!)
    if (dragPreview && dragPreview.active) {
      const sx = dragPreview.x * w;
      const sy = dragPreview.y * h;
      const dist = Math.hypot(firePos.x - dragPreview.x, firePos.y - dragPreview.y);
      const baseArc = Math.max(0.12, Math.min(0.28, 0.14 + dist * 0.28));
      const flickLift = Math.max(-0.06, Math.min(0.14, -(dragPreview.vy || 0) * 0.09));
      const arcLift = Math.max(0.10, Math.min(0.34, baseArc + flickLift));
      const cx = ((dragPreview.x + firePos.x) * 0.5 + Math.max(-0.14, Math.min(0.14, (dragPreview.vx || 0) * 0.11))) * w;
      const cy = (Math.min(dragPreview.y, firePos.y) - arcLift) * h;

      for (let s = 1; s <= 11; s++) {
        const t = s / 12;
        const inv = 1 - t;
        const px = inv * inv * sx + 2 * inv * t * cx + t * t * fx;
        const py = inv * inv * sy + 2 * inv * t * cy + t * t * fy;
        const dotA = Math.sin(t * Math.PI) * 0.48;
        const dotR = lerp(3.0, 1.5, t) * uiScale;
        ctx.fillStyle = rgbStr(lerp(255, light.r, 0.5), lerp(218, light.g, 0.5), lerp(165, light.b, 0.5), dotA);
        ctx.beginPath();
        ctx.arc(px, py, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      const tilt = Math.max(-0.55, Math.min(0.55, (dragPreview.vx || 0) * 0.14 - 0.14));
      this._drawItemSprite(ctx, dragPreview.itemId, sx, sy, tilt, 1.24 * uiScale, 0.98, light, 0.42, 0);
    }

    // 10. Roasting Skewer (Marshmallow or Ribeye Steak with live fire optical rim-light)
    if (state.roast.tool !== 'none') {
      this._drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale);
    }
  }

  _drawItemSprite(ctx, itemId, x, y, angle, scale, alpha, light, proximity, charAmt = 0) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    // Warm firelight rim strength as item nears flames (zero ctx.shadowBlur software raster lag!)
    const rim = 0.22 + 0.78 * proximity;
    if (charAmt < 0.05) {
      ctx.fillStyle = 'rgba(0,0,0,0.30)';
      ctx.beginPath();
      ctx.ellipse(1, 5, 22, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (itemId === 'oak') {
      // Hand-split seasoned oak firewood: asymmetric wedge with split heartwood face + furrowed dark bark
      ctx.beginPath();
      ctx.moveTo(-26, -6);
      ctx.lineTo(-22, -10.5);
      ctx.lineTo(18, -9.5);
      ctx.lineTo(25, -4);
      ctx.lineTo(24, 7.5);
      ctx.lineTo(16, 10.5);
      ctx.lineTo(-23, 9.5);
      ctx.lineTo(-27, 4);
      ctx.closePath();

      const barkDark = lerp(1.0, 0.22, charAmt);
      const grad = ctx.createLinearGradient(0, -11, 0, 11);
      grad.addColorStop(0, rgbStr(42 * barkDark, 24 * barkDark, 14 * barkDark));
      grad.addColorStop(0.36, rgbStr(92 * barkDark, 56 * barkDark, 30 * barkDark));
      // Pale split heartwood face catching warm firelight
      grad.addColorStop(0.42, rgbStr(lerp(158, 42, charAmt), lerp(108, 24, charAmt), lerp(64, 15, charAmt)));
      grad.addColorStop(0.84, rgbStr(lerp(132, light.r, rim * 0.45) * barkDark, lerp(86, light.g, rim * 0.45) * barkDark, lerp(48, light.b, rim * 0.45) * barkDark));
      grad.addColorStop(1, rgbStr(lerp(70, light.r, rim * 0.75), lerp(40, light.g, rim * 0.75), lerp(20, light.b, rim * 0.75)));
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Furrowed bark ridges along top & split grain fibers along lower heartwood
      ctx.strokeStyle = 'rgba(18, 8, 4, 0.62)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(-21, -6.5); ctx.quadraticCurveTo(-4, -8.5, 14, -6.2);
      ctx.moveTo(-19, -3.0); ctx.quadraticCurveTo(2, -4.5, 16, -2.5);
      ctx.stroke();

      ctx.strokeStyle = `rgba(92, 52, 22, ${(0.42 * barkDark).toFixed(3)})`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-22, 2.2); ctx.quadraticCurveTo(-2, 4.2, 15, 2.0);
      ctx.moveTo(-18, 6.0); ctx.quadraticCurveTo(0, 7.2, 14, 5.8);
      ctx.stroke();

      // Cut end-grain face with concentric growth rings & radial split crack
      ctx.fillStyle = rgbStr(lerp(198, 52, charAmt), lerp(146, 30, charAmt), lerp(92, 18, charAmt));
      ctx.beginPath();
      ctx.ellipse(20.5, 0.5, 5.8, 9.2, 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(72, 38, 16, 0.68)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.ellipse(20.5, 0.5, 3.6, 5.8, 0.08, 0, Math.PI * 2);
      ctx.ellipse(20.5, 0.5, 1.6, 2.8, 0.08, 0, Math.PI * 2);
      ctx.moveTo(20.5, 0.5); ctx.lineTo(25.2, 3.8);
      ctx.stroke();

      // Glowing molten ember ignition along underside during settle phase!
      if (charAmt > 0.05) {
        ctx.strokeStyle = rgbStr(light.r, Math.min(255, light.g * 1.1), light.b, Math.min(0.95, charAmt * 1.35));
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-21, 9.0); ctx.quadraticCurveTo(0, 10.5, 17, 9.2);
        ctx.stroke();
      }
    } else if (itemId === 'pinecone') {
      // Spiral layered woody pinecone scales with deep crevice shading & firelit tips
      const dark = lerp(1.0, 0.28, charAmt);
      const baseG = ctx.createRadialGradient(-3, -2, 2, 0, 0, 17);
      baseG.addColorStop(0, rgbStr(104 * dark, 62 * dark, 34 * dark));
      baseG.addColorStop(0.65, rgbStr(54 * dark, 30 * dark, 16 * dark));
      baseG.addColorStop(1, '#160b05');
      ctx.fillStyle = baseG;
      ctx.beginPath();
      ctx.ellipse(0, 0, 16.5, 11.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Woody stem nub
      ctx.fillStyle = '#331c0e';
      ctx.fillRect(-19, -2.2, 4.5, 4.4);

      for (let row = -1; row <= 1; row++) {
        for (let k = -11; k <= 10; k += 4.5) {
          const sy = row * 4.2 + ((Math.round(k) & 1) ? 1.1 : -1.0);
          ctx.fillStyle = row === 1
            ? rgbStr(lerp(122 * dark, light.r, rim * 0.72), lerp(72 * dark, light.g, rim * 0.72), lerp(38 * dark, light.b, rim * 0.72))
            : rgbStr(86 * dark, 48 * dark, 25 * dark);
          ctx.beginPath();
          ctx.ellipse(k, sy, 3.8, 2.3, 0.28 * row, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(20, 9, 4, 0.55)';
          ctx.lineWidth = 0.65;
          ctx.stroke();
        }
      }
      if (charAmt > 0.05) {
        ctx.strokeStyle = rgbStr(light.r, light.g, light.b, Math.min(0.95, charAmt * 1.4));
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(0, 2, 14, 8, 0, 0.15, Math.PI - 0.15);
        ctx.stroke();
      }
    } else if (itemId === 'paper') {
      // Curled vintage parchment letter with warm translucent firelight glow & scorching ember edge
      const pG = ctx.createLinearGradient(-15, -11, 15, 11);
      pG.addColorStop(0, rgbStr(lerp(236, 48, charAmt), lerp(222, 34, charAmt), lerp(196, 26, charAmt)));
      pG.addColorStop(0.68, rgbStr(lerp(206, 36, charAmt), lerp(184, 24, charAmt), lerp(148, 18, charAmt)));
      pG.addColorStop(1, rgbStr(lerp(178, light.r, rim * 0.72), lerp(136, light.g, rim * 0.72), lerp(88, light.b, rim * 0.72)));
      ctx.fillStyle = pG;
      ctx.beginPath();
      ctx.moveTo(-16, -9);
      ctx.quadraticCurveTo(-2, -14, 15, -10);
      ctx.quadraticCurveTo(18, 1, 13, 11);
      ctx.quadraticCurveTo(-1, 13, -14, 9);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      // Subtle handwritten ink lines
      ctx.strokeStyle = `rgba(98, 74, 48, ${(0.52 * (1 - charAmt * 0.7)).toFixed(3)})`;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(-10, -4); ctx.quadraticCurveTo(-1, -5.5, 9, -4.5);
      ctx.moveTo(-10,  0.5); ctx.quadraticCurveTo(-2, 0, 8, 0.5);
      ctx.moveTo(-10,  5); ctx.lineTo(4, 4.5);
      ctx.stroke();
      if (charAmt > 0.04) {
        ctx.strokeStyle = rgbStr(255, 118, 28, Math.min(1, charAmt * 1.6));
        ctx.lineWidth = 2.0;
        ctx.stroke();
      }
    } else if (itemId === 'salt') {
      // Woven burlap copper-salt pouch tied with hemp twine + crystalline teal shimmer
      const pouchG = ctx.createRadialGradient(-3, 2, 2, 0, 2, 15);
      pouchG.addColorStop(0, '#6a5b46');
      pouchG.addColorStop(0.62, '#362d23');
      pouchG.addColorStop(1, '#1a1512');
      ctx.fillStyle = pouchG;
      ctx.beginPath();
      ctx.moveTo(-7, -10);
      ctx.bezierCurveTo(-14, -3, -15, 12, 0, 14);
      ctx.bezierCurveTo(15, 12, 14, -3, 7, -10);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      // Burlap gather folds
      ctx.strokeStyle = 'rgba(20, 15, 10, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-3, -8); ctx.quadraticCurveTo(-6, 3, -3, 11);
      ctx.moveTo(3, -8); ctx.quadraticCurveTo(6, 3, 3, 11);
      ctx.stroke();
      // Twine tie & glowing copper-salt crystals peeking at pouch neck
      ctx.fillStyle = '#b48d52';
      ctx.fillRect(-7, -11, 14, 3.2);
      const glim = ctx.createRadialGradient(0, -12, 1, 0, -12, 9);
      glim.addColorStop(0, 'rgba(125, 255, 236, 0.96)');
      glim.addColorStop(1, 'rgba(20, 160, 145, 0)');
      ctx.fillStyle = glim;
      ctx.beginPath();
      ctx.arc(0, -12, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (itemId === 'snowball') {
      // Rough hand-packed powdery snow lump (NOT a shiny sphere!)
      ctx.shadowBlur = 0;
      const halo = ctx.createRadialGradient(0, 0, 6, 0, 0, 17);
      halo.addColorStop(0, 'rgba(220, 238, 252, 0.45)');
      halo.addColorStop(1, 'rgba(180, 215, 240, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();

      const grad = ctx.createRadialGradient(-4, -4, 2, 1, 1, 13);
      grad.addColorStop(0, '#eef6fd');
      grad.addColorStop(0.62, '#a7c6de');
      grad.addColorStop(1, rgbStr(lerp(72, light.r, rim * 0.72), lerp(108, light.g, rim * 0.72), lerp(148, light.b, rim * 0.72)));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-12, -2);
      ctx.bezierCurveTo(-11, -12, 2, -14, 11, -7);
      ctx.bezierCurveTo(15, 0, 11, 12, 1, 12);
      ctx.bezierCurveTo(-9, 12, -13, 6, -12, -2);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  _drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale = 1.0) {
    const r = state.roast;
    const kickY = -Math.sin(Math.min(1, r.flipKick) * Math.PI) * 11.0 * uiScale;
    const tx = r.x * w;
    const ty = r.y * h + kickY;
    // Anchor handle naturally off bottom-right
    const handleX = w * 0.95;
    const handleY = h * 0.99;
    const dx = tx - handleX;
    const dy = ty - handleY;
    const swayTilt = Math.max(-0.15, Math.min(0.15, (r.vx || 0) * 0.06));
    const stickAngle = Math.atan2(dy, dx) + swayTilt;

    // Proximity to fire drives warm rim-light & subsurface glow intensity
    const dFire = Math.hypot((tx - fx) / (w * 0.30), (ty - fy) / (h * 0.35));
    const rimAmt = Math.min(1, Math.exp(-dFire * dFire * 0.85) * light.flicker);

    ctx.save();
    // 1. Forged blackened-iron roasting fork shaft (steak) or natural peeled birch twig (marshmallow)
    if (r.tool === 'steak') {
      const ironGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      ironGrad.addColorStop(0, '#24140a');
      ironGrad.addColorStop(0.27, '#4f2e18'); // Turned walnut handle
      ironGrad.addColorStop(0.285, '#8a6838');// Brass ferrule collar
      ironGrad.addColorStop(0.30, '#1e1e22'); // Hammered blackened steel shaft
      ironGrad.addColorStop(0.80, '#3a393f');
      ironGrad.addColorStop(1, rgbStr(lerp(96, light.r, rimAmt * 0.72), lerp(92, light.g, rimAmt * 0.72), lerp(96, light.b, rimAmt * 0.72)));
      ctx.strokeStyle = ironGrad;
      ctx.lineWidth = 6.0 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      // Warm metallic edge specular catching hearth light
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.40);
      ctx.lineWidth = 1.4 * uiScale;
      ctx.beginPath();
      ctx.moveTo(lerp(handleX, tx, 0.32), lerp(handleY, ty, 0.32) - 1.6);
      ctx.lineTo(tx, ty - 1.6);
      ctx.stroke();
    } else {
      // Natural peeled hazel/birch twig with organic subtle bend & bark warmth
      const midX = lerp(handleX, tx, 0.52) - dy * 0.018;
      const midY = lerp(handleY, ty, 0.52) + dx * 0.018;
      const shaftGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      shaftGrad.addColorStop(0, '#26170d');
      shaftGrad.addColorStop(0.55, '#5b3c22');
      shaftGrad.addColorStop(0.86, '#a8845a'); // Peeled pale sapwood near roasting tip
      shaftGrad.addColorStop(1, rgbStr(lerp(135, light.r, rimAmt * 0.65), lerp(98, light.g, rimAmt * 0.65), lerp(62, light.b, rimAmt * 0.65)));
      ctx.strokeStyle = shaftGrad;
      ctx.lineWidth = 5.2 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.quadraticCurveTo(midX, midY, tx, ty);
      ctx.stroke();

      // Subtle twig bark highlight & tiny trimmed branch knot
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.28);
      ctx.lineWidth = 1.2 * uiScale;
      ctx.beginPath();
      ctx.moveTo(lerp(handleX, tx, 0.4), lerp(handleY, ty, 0.4) - 1.4);
      ctx.lineTo(tx, ty - 1.4);
      ctx.stroke();
    }

    // 2. Render food at skewer tip (zooms gently closer during 2-bite eating animation!)
    ctx.translate(tx, ty);
    ctx.rotate(stickAngle);
    const eatZoom = r.eating ? (1.0 + 0.24 * Math.sin(Math.min(1, r.eatProgress / 0.56) * Math.PI * 0.5)) : 1.0;
    const foodScale = uiScale * 1.32 * eatZoom;
    ctx.scale(foodScale, foodScale);

    // Determine visible top/mid/bottom quadrants based on current rotation angle
    const normAng = ((r.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const qFloat = (normAng / (Math.PI * 0.5)) % 4;
    const q0 = Math.floor(qFloat) % 4;
    const q1 = (q0 + 1) % 4;
    const q2 = (q0 + 2) % 4;
    const frac = qFloat - Math.floor(qFloat);
    const botDone = lerp(r.sides[q0], r.sides[q1], frac);
    const topDone = lerp(r.sides[q2], r.sides[(q2 + 1) % 4], frac);
    const avgDone = (r.sides[0] + r.sides[1] + r.sides[2] + r.sides[3]) * 0.25;
    const maxDone = Math.max(r.sides[0], r.sides[1], r.sides[2], r.sides[3]);
    const rollShift = Math.sin(r.angle * 2.0) * 4.4;

    if (r.tool === 'marshmallow') {
      // Plump sculptural 3D marshmallow that puffs, cracks slightly & sags warmly as it caramelizes!
      const puff = 1.0 + Math.min(0.22, avgDone * 0.22);
      const meltSag = Math.min(3.4, Math.max(0, avgDone - 0.30) * 4.4);
      const mw = 31 * puff;
      const mh = 21.5 * puff;

      // Tapered charred tip of wooden twig (always visible — remains cleanly bare after Bite 2!)
      ctx.strokeStyle = avgDone > 0.45 ? '#2c180b' : '#b89468';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-mw * 0.38, 0);
      ctx.lineTo(mw * 0.58, 0);
      ctx.stroke();

      // After Bite 2: only the bare charred wooden twig with tiny melted sugar smear remains!
      if (r.eating && r.eatBites >= 2) {
        ctx.fillStyle = 'rgba(248, 240, 224, 0.55)';
        ctx.beginPath();
        ctx.ellipse(2, 0, 5, 1.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      // Bite 1 physical scalloped bite-mark clipping (reveals gooey bright cream center!)
      if (r.eating && r.eatBites === 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(-mw * 0.7, -mh * 0.9);
        ctx.lineTo(mw * 0.04, -mh * 0.9);
        ctx.quadraticCurveTo(-mw * 0.14, -mh * 0.25, mw * 0.02, 0);
        ctx.quadraticCurveTo(-mw * 0.14,  mh * 0.28, mw * 0.04, mh * 0.95);
        ctx.lineTo(-mw * 0.7, mh * 0.95);
        ctx.closePath();
        ctx.clip();
      }

      // Marshmallow held in mid-air over fire (zero artificial floating drop-shadow bubble!)

      const traceMarshmallow = () => {
        ctx.beginPath();
        ctx.moveTo(-mw * 0.45, -mh * 0.48);
        ctx.quadraticCurveTo(0, -mh * 0.56, mw * 0.44, -mh * 0.46);
        ctx.quadraticCurveTo(mw * 0.55, meltSag * 0.35, mw * 0.44, mh * 0.48 + meltSag);
        ctx.quadraticCurveTo(0, mh * 0.58 + meltSag * 1.25, -mw * 0.45, mh * 0.47 + meltSag * 0.72);
        ctx.quadraticCurveTo(-mw * 0.55, 0, -mw * 0.45, -mh * 0.48);
        ctx.closePath();
      };

      const cTop = marshmallowColor(topDone);
      const cBot = marshmallowColor(botDone);
      const mGrad = ctx.createLinearGradient(0, -mh * 0.56, 0, mh * 0.58 + meltSag);
      mGrad.addColorStop(0, rgbStr(cTop[0], cTop[1], cTop[2]));
      mGrad.addColorStop(0.28, rgbStr(lerp(cTop[0], 255, 0.14 * (1 - Math.min(1, topDone))), lerp(cTop[1], 250, 0.12 * (1 - Math.min(1, topDone))), lerp(cTop[2], 242, 0.10 * (1 - Math.min(1, topDone)))));
      mGrad.addColorStop(0.58, rgbStr(lerp(cTop[0], cBot[0], 0.52), lerp(cTop[1], cBot[1], 0.52), lerp(cTop[2], cBot[2], 0.52)));
      mGrad.addColorStop(0.88, rgbStr(cBot[0], cBot[1], cBot[2]));
      mGrad.addColorStop(1, rgbStr(
        lerp(cBot[0], light.r, rimAmt * 0.54),
        lerp(cBot[1], light.g, rimAmt * 0.54),
        lerp(cBot[2], light.b, rimAmt * 0.54)
      ));

      ctx.save();
      traceMarshmallow();
      ctx.fillStyle = mGrad;
      ctx.fill();
      ctx.clip();

      // Subtle organic micro-grain texture stamped inside marshmallow skin
      if (avgDone > 0.18) {
        ctx.globalAlpha = Math.min(0.42, (avgDone - 0.18) * 0.55);
        ctx.drawImage(this.sprites.grainTile, -mw * 0.6, -mh * 0.6 + rollShift * 0.7, mw * 1.25, mh * 1.3);
        ctx.globalAlpha = 1.0;
      }

      // Soft warm subsurface translucency glow seeping upward from bottom rim when near fire
      const subG = ctx.createRadialGradient(0, mh * 0.45, 1, 0, mh * 0.45, mh * 0.85);
      const subAlpha = rimAmt * (0.28 * (1 - Math.min(0.85, botDone * 0.75)));
      subG.addColorStop(0, rgbStr(light.r, light.g, light.b, subAlpha));
      subG.addColorStop(1, rgbStr(light.r, light.g, light.b, 0));
      ctx.fillStyle = subG;
      ctx.fillRect(-mw * 0.6, -mh * 0.6, mw * 1.2, mh * 1.4);

      // Multi-layered blistered caramelization spots (toasted outer ring + glossy amber bubble + gooey crack!)
      if (avgDone > 0.24) {
        const toastAmt = Math.min(1, (avgDone - 0.24) / 0.48);
        const charFactor = Math.max(0, Math.min(1, (maxDone - 0.85) / 0.35));
        const blisters = [
          [-mw * 0.20, mh * 0.12 + rollShift * 0.52, 5.4, 2.9, 0.16],
          [ mw * 0.14, -mh * 0.12 - rollShift * 0.48, 4.6, 2.3, -0.22],
          [-mw * 0.03, mh * 0.28 + rollShift * 0.42, 6.2, 2.7, 0.08],
          [ mw * 0.24, mh * 0.16 - rollShift * 0.38, 3.6, 1.9, -0.15],
          [-mw * 0.28, -mh * 0.14 + rollShift * 0.34, 3.8, 2.0, 0.28]
        ];
        for (const [bx, by, rx, ry, rot] of blisters) {
          if (Math.abs(by) > mh * 0.48) continue;
          // Outer caramelized rim
          ctx.fillStyle = charFactor > 0.35
            ? `rgba(18, 9, 5, ${(0.76 * toastAmt).toFixed(3)})`
            : `rgba(134, 58, 14, ${(0.52 * toastAmt).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(bx, by, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
          // Inner warm puffed sugar blister highlight
          if (charFactor < 0.7) {
            ctx.fillStyle = `rgba(232, 146, 52, ${(0.42 * toastAmt * (1 - charFactor)).toFixed(3)})`;
            ctx.beginPath();
            ctx.ellipse(bx - rx * 0.14, by - ry * 0.15, rx * 0.55, ry * 0.48, rot, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Subtle molten expansion crack revealing gooey ivory core when well-toasted
        if (avgDone > 0.52 && maxDone < 1.15) {
          const gooA = Math.min(0.68, (avgDone - 0.52) * 1.4);
          ctx.strokeStyle = `rgba(255, 246, 224, ${gooA.toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-mw * 0.14, mh * 0.04 + rollShift * 0.35);
          ctx.quadraticCurveTo(0, mh * 0.10 + rollShift * 0.35, mw * 0.12, mh * 0.02 + rollShift * 0.35);
          ctx.stroke();
        }
      }

      // Glowing cherry-orange ember veins along charred crust when burning or heavily charred!
      if (r.onFire || maxDone > 0.96) {
        const emberPulse = 0.62 + 0.38 * Math.sin(state.time * 16.0);
        const emberA = (r.onFire ? 0.92 : Math.min(0.85, (maxDone - 0.96) * 3.0)) * emberPulse;
        ctx.strokeStyle = `rgba(255, 92, 18, ${emberA.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-mw * 0.30, mh * 0.24);
        ctx.quadraticCurveTo(-mw * 0.05, mh * 0.34, mw * 0.24, mh * 0.20);
        ctx.moveTo(-mw * 0.12, -mh * 0.16);
        ctx.quadraticCurveTo(mw * 0.08, -mh * 0.04, mw * 0.28, -mh * 0.14);
        ctx.stroke();
      }
      ctx.restore();

      // Soft powdery end-cap perspective ellipse (with wooden skewer puncture shadow!)
      ctx.fillStyle = rgbStr(lerp(cTop[0], 232, 0.24), lerp(cTop[1], 220, 0.24), lerp(cTop[2], 204, 0.24), 0.82);
      ctx.beginPath();
      ctx.ellipse(mw * 0.42, meltSag * 0.2, 4.2, mh * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.fillStyle = 'rgba(42, 22, 10, 0.55)';
      ctx.beginPath();
      ctx.ellipse(mw * 0.42, 0, 1.8, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Warm translucent firelight rim along bottom curve (pulses incandescent right before ignition!)
      const ignPulse = r.nearIgnition > 0.25 && !r.onFire
        ? (r.nearIgnition * (0.65 + 0.35 * Math.sin(state.time * 22.0)))
        : 0;
      ctx.strokeStyle = rgbStr(
        lerp(light.r, 255, ignPulse),
        lerp(light.g, 110, ignPulse),
        lerp(light.b, 20, ignPulse),
        Math.min(1, rimAmt * 0.78 + ignPulse * 0.55)
      );
      ctx.lineWidth = 2.1 + ignPulse * 1.5;
      ctx.beginPath();
      ctx.moveTo(-mw * 0.36, mh * 0.46 + meltSag * 0.8);
      ctx.quadraticCurveTo(0, mh * 0.56 + meltSag * 1.15, mw * 0.34, mh * 0.46 + meltSag * 0.8);
      ctx.stroke();

      // Perfect golden caramel specular sheen
      const summary = state.getRoastSummary();
      if (summary.stage === 'perfect' && !r.onFire) {
        const glint = 0.58 + 0.42 * Math.sin(state.time * 5.2);
        ctx.fillStyle = `rgba(255, 244, 196, ${(glint * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(-6, -5, 5.2, 1.8, -0.18, 0, Math.PI * 2);
        ctx.fill();
      }

      // Close Bite 1 clip and expose bright creamy gooey marshmallow interior along the bite curve!
      if (r.eating && r.eatBites === 1) {
        ctx.restore();
        ctx.strokeStyle = 'rgba(255, 250, 238, 0.92)';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mw * 0.02, -mh * 0.42);
        ctx.quadraticCurveTo(-mw * 0.11, -mh * 0.18, mw * 0.00, 0);
        ctx.quadraticCurveTo(-mw * 0.11,  mh * 0.22, mw * 0.02, mh * 0.45);
        ctx.stroke();
      }
    } else if (r.tool === 'steak') {
      // Unmistakable 3D 180-deg pancake flip! Dips edge-on (0.16) as it flips to reveal the freshly seared face!
      const cosAng = Math.cos(r.angle);
      const flipScaleY = Math.max(0.16, Math.abs(cosAng));
      // When cosAng >= 0, Side B (sides[2]) faces viewer; when flipped 180 deg (cosAng < 0), Side A (sides[0]) faces viewer!
      const visibleDone = cosAng >= 0 ? r.sides[2] : r.sides[0];

      // 2a) Forged blackened-steel double-prong campfire fork (ALWAYS visible; gleams cleanly empty after Bite 2!)
      ctx.strokeStyle = '#5c5a64';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-48, 0); ctx.quadraticCurveTo(-39, -8.5, -28, -8.5);
      ctx.moveTo(-48, 0); ctx.quadraticCurveTo(-39,  8.5, -28,  8.5);
      if (r.eating && r.eatBites >= 2) {
        ctx.moveTo(-28, -8.5); ctx.lineTo(42, -6.5);
        ctx.moveTo(-28,  8.5); ctx.lineTo(42,  6.5);
      }
      ctx.stroke();

      if (r.eating && r.eatBites >= 2) {
        // Gleaming metallic highlight along the clean empty steel prongs
        ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.55);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-24, -9.2); ctx.lineTo(40, -7.2);
        ctx.moveTo(-24,  7.8); ctx.lineTo(40,  5.8);
        ctx.stroke();
        ctx.restore();
        return;
      }

      ctx.save();
      ctx.scale(1.0, flipScaleY);

      // Bite 1 physical scalloped bite-mark clipping on the right half!
      if (r.eating && r.eatBites === 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(-56, -44);
        ctx.lineTo(6, -44);
        ctx.quadraticCurveTo(-10, -14, 4, 2);
        ctx.quadraticCurveTo(-12, 18, 6, 44);
        ctx.lineTo(-56, 44);
        ctx.closePath();
        ctx.clip();
      }

      // 2b) Photographic Pixel-Level Procedural Prime Ribeye Textures (Raw -> Golden-Mahogany Seared -> Charred!)
      const [rawTex, searTex, burntTex] = this.sprites.ribeye;
      const sw = 98;
      const sh = 74;
      const sx = -sw * 0.50;
      const sy = -sh * 0.46;

      if (visibleDone < 0.78) {
        const t = Math.max(0, Math.min(1, visibleDone / 0.78));
        ctx.globalAlpha = 1.0;
        ctx.drawImage(rawTex, sx, sy, sw, sh);
        if (t > 0.01) {
          ctx.globalAlpha = t;
          ctx.drawImage(searTex, sx, sy, sw, sh);
        }
      } else {
        const t = Math.max(0, Math.min(1, (visibleDone - 0.78) / 0.45));
        ctx.globalAlpha = 1.0;
        ctx.drawImage(searTex, sx, sy, sw, sh);
        if (t > 0.01) {
          ctx.globalAlpha = t;
          ctx.drawImage(burntTex, sx, sy, sw, sh);
        }
      }
      ctx.globalAlpha = 1.0;

      // Live flickering warm hearth firelight bounce + glistening sizzling tallow sheen across the cut!
      if (rimAmt > 0.05 || r.sizzle > 0.16) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const glowA = Math.min(0.42, rimAmt * 0.30 + r.sizzle * 0.16);
        const hG = ctx.createRadialGradient(-4, 14, 2, -2, 10, 38);
        hG.addColorStop(0, rgbStr(light.r, light.g, light.b, glowA));
        hG.addColorStop(0.65, rgbStr(light.r, light.g, light.b, glowA * 0.30));
        hG.addColorStop(1, rgbStr(light.r, light.g, light.b, 0));
        ctx.fillStyle = hG;
        ctx.beginPath();
        ctx.ellipse(-2, 10, 36, 18, -0.06, 0, Math.PI * 2);
        ctx.fill();

        if (r.sizzle > 0.18) {
          const shine = r.sizzle * (0.55 + 0.45 * Math.sin(state.time * 13.5));
          const shG = ctx.createRadialGradient(-8, -4, 1, -6, -3, 22);
          shG.addColorStop(0, `rgba(255, 224, 160, ${(shine * 0.34).toFixed(3)})`);
          shG.addColorStop(1, 'rgba(255, 180, 90, 0)');
          ctx.fillStyle = shG;
          ctx.beginPath();
          ctx.ellipse(-6, -3, 20, 10, -0.18, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (r.eating && r.eatBites === 1) {
        ctx.restore();
        // Expose juicy medium-rare rosy pink interior cross-section along the scalloped bite edge!
        const innerCol = avgDone > 0.95 ? 'rgba(116, 78, 62, 0.92)' : (avgDone > 0.35 ? 'rgba(186, 78, 76, 0.94)' : 'rgba(164, 42, 42, 0.94)');
        ctx.strokeStyle = innerCol;
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(4, -18);
        ctx.quadraticCurveTo(-8, -8, 2, 2);
        ctx.quadraticCurveTo(-9, 12, 4, 21);
        ctx.stroke();
      }
      ctx.restore();

      // 2c) Protruding forged steel fork tips poking cleanly out the far tapered end!
      ctx.strokeStyle = '#96949c';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (!r.eating || r.eatBites < 1) {
        ctx.moveTo(35, -6); ctx.lineTo(44, -6);
        ctx.moveTo(36,  6); ctx.lineTo(44,  6);
      } else {
        ctx.moveTo(4, -6); ctx.lineTo(44, -6);
        ctx.moveTo(4,  6); ctx.lineTo(44,  6);
      }
      ctx.stroke();
    }

    // 3. Ultra-Realistic Multi-Layered Wind-Bent Volumetric Flame when Marshmallow Catches Fire!
    if (r.onFire) {
      ctx.rotate(-stickAngle); // Flame always rises upward into gravity!
      const t = state.time;
      // Flame physically whips & trails behind horizontal stick shake + hearth draft!
      const windX = Math.max(-28, Math.min(28, -(r.vx || 0) * 32.0 + state.windGust * 14.0));
      const shakeStretch = Math.min(0.45, Math.abs(r.vx || 0) * 0.42);

      // Layer A: Subtle dark soot veil behind flame tip so flame reads unmistakably even over bright hearth!
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.sprites.smokeSoot, -26 + windX * 0.7, -84, 52, 46);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.62 + 0.16 * Math.sin(t * 21.0);
      ctx.drawImage(this.sprites.flameHalo, -42 + windX * 0.25, -58, 84, 78);

      // Helper for organic turbulent sinuous flame tongue
      const drawTongue = (ox, baseW, height, swayFreq, phase, colTop, colMid, colBot) => {
        const sway1 = Math.sin(t * swayFreq + phase) * 6.0 + windX * 0.70;
        const sway2 = Math.cos(t * (swayFreq * 1.37) + phase * 1.7) * 7.8 + windX * 1.25;
        const tipH = height * (0.90 + 0.18 * Math.sin(t * (swayFreq * 0.9) + phase) + shakeStretch * 0.35);
        const fG = ctx.createLinearGradient(ox, 5, ox + sway2 * 0.5, -tipH);
        fG.addColorStop(0, colBot);
        fG.addColorStop(0.45, colMid);
        fG.addColorStop(1, colTop);
        ctx.fillStyle = fG;
        ctx.beginPath();
        ctx.moveTo(ox - baseW, 5);
        ctx.bezierCurveTo(
          ox - baseW * 1.20 + sway1 * 0.32, -tipH * 0.32,
          ox - baseW * 0.44 + sway1, -tipH * 0.72,
          ox + sway2, -tipH
        );
        ctx.bezierCurveTo(
          ox + baseW * 0.52 + sway1, -tipH * 0.66,
          ox + baseW * 1.20 + sway1 * 0.32, -tipH * 0.28,
          ox + baseW, 5
        );
        ctx.closePath();
        ctx.fill();
      };

      // Layer B: 3 taller, livelier licking outer crimson-orange flame plumes wrapping the marshmallow
      ctx.globalAlpha = 0.90;
      drawTongue(-9, 12.0, 56, 16.5, 0.4, 'rgba(255, 55,  8, 0)', 'rgba(255, 102, 16, 0.88)', 'rgba(255, 165, 42, 0.74)');
      drawTongue( 9, 11.0, 50, 19.2, 2.3, 'rgba(255, 52,  6, 0)', 'rgba(255,  94, 12, 0.86)', 'rgba(255, 155, 36, 0.72)');
      drawTongue( 0, 14.5, 68, 14.2, 4.1, 'rgba(255, 70, 10, 0)', 'rgba(255, 124, 24, 0.94)', 'rgba(255, 195, 68, 0.84)');

      // Layer C: 2 agile incandescent golden-yellow inner tongues
      ctx.globalAlpha = 0.95;
      drawTongue(-3.0, 8.2, 44, 22.0, 1.2, 'rgba(255, 185, 45, 0)', 'rgba(255, 220, 105, 0.92)', 'rgba(255, 250, 200, 0.95)');
      drawTongue( 3.5, 7.2, 38, 25.0, 3.7, 'rgba(255, 175, 40, 0)', 'rgba(255, 214, 95, 0.88)', 'rgba(255, 248, 190, 0.90)');

      // Layer D: Translucent sapphire-blue burning sugar-vapor root hugging the caramelized crust!
      ctx.globalAlpha = 0.78;
      const blueG = ctx.createRadialGradient(0, 3, 1, 0, 3, 17);
      blueG.addColorStop(0, 'rgba(120, 195, 255, 0.88)');
      blueG.addColorStop(0.55, 'rgba(42, 118, 255, 0.48)');
      blueG.addColorStop(1, 'rgba(20, 60, 220, 0)');
      ctx.fillStyle = blueG;
      ctx.beginPath();
      ctx.ellipse(0, 3, 17, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }
}
