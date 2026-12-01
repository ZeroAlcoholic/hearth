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

// 4-stage culinary caramelization ramp for Marshmallow:
// 0..0.32 creamy white -> 0.32..0.68 golden honey -> 0.68..1.04 rich toasted caramel-brown (微焦) -> 1.04..1.40 blackened char
function marshmallowColor(d) {
  if (d < 0.32) {
    const t = d / 0.32;
    return [lerp(249, 246, t), lerp(245, 232, t), lerp(238, 202, t)];
  }
  if (d < 0.68) {
    const t = (d - 0.32) / 0.36;
    return [lerp(246, 214, t), lerp(232, 156, t), lerp(202, 78, t)];
  }
  if (d < 1.04) {
    const t = (d - 0.68) / 0.36;
    return [lerp(214, 134, t), lerp(156, 70, t), lerp(78, 28, t)];
  }
  const t = Math.min(1, (d - 1.04) / 0.34);
  return [lerp(134, 28, t), lerp(70, 20, t), lerp(28, 17, t)];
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
  const W = 240;
  const H = 180;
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
        const nx = (x - cx) / 98.0;
        const ny = (y - cy) / 82.0;
        const nySide = (y - (cy + 16.5)) / 82.0;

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

/**
 * Pre-bake 3 thick 1.5-inch Prime Ribeye 3D side-edge cross-section slabs (180x44)
 * Expands cleanly into view during 180-deg rotation so the steak NEVER looks paper-thin!
 */
function makeRibeyeEdgeTextures() {
  const W = 180;
  const H = 44;
  const makeEdge = (stage) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const nx = (x - W * 0.5) / (W * 0.44);
        const ny = (y - H * 0.5) / (H * 0.40);
        const warp = (fbm2(nx * 4.2 + 2.1, ny * 3.0 + 5.7, 3) - 0.5) * 0.16;
        // Chunky rounded rectangular meat slab with organic irregular thickness
        const qx = Math.max(0, Math.abs(nx) - 0.72);
        const qy = Math.max(0, Math.abs(ny) - 0.54);
        const d = Math.hypot(qx, qy) - 0.34 + warp;
        if (d > 0.04) continue;
        const cov = Math.max(0, Math.min(1, (0.04 - d) / 0.08));

        const fiber = fbm2(nx * 16.0, ny * 10.0 + 3.2, 3);
        const coarse = fbm2(nx * 6.5 + 1.4, ny * 5.0 + 8.1, 3);
        // Thick creamy-golden rendered outer fat-cap strip wrapping left & top edge of the cut!
        const fatRibbon = Math.exp(-Math.pow((ny + 0.12 - Math.sin(nx * 2.4) * 0.18) * 3.4, 2))
          * (0.45 + 0.55 * coarse) * (nx < 0.45 ? 0.85 : 0.35);
        const shade = 0.58 + 0.42 * (1.0 - Math.abs(ny) * 0.65) + (fiber - 0.5) * 0.25;

        let r, g, b;
        if (stage === 0) {
          r = lerp(128, 232, fatRibbon) * shade;
          g = lerp(28, 212, fatRibbon) * shade;
          b = lerp(28, 192, fatRibbon) * shade;
        } else if (stage === 1) {
          const crust = 0.4 + 0.6 * coarse;
          r = lerp(lerp(96, 44, crust), lerp(188, 128, crust), fatRibbon * 0.78) * shade;
          g = lerp(lerp(44, 18, crust), lerp(118, 68, crust), fatRibbon * 0.78) * shade;
          b = lerp(lerp(22, 10, crust), lerp(48, 24, crust), fatRibbon * 0.78) * shade;
        } else {
          r = lerp(34, 15, coarse) * shade;
          g = lerp(16, 9, coarse) * shade;
          b = lerp(11, 8, coarse) * shade;
        }
        const idx = (y * W + x) * 4;
        data[idx]     = Math.max(0, Math.min(255, r | 0));
        data[idx + 1] = Math.max(0, Math.min(255, g | 0));
        data[idx + 2] = Math.max(0, Math.min(255, b | 0));
        data[idx + 3] = Math.max(0, Math.min(255, (cov * 255) | 0));
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  };
  return [makeEdge(0), makeEdge(1), makeEdge(2)];
}

/**
 * Pre-bake photographic pixel-level split Oak Firewood textures (120x56: 0=seasoned, 1=charred)
 * Eliminates cartoon vector outlines on flying/settling oak logs & matches native WebGL2 woodpile!
 */
function makeOakLogTextures() {
  const W = 120;
  const H = 56;
  const makeLog = (charred) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Normalized coords: x in [-1..1] along length, y in [-1..1] across thickness
        const nx = (x - W * 0.5) / (W * 0.44);
        const ny = (y - H * 0.5) / (H * 0.36);

        // Cut end-grain ellipse on right end (nx ≈ +0.78)
        const ex = (nx - 0.78) / 0.21;
        const ey = (ny - 0.02) / 0.94;
        const endDist = Math.hypot(ex, ey);
        const isEnd = endDist < 1.04;

        // Organic bark silhouette along log body (left end slightly rough-split)
        const barkJit = (fbm2(nx * 5.2 + 1.3, ny * 6.0 + 2.7, 3) - 0.5) * 0.14;
        const endRough = (fbm2(ny * 8.0 + 4.1, 2.2, 2) - 0.5) * 0.08;
        const bodyY = Math.abs(ny) - (0.92 + barkJit);
        const bodyX = Math.max(-nx - (0.98 + endRough), nx - 0.80);
        const bodyDist = Math.max(bodyX, bodyY);

        const bodyCov = Math.max(0, Math.min(1, (0.06 - bodyDist) / 0.12));
        const endCov = Math.max(0, Math.min(1, (1.03 - endDist) / 0.09));
        const cov = Math.max(bodyCov, endCov);
        if (cov <= 0.005) continue;

        let r, g, b;
        if (endCov > 0.35 && nx > 0.58) {
          // Weathered cut oak end-grain with growth rings & radial seasoning crack
          const ang = Math.atan2(ey, ex);
          const ring = Math.sin(endDist * 16.0 + fbm2(ex * 5.0, ey * 5.0, 2) * 3.0) * 0.5 + 0.5;
          const grain = fbm2(ex * 7.0 + 2.1, ey * 7.0 + 5.3, 3);
          const crack = Math.max(0, Math.min(1, (Math.sin(ang * 3.0 + 1.2) - 0.90) / 0.09)) * (endDist > 0.15 ? 1 : 0);
          const barkRim = Math.max(0, Math.min(1, (endDist - 0.76) / 0.20));
          const shade = (0.58 + 0.42 * (1 - ey * 0.35)) * (1 - 0.55 * crack);
          if (!charred) {
            r = lerp(lerp(132, 188, ring * 0.45 + grain * 0.55), 42, barkRim) * shade;
            g = lerp(lerp(88, 134, ring * 0.45 + grain * 0.55), 26, barkRim) * shade;
            b = lerp(lerp(52, 84, ring * 0.45 + grain * 0.55), 16, barkRim) * shade;
          } else {
            r = lerp(42, 18, barkRim) * shade;
            g = lerp(24, 11, barkRim) * shade;
            b = lerp(16, 9, barkRim) * shade;
          }
        } else {
          // Cylindrical furrowed dark oak bark on upper half + rough split heartwood face on lower half
          const cylShade = 0.42 + 0.62 * Math.max(0, Math.min(1, 1.0 - ny * ny * 0.72));
          const splitMask = Math.max(0, Math.min(1, (ny - 0.04 + barkJit * 0.8) / 0.22));
          const furrow = fbm2(nx * 9.0 + 3.1, ny * 26.0 + 1.4, 4);
          const ridge = fbm2(nx * 22.0 + 0.7, ny * 10.0 + 4.9, 3);
          const grain = fbm2(nx * 14.0, ny * 6.0, 3);
          if (!charred) {
            const barkR = lerp(34, 86, furrow * 0.65 + ridge * 0.35);
            const barkG = lerp(21, 53, furrow * 0.65 + ridge * 0.35);
            const barkB = lerp(14, 34, furrow * 0.65 + ridge * 0.35);
            const woodR = lerp(118, 166, grain);
            const woodG = lerp(78, 114, grain);
            const woodB = lerp(46, 68, grain);
            r = lerp(barkR, woodR, splitMask) * cylShade;
            g = lerp(barkG, woodG, splitMask) * cylShade;
            b = lerp(barkB, woodB, splitMask) * cylShade;
          } else {
            const cVal = furrow * 0.55 + ridge * 0.45;
            r = lerp(14, 38, cVal) * cylShade;
            g = lerp(10, 21, cVal) * cylShade;
            b = lerp(9, 15, cVal) * cylShade;
            // Glowing ember cracks nestled along bottom underside of charred log
            if (ny > 0.35 && furrow > 0.56) {
              const glow = Math.min(1, (ny - 0.35) * 1.9) * Math.min(1, (furrow - 0.56) * 3.5);
              r += glow * 215; g += glow * 88; b += glow * 16;
            }
          }
        }
        const idx = (y * W + x) * 4;
        data[idx]     = Math.max(0, Math.min(255, r | 0));
        data[idx + 1] = Math.max(0, Math.min(255, g | 0));
        data[idx + 2] = Math.max(0, Math.min(255, b | 0));
        data[idx + 3] = Math.max(0, Math.min(255, (cov * 255) | 0));
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  };
  return [makeLog(false), makeLog(true)];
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

    // Pre-baked soft radial glow sprites + photographic pixel-level Ribeye & thick 3D edge textures!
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
      oakLog:    makeOakLogTextures(),
      ribeye:    makeRibeyeTextures(),
      ribeyeEdge: makeRibeyeEdgeTextures()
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
    const fgOff = state.getParallaxOffset('fg');
    const fx = (firePos.x + fgOff.dx) * w;
    const fy = (firePos.y + fgOff.dy) * h;
    const pDx = fgOff.dx * w;
    const pDy = fgOff.dy * h;
    const sprites = this.sprites;
    const fireplaceW = state.getThemeWeight(0);
    const auroraW = state.getThemeWeight(1);
    const outdoorW = state.getOutdoorWeight();

    // 1. Night-Sky Shooting Stars (Aurora & Starry Night Beach)
    if (outdoorW > 0.05) {
      const mArr = particles.meteors;
      for (let i = 0; i < 3; i++) {
        const o = i * 7;
        if (mArr[o] <= 0) continue;
        const lifeNorm = mArr[o + 5] / mArr[o + 6];
        const alpha = Math.sin(lifeNorm * Math.PI) * outdoorW;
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
      const px = pArr[i] * w + pDx;
      const py = pArr[i + 1] * h + pDy;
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

    // 3. Warm Airborne Hearth Dust Motes (Theme 0 Fireplace only!)
    if (fireplaceW > 0.05) {
      const mArr = particles.motes;
      const roomVis = fireplaceW;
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

    // 3b. Bellows Pressurized Air-Stream Wisps, Coal Oxidation Flare & Paper Ignition Flash
    if (state.bellowsPressure > 0.02 || state.paperFlash > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (state.bellowsPressure > 0.02) {
        const bp = state.bellowsPressure;
        const flareR = (outdoorW > 0.5 ? 74 : 112) * uiScale * (0.85 + 0.30 * bp);
        ctx.globalAlpha = bp * 0.42;
        ctx.drawImage(sprites.flameHalo, fx - flareR * 1.1, fy - flareR * 0.72, flareR * 2.2, flareR * 1.35);
        // Incandescent white-gold oxygen hot-spot right on the coal bed
        const coreR = flareR * 0.48;
        ctx.globalAlpha = bp * 0.36;
        ctx.drawImage(sprites.moteWarm, fx - coreR * 1.15, fy - coreR * 0.55, coreR * 2.3, coreR * 1.1);
      }
      if (state.paperFlash > 0.02) {
        const pf = state.paperFlash;
        const pR = (outdoorW > 0.5 ? 110 : 165) * uiScale * (0.9 + 0.35 * pf);
        ctx.globalAlpha = pf * 0.36;
        ctx.drawImage(sprites.flameHalo, fx - pR, fy - pR * 1.12, pR * 2.0, pR * 1.9);
      }
      ctx.restore();
    }

    if (particles.wisps) {
      const wArr = particles.wisps;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < wArr.length; i += 7) {
        const life = wArr[i + 4];
        if (life <= 0) continue;
        const frac = life / wArr[i + 5];
        const fade = Math.sin(frac * Math.PI);
        const wx = wArr[i] * w;
        const wy = wArr[i + 1] * h;
        const vx = wArr[i + 2];
        const vy = wArr[i + 3];
        const vLen = Math.hypot(vx, vy) || 1;
        const tail = wArr[i + 6] * w;
        const tx = wx - (vx / vLen) * tail;
        const ty = wy - (vy / vLen) * tail * (h / Math.max(w, 1));
        const g = ctx.createLinearGradient(tx, ty, wx, wy);
        g.addColorStop(0, 'rgba(255, 200, 140, 0)');
        g.addColorStop(0.55, `rgba(255, 204, 148, ${(fade * 0.11).toFixed(3)})`);
        g.addColorStop(1, `rgba(255, 224, 185, ${(fade * 0.18).toFixed(3)})`);
        ctx.strokeStyle = g;
        ctx.lineWidth = (2.6 + fade * 2.2) * uiScale;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.quadraticCurveTo((tx + wx) * 0.5, (ty + wy) * 0.5 - 6 * uiScale, wx, wy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Glowing Sparks / Embers (additive blend, hoisted lineCap)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const sArr = particles.sparks;
    for (let i = 0; i < sArr.length; i += 8) {
      const life = sArr[i + 4];
      if (life <= 0) continue;
      const sx = sArr[i] * w + pDx;
      const sy = sArr[i + 1] * h + pDy;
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

    // 5. Fluttering Irregular Charred Paper Ash Flakes with Flickering Glowing Ember Rims
    // Indoors (Fireplace), smoothly tuck ash into the upper chimney flue; outdoors (Aurora & Beach), soar high into stars!
    const aArr = particles.ash;
    const aMeta = particles.ashMeta;
    const indoors = fireplaceW;
    for (let i = 0, m = 0; i < aArr.length; i += 8, m += 2) {
      const life = aArr[i + 4];
      if (life <= 0) continue;
      const frac = life / aArr[i + 5];
      const axNorm = aArr[i];
      const ayNorm = aArr[i + 1];
      let flueFade = 1.0;
      if (indoors > 0.05) {
        // Pulled-back hearth arch sits around y=0.51..0.56 in top-down screen space
        const archFade = Math.max(0, Math.min(1, (ayNorm - 0.505) / 0.085));
        flueFade = lerp(1.0, archFade, indoors);
        if (flueFade < 0.02) continue;
      }
      const ax = axNorm * w + pDx;
      const ay = ayNorm * h + pDy;
      const sc = (aMeta ? aMeta[m] : 1.0) * uiScale;
      const shape = aMeta ? (aMeta[m + 1] | 0) : 0;
      const emberPulse = 0.55 + 0.45 * Math.sin(state.time * 16.0 + i * 1.9);
      const hotRim = Math.pow(frac, 0.72) * emberPulse;

      ctx.save();
      ctx.globalAlpha = flueFade;
      ctx.translate(ax, ay);
      ctx.rotate(aArr[i + 6]);
      const flutterScale = 0.28 + 0.72 * Math.abs(Math.cos(aArr[i + 6] * 1.85 + i));
      ctx.scale(sc, sc * flutterScale);

      ctx.beginPath();
      if (shape === 0) {
        // Delicate curled burnt parchment flake (~55% finer scale!)
        ctx.moveTo(-4.6, -1.8);
        ctx.quadraticCurveTo(-0.5, -3.8, 4.2, -2.0);
        ctx.quadraticCurveTo(5.0, 0.9, 2.6, 2.8);
        ctx.quadraticCurveTo(-1.2, 2.2, -4.4, 1.4);
      } else if (shape === 1) {
        // Slender gossamer charred ash ribbon
        ctx.moveTo(-5.2, -0.9);
        ctx.quadraticCurveTo(-1.0, -3.1, 4.8, -1.2);
        ctx.quadraticCurveTo(2.4, 2.0, -3.2, 2.3);
      } else {
        // Fine irregular ash speck
        ctx.moveTo(-3.8, -2.2);
        ctx.lineTo(1.2, -3.1);
        ctx.lineTo(4.0, -0.3);
        ctx.lineTo(2.3, 2.8);
        ctx.lineTo(-2.6, 2.5);
        ctx.lineTo(-4.2, 0.3);
      }
      ctx.closePath();

      ctx.fillStyle = `rgba(22, 17, 15, ${(Math.min(1, frac * 1.35) * 0.84).toFixed(3)})`;
      ctx.fill();
      if (hotRim > 0.12) {
        ctx.strokeStyle = rgbStr(255, Math.round(lerp(95, 205, hotRim)), 28, Math.min(0.90, hotRim * 1.05));
        ctx.lineWidth = 0.95;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 6. Photographic 3-Depth Arctic Snow (Theme 1 Aurora ONLY — strictly zero snow on Beach!)
    if (auroraW > 0.05) {
      const sn = particles.snow;
      const invW = 1.0 / (w * 0.28);
      const invH = 1.0 / (h * 0.36);
      const flickCap = Math.min(1, light.flicker);
      const tMix = auroraW;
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

    // 8. Thrown Parabolic Items (100% parallax-locked to static WebGL hearth/campfire once landed!)
    for (let i = 0; i < particles.thrown.length; i++) {
      const it = particles.thrown[i];
      if (!it.active) continue;
      // Smoothly lock from screen-space hand release (0) into WebGL world-space hearth plane (1) on landing
      const parLock = it.phase === 'settle' ? 1.0 : (it.progress * it.progress);
      const x = it.x * w + pDx * parLock;
      const y = it.y * h + pDy * parLock;
      const gy = it.groundY * h + pDy * parLock;
      const alt = Math.max(0, it.groundY - it.y);
      const isOak = it.itemId === 'oak';
      const itemBoost = isOak ? 1.44 : (it.itemId === 'paper' ? 1.24 : 1.08);

      if (it.phase === 'flight') {
        const p = it.progress;
        const shAlpha = Math.max(0.05, 0.30 * (1.0 - alt * 2.4)) * (1.0 - p * 0.45);
        const shRx = (18 + alt * 40) * lerp(1.12, 0.84, p) * uiScale * (isOak ? 1.25 : 0.95);
        const shRy = shRx * 0.34;
        ctx.fillStyle = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(x, gy + 4, shRx, shRy, 0, 0, Math.PI * 2);
        ctx.fill();

        // Smooth depth perspective receding INTO the hearth as item approaches fire core!
        const sc = lerp(1.22, 0.90, p) * itemBoost * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, 1.0, light, p, 0);
        if (p > 0.84) {
          this._drawFlameEngulfVeil(ctx, x, y, (p - 0.84) / 0.16, sc, state.time + i * 2.1, light);
        }
      } else {
        const sp = Math.min(1.0, it.settleTime / Math.max(0.01, it.settleDuration));
        const alpha = sp > 0.58 ? Math.max(0, (1.0 - sp) / 0.42) * 0.92 : 0.92;
        const sc = lerp(0.90, 0.82, sp) * itemBoost * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, alpha, light, 1.0, sp);
        // Licking foreground fire tongues & warm ember haze wrapping OVER the item so it sits INSIDE the fire!
        const veilAmt = Math.sin(Math.min(1, sp * 1.15) * Math.PI) * 0.92 + (1 - sp) * 0.40;
        this._drawFlameEngulfVeil(ctx, x, y, Math.min(1, veilAmt), sc, state.time + i * 2.1, light);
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
      const previewScale = (dragPreview.itemId === 'oak' ? 2.10 : 1.42) * uiScale;
      this._drawItemSprite(ctx, dragPreview.itemId, sx, sy, tilt, previewScale, 0.98, light, 0.42, 0);
    }

    // 10. Roasting Skewer (Marshmallow or Ribeye Steak with live fire optical rim-light)
    if (state.roast.tool !== 'none') {
      this._drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale);
    }
  }

  // Translucent foreground flame tongues & warm ember haze wrapping OVER settling items so they look genuinely INSIDE the fire!
  _drawFlameEngulfVeil(ctx, x, y, strength, scale, t, light) {
    if (strength <= 0.03) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Soft warm glow veil blending item edges into live WebGL firelight
    const haloR = 34 * scale;
    ctx.globalAlpha = Math.min(0.55, strength * 0.42);
    ctx.drawImage(this.sprites.flameHalo, x - haloR, y - haloR * 1.15, haloR * 2.0, haloR * 1.9);

    // 3 organic foreground flame tongues licking upward across the front face of the log/paper/pinecone
    for (let k = 0; k < 3; k++) {
      const offX = (k - 1) * 11 * scale + Math.sin(t * 7.5 + k * 2.4) * 4.5 * scale;
      const sway = Math.sin(t * 11.0 + k * 1.9) * 6.5 * scale;
      const fh = (20 + (k === 1 ? 11 : 4) + Math.sin(t * 14.0 + k * 3.1) * 5) * scale * (0.6 + 0.4 * strength);
      const fw = (7.5 + (k === 1 ? 2.5 : 0)) * scale;
      const baseY = y + 10 * scale;
      const fg = ctx.createLinearGradient(x + offX, baseY, x + offX + sway, baseY - fh);
      fg.addColorStop(0, rgbStr(light.r, Math.min(255, light.g * 1.15), light.b, strength * 0.56));
      fg.addColorStop(0.55, rgbStr(255, Math.round(lerp(135, light.g, 0.5)), 24, strength * 0.34));
      fg.addColorStop(1, 'rgba(255, 80, 10, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(x + offX - fw, baseY);
      ctx.quadraticCurveTo(x + offX - fw * 0.45, baseY - fh * 0.55, x + offX + sway, baseY - fh);
      ctx.quadraticCurveTo(x + offX + fw * 0.45, baseY - fh * 0.52, x + offX + fw, baseY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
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
      // Pre-baked pixel-level photographic split oak firewood (zero flat vector outline!)
      const oakPair = this.sprites.oakLog;
      const lw = 60, lh = 28;
      if (charAmt < 0.98) {
        ctx.drawImage(oakPair[0], -lw * 0.5, -lh * 0.5, lw, lh);
      }
      if (charAmt > 0.02) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha * charAmt));
        ctx.drawImage(oakPair[1], -lw * 0.5, -lh * 0.5, lw, lh);
        ctx.restore();
      }
      // Subtle live firelight underside rim glow matching hearth chromaticity
      if (rim > 0.25 || charAmt > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = rgbStr(light.r, Math.min(255, light.g * 1.08), light.b, Math.min(0.65, rim * 0.26 + charAmt * 0.45));
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-22, 9.2);
        ctx.quadraticCurveTo(0, 11.2, 20, 9.0);
        ctx.stroke();
        ctx.restore();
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
      // Vintage deckle-edged letter with crimson wax seal + progressive curling ember burn-front!
      const curl = charAmt * charAmt;
      const shrink = 1.0 - charAmt * 0.22;
      ctx.scale(shrink, shrink * (1.0 - curl * 0.28));

      // Bright brief golden flash halo as dry parchment catches flame
      if (charAmt > 0.04 && charAmt < 0.78) {
        const flashA = Math.sin(((charAmt - 0.04) / 0.74) * Math.PI) * 0.58;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = flashA;
        ctx.drawImage(this.sprites.flameHalo, -34, -30, 68, 60);
        ctx.restore();
      }

      const traceLetter = () => {
        ctx.beginPath();
        ctx.moveTo(-17, -10 + curl * 4);
        ctx.quadraticCurveTo(-2, -15 - curl * 3, 16 - curl * 4, -10.5);
        ctx.quadraticCurveTo(19 - curl * 5, 1, 14 - curl * 3, 11 - curl * 2);
        ctx.quadraticCurveTo(-1, 13.5 - curl * 2, -15, 9.5 + curl * 2);
        ctx.closePath();
      };

      // Advancing combustion front sweeps diagonally across the parchment from bottom-right to top-left!
      const burnPos = lerp(24, -22, Math.min(1, charAmt * 1.15));
      const pG = ctx.createLinearGradient(-18, -12, 18, 12);
      const tBurn = Math.max(0.02, Math.min(0.98, (burnPos + 20) / 40));
      if (charAmt <= 0.02) {
        pG.addColorStop(0, '#f0e2c6');
        pG.addColorStop(0.66, '#d9c097');
        pG.addColorStop(1, rgbStr(lerp(188, light.r, rim * 0.65), lerp(144, light.g, rim * 0.65), lerp(94, light.b, rim * 0.65)));
      } else {
        // Unburnt warm cream parchment -> scorched amber -> blazing white-orange combustion front -> blackened ash!
        pG.addColorStop(0, '#ead8b8');
        pG.addColorStop(Math.max(0.01, tBurn - 0.16), '#cfa56a');
        pG.addColorStop(Math.max(0.02, tBurn - 0.05), '#ff9c32');
        pG.addColorStop(tBurn, '#fff2b0');
        pG.addColorStop(Math.min(0.99, tBurn + 0.06), '#d94414');
        pG.addColorStop(Math.min(1.0, tBurn + 0.14), '#1e1512');
        pG.addColorStop(1, '#120d0c');
      }
      traceLetter();
      ctx.fillStyle = pG;
      ctx.fill();

      // Clip interior calligraphy & crimson wax seal cleanly inside the parchment silhouette
      ctx.save();
      traceLetter();
      ctx.clip();
      const inkFade = Math.max(0, 1.0 - charAmt * 1.15);
      if (inkFade > 0.05) {
        ctx.strokeStyle = `rgba(88, 62, 38, ${(0.56 * inkFade).toFixed(3)})`;
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.moveTo(-11, -5.5); ctx.quadraticCurveTo(-2, -6.8, 9, -5.5);
        ctx.moveTo(-11, -1.5); ctx.quadraticCurveTo(-1, -2.0, 10, -1.0);
        ctx.moveTo(-11,  2.5); ctx.quadraticCurveTo(-3,  2.0,  7,  2.5);
        ctx.moveTo(-11,  6.2); ctx.lineTo(2, 6.0);
        ctx.stroke();

        // Vintage crimson wax seal in bottom-right corner
        ctx.fillStyle = `rgba(148, 28, 24, ${(0.88 * inkFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(8.5, 5.5, 3.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Blazing jagged ember rim along the active advancing burn front!
      if (charAmt > 0.03) {
        ctx.strokeStyle = rgbStr(255, 165, 42, Math.min(1.0, (1.0 - charAmt * 0.45) * 1.2));
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(burnPos + 7, -14);
        ctx.quadraticCurveTo(burnPos - 2, -3, burnPos + 4, 4);
        ctx.quadraticCurveTo(burnPos - 3, 10, burnPos - 6, 15);
        ctx.stroke();
      }
      ctx.restore();

      // Glowing charred outer parchment edge
      if (charAmt > 0.04) {
        traceLetter();
        ctx.strokeStyle = rgbStr(255, 108, 24, Math.min(0.95, charAmt * 1.35 * (1.0 - charAmt * 0.4)));
        ctx.lineWidth = 1.6;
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

      // Subtle warm firelight bounce on underside (never makes raw white marshmallow glow neon orange!)
      const subG = ctx.createRadialGradient(0, mh * 0.48, 1, 0, mh * 0.48, mh * 0.62);
      const subAlpha = rimAmt * (0.095 * (1 - Math.min(0.85, botDone * 0.70)));
      subG.addColorStop(0, rgbStr(light.r, light.g, light.b, subAlpha));
      subG.addColorStop(1, rgbStr(light.r, light.g, light.b, 0));
      ctx.fillStyle = subG;
      ctx.fillRect(-mw * 0.6, -mh * 0.6, mw * 1.2, mh * 1.4);

      // True 3D cylindrical roll: 4 soft organic toasted-caramel bands physically wrap over the marshmallow!
      const bandSeeds = [
        [-mw * 0.16, 10.5, 5.2,  0.10],
        [ mw * 0.14,  9.5, 4.8, -0.14],
        [-mw * 0.02, 11.2, 5.4,  0.06],
        [ mw * 0.18,  8.6, 4.4, -0.10]
      ];
      for (let q = 0; q < 4; q++) {
        const qDone = r.sides[q];
        if (qDone < 0.28) continue;
        const bAng = r.angle - q * (Math.PI * 0.5);
        const visCos = Math.cos(bAng);
        if (visCos < -0.15) continue;
        const by = mh * 0.42 * Math.sin(bAng);
        const fore = Math.max(0.24, Math.abs(visCos));
        const toastAmt = Math.min(1, (qDone - 0.28) / 0.50);
        const charF = Math.max(0, Math.min(1, (qDone - 1.04) / 0.32));
        const [bx, rx, ry, rot] = bandSeeds[q];
        // Soft feathered radial caramel crust (looks authentically fire-toasted, zero hard oval sticker spots!)
        const bg = ctx.createRadialGradient(bx, by, 1.0, bx, by, rx);
        if (charF > 0.45) {
          bg.addColorStop(0, `rgba(24, 13, 8, ${(0.78 * toastAmt * fore).toFixed(3)})`);
          bg.addColorStop(0.65, `rgba(74, 34, 14, ${(0.45 * toastAmt * fore).toFixed(3)})`);
          bg.addColorStop(1, 'rgba(74, 34, 14, 0)');
        } else {
          bg.addColorStop(0, `rgba(156, 78, 22, ${(0.52 * toastAmt * fore).toFixed(3)})`);
          bg.addColorStop(0.55, `rgba(208, 126, 42, ${(0.34 * toastAmt * fore).toFixed(3)})`);
          bg.addColorStop(1, 'rgba(208, 126, 42, 0)');
        }
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.ellipse(bx, by, rx, ry * fore, rot, 0, Math.PI * 2);
        ctx.fill();
        // Subtle molten gooey crack on golden toasted side
        if (qDone > 0.58 && qDone < 1.15 && fore > 0.45) {
          ctx.strokeStyle = `rgba(255, 246, 224, ${(0.46 * fore).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(bx - rx * 0.38, by);
          ctx.quadraticCurveTo(bx, by + 1.4 * fore, bx + rx * 0.38, by - 0.5);
          ctx.stroke();
        }
      }

      // Live orange fire reflection painted onto marshmallow crust ONLY when actively burning!
      if (r.fireLevel > 0.08) {
        const flGlow = r.fireLevel * (0.65 + 0.35 * Math.sin(state.time * 24.0));
        ctx.fillStyle = `rgba(255, 118, 22, ${(0.32 * flGlow).toFixed(3)})`;
        ctx.fillRect(-mw * 0.6, -mh * 0.6, mw * 1.2, mh * 1.3);
      }

      // Glowing ember cracks ONLY after crust is truly blackened (>1.22) or actively on fire!
      if (r.fireLevel > 0.25 || maxDone > 1.22) {
        const emberPulse = 0.62 + 0.38 * Math.sin(state.time * 16.0);
        const emberA = Math.max(r.fireLevel * 0.85, Math.min(0.75, (maxDone - 1.22) * 3.8)) * emberPulse;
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

      // Restrained firelight rim along bottom curve (only intensifies right before real ignition!)
      const ignPulse = r.nearIgnition > 0.62 && !r.onFire
        ? (((r.nearIgnition - 0.62) / 0.38) * (0.65 + 0.35 * Math.sin(state.time * 22.0)))
        : 0;
      ctx.strokeStyle = rgbStr(
        lerp(light.r, 255, ignPulse),
        lerp(light.g, 110, ignPulse),
        lerp(light.b, 20, ignPulse),
        Math.min(0.88, rimAmt * 0.34 + ignPulse * 0.52)
      );
      ctx.lineWidth = 1.45 + ignPulse * 1.3;
      ctx.beginPath();
      ctx.moveTo(-mw * 0.36, mh * 0.46 + meltSag * 0.8);
      ctx.quadraticCurveTo(0, mh * 0.56 + meltSag * 1.15, mw * 0.34, mh * 0.46 + meltSag * 0.8);
      ctx.stroke();

      // Perfect golden caramel specular sheen + delicate appetizing warm sparkle glints!
      const summary = state.getRoastSummary();
      if (summary.stage === 'perfect' && !r.onFire) {
        const glint = 0.58 + 0.42 * Math.sin(state.time * 5.2);
        ctx.fillStyle = `rgba(255, 246, 204, ${(glint * 0.88).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(-6, -5, 5.6, 1.9, -0.18, 0, Math.PI * 2);
        ctx.fill();
        // Delicate culinary sparkle star cue on peak golden marshmallow
        const spA = (0.45 + 0.55 * Math.sin(state.time * 6.4)) * 0.85;
        ctx.save();
        ctx.translate(-mw * 0.22, -mh * 0.34);
        ctx.strokeStyle = `rgba(255, 244, 192, ${spA.toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-4.2, 0); ctx.lineTo(4.2, 0);
        ctx.moveTo(0, -4.2); ctx.lineTo(0, 4.2);
        ctx.stroke();
        ctx.restore();
      }
      // Subtle diegetic sweet-spot thermal shimmer directly under food when roasting cleanly!
      if (!r.eating && r.heatRate > 0.30 && !r.onFire) {
        const heatVis = Math.min(1, (r.heatRate - 0.30) * 1.6);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = heatVis * 0.24 * (0.75 + 0.25 * Math.sin(state.time * 9.5));
        ctx.drawImage(this.sprites.flameHalo, -mw * 0.72, mh * 0.14, mw * 1.44, mh * 0.95);
        ctx.restore();
      }

      // Close Bite 1 clip and expose fluffy creamy interior + delicate stretchy melted marshmallow threads!
      if (r.eating && r.eatBites === 1) {
        ctx.restore();
        ctx.strokeStyle = 'rgba(255, 252, 242, 0.96)';
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mw * 0.02, -mh * 0.42);
        ctx.quadraticCurveTo(-mw * 0.11, -mh * 0.18, mw * 0.00, 0);
        ctx.quadraticCurveTo(-mw * 0.11,  mh * 0.22, mw * 0.02, mh * 0.45);
        ctx.stroke();
        // Delicate gooey melted sugar strands pulling gently off the bite curve
        ctx.strokeStyle = 'rgba(255, 250, 236, 0.72)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-mw * 0.04, -mh * 0.20); ctx.quadraticCurveTo(mw * 0.10, -mh * 0.16, mw * 0.20, -mh * 0.08);
        ctx.moveTo(-mw * 0.02,  mh * 0.14); ctx.quadraticCurveTo(mw * 0.12,  mh * 0.20, mw * 0.22,  mh * 0.12);
        ctx.stroke();
      }
    } else if (r.tool === 'steak') {
      // TRUE 3D THICK-SLAB 180-DEG ROTATION!
      // As the face foreshortens (|cos| -> 0), the chunky 1.5-inch seared side edge EXPANDS (|sin| -> 1)!
      // NEVER flattens into a paper-thin sheet!
      const cosAng = Math.cos(r.angle);
      const sinAng = Math.sin(r.angle);
      const absCos = Math.abs(cosAng);
      const absSin = Math.abs(sinAng);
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
        ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.55);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-24, -9.2); ctx.lineTo(40, -7.2);
        ctx.moveTo(-24,  7.8); ctx.lineTo(40,  5.8);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // Bite 1 physical scalloped bite-mark clipping (applies uniformly to both 3D slab edge & top face!)
      if (r.eating && r.eatBites === 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(-56, -48);
        ctx.lineTo(6, -48);
        ctx.quadraticCurveTo(-10, -14, 4, 2);
        ctx.quadraticCurveTo(-12, 18, 6, 48);
        ctx.lineTo(-56, 48);
        ctx.closePath();
        ctx.clip();
      }

      const [rawTex, searTex, burntTex] = this.sprites.ribeye;
      const [rawEdge, searEdge, burntEdge] = this.sprites.ribeyeEdge;
      const sw = 102;
      const sh = 76;

      // Helper to blend raw -> seared -> burnt textures cleanly
      const drawBlended = (texArr, done, x, y, width, height) => {
        if (done < 0.78) {
          const t = Math.max(0, Math.min(1, done / 0.78));
          ctx.globalAlpha = 1.0;
          ctx.drawImage(texArr[0], x, y, width, height);
          if (t > 0.01) {
            ctx.globalAlpha = t;
            ctx.drawImage(texArr[1], x, y, width, height);
          }
        } else {
          const t = Math.max(0, Math.min(1, (done - 0.78) / 0.45));
          ctx.globalAlpha = 1.0;
          ctx.drawImage(texArr[1], x, y, width, height);
          if (t > 0.01) {
            ctx.globalAlpha = t;
            ctx.drawImage(texArr[2], x, y, width, height);
          }
        }
        ctx.globalAlpha = 1.0;
      };

      // 2b) Chunky 1.5-inch 3D Seared Side-Wall Slab (expands smoothly up to 28px tall at 90-deg mid-flip!)
      const edgeW = 92;
      const edgeH = 9 + 21 * absSin;
      const edgeOffsetY = (sinAng >= 0 ? 1 : -1) * (absCos * 14.0);
      drawBlended(this.sprites.ribeyeEdge, avgDone, -edgeW * 0.50, -edgeH * 0.50 + edgeOffsetY * 0.45, edgeW, edgeH);

      // 2c) Top / Bottom Photographic Prime Ribeye Face (anchored smoothly onto the thick 3D slab!)
      if (absCos > 0.04) {
        ctx.save();
        const faceOffsetY = -(sinAng >= 0 ? 1 : -1) * (absSin * 7.5);
        ctx.translate(0, faceOffsetY);
        ctx.scale(1.0, absCos);
        drawBlended(this.sprites.ribeye, visibleDone, -sw * 0.50, -sh * 0.46, sw, sh);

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
            const shG = ctx.createRadialGradient(-8, -4, 1, -6, -3, 24);
            shG.addColorStop(0, `rgba(255, 228, 168, ${(shine * 0.42).toFixed(3)})`);
            shG.addColorStop(1, 'rgba(255, 180, 90, 0)');
            ctx.fillStyle = shG;
            ctx.beginPath();
            ctx.ellipse(-6, -3, 22, 11, -0.18, 0, Math.PI * 2);
            ctx.fill();
            // Delicate glistening sizzling beef tallow micro-bubbles dancing on hot seared crust!
            if (r.sizzle > 0.32 && visibleDone > 0.22) {
              for (let sb = 0; sb < 5; sb++) {
                const ph = (state.time * 3.8 + sb * 1.7) % 1.0;
                const bA = Math.sin(ph * Math.PI) * r.sizzle * 0.65;
                const bx = ((sb * 17.3) % 44) - 22;
                const by = ((sb * 11.7) % 24) - 10;
                ctx.fillStyle = `rgba(255, 232, 182, ${bA.toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(bx, by, 1.0 + ph * 1.4, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
          ctx.restore();
        }
        ctx.restore();
      }

      // Appetizing peak medium-rare golden culinary glint when steak reaches perfect doneness!
      const steakSum = state.getRoastSummary();
      if (!r.eating && steakSum.stage === 'perfect') {
        const spA = (0.48 + 0.52 * Math.sin(state.time * 5.8)) * 0.86;
        ctx.save();
        ctx.translate(-18, -14);
        ctx.strokeStyle = `rgba(255, 238, 178, ${spA.toFixed(3)})`;
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(-4.8, 0); ctx.lineTo(4.8, 0);
        ctx.moveTo(0, -4.8); ctx.lineTo(0, 4.8);
        ctx.stroke();
        ctx.restore();
      }

      if (r.eating && r.eatBites === 1) {
        ctx.restore();
        // Layered juicy medium-rare ribeye cross-section along the scalloped bite edge!
        const crustCol = avgDone > 0.30 ? 'rgba(54, 24, 12, 0.94)' : 'rgba(130, 34, 30, 0.92)';
        const coreCol = avgDone > 0.96 ? 'rgba(116, 78, 62, 0.94)' : (avgDone > 0.32 ? 'rgba(196, 82, 82, 0.96)' : 'rgba(166, 40, 40, 0.94)');
        ctx.lineCap = 'round';
        ctx.strokeStyle = crustCol;
        ctx.lineWidth = 7.2;
        ctx.beginPath();
        ctx.moveTo(4, -20); ctx.quadraticCurveTo(-9, -8, 2, 2); ctx.quadraticCurveTo(-10, 12, 4, 22);
        ctx.stroke();
        ctx.strokeStyle = coreCol;
        ctx.lineWidth = 4.2;
        ctx.stroke();
      }

      // 2d) Protruding forged steel fork tips poking cleanly out the far tapered end!
      ctx.strokeStyle = '#96949c';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (!r.eating || r.eatBites < 1) {
        ctx.moveTo(35, -6); ctx.lineTo(45, -6);
        ctx.moveTo(36,  6); ctx.lineTo(45,  6);
      } else {
        ctx.moveTo(4, -6); ctx.lineTo(45, -6);
        ctx.moveTo(4,  6); ctx.lineTo(45,  6);
      }
      ctx.stroke();
    }

    // 3. Organic Multi-Scale Turbulent Wind-Bent Volumetric Flame when Marshmallow Catches Fire!
    if (r.fireLevel > 0.01) {
      ctx.rotate(-stickAngle); // Flame always rises upward into gravity!
      const fl = r.fireLevel;
      const t = state.time;
      const windX = Math.max(-32, Math.min(32, -(r.vx || 0) * 34.0 + state.windGust * 15.0));
      const shakeStretch = Math.min(0.48, Math.abs(r.vx || 0) * 0.45);

      ctx.save();
      ctx.scale(0.65 + 0.35 * fl, 0.45 + 0.55 * fl);

      // Layer A: Soft dark soot plume rising behind turbulent tips (high contrast even over hearth fire!)
      ctx.globalAlpha = 0.44 * fl;
      ctx.drawImage(this.sprites.smokeSoot, -30 + windX * 0.85, -92, 60, 52);

      // Layer B: Soft additive incandescent fire halo
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (0.62 + 0.18 * Math.sin(t * 21.0)) * fl;
      ctx.drawImage(this.sprites.flameHalo, -44 + windX * 0.25, -62, 88, 82);

      // Turbulent waist-pinched sinuous flame plume helper (organic S-curve licking fire, NOT smooth teardrop!)
      const drawTurbulentPlume = (ox, baseW, height, freq, phase, colTop, colMid, colBot) => {
        const w1 = Math.sin(t * freq + phase) * 5.8 + windX * 0.45;
        const w2 = Math.cos(t * (freq * 1.43) + phase * 1.9) * 7.2 + windX * 0.92;
        const w3 = Math.sin(t * (freq * 1.85) + phase * 2.7) * 8.4 + windX * 1.38;
        const tipH = height * (0.86 + 0.22 * Math.sin(t * (freq * 0.88) + phase) + shakeStretch * 0.35);
        const fG = ctx.createLinearGradient(ox, 6, ox + w3 * 0.5, -tipH);
        fG.addColorStop(0, colBot);
        fG.addColorStop(0.38, colMid);
        fG.addColorStop(1, colTop);
        ctx.fillStyle = fG;
        ctx.beginPath();
        ctx.moveTo(ox - baseW, 6);
        ctx.bezierCurveTo(
          ox - baseW * 1.25 + w1 * 0.35, -tipH * 0.26,
          ox - baseW * 0.25 + w2 * 0.85, -tipH * 0.56,
          ox + w3, -tipH
        );
        ctx.bezierCurveTo(
          ox + baseW * 0.65 + w2 * 0.72, -tipH * 0.52,
          ox + baseW * 1.22 + w1 * 0.30, -tipH * 0.22,
          ox + baseW, 6
        );
        ctx.closePath();
        ctx.fill();
      };

      // Layer C: 4 asymmetric crimson-amber outer licking plumes
      ctx.globalAlpha = 0.88 * fl;
      drawTurbulentPlume(-11, 10.5, 52, 17.5, 0.5, 'rgba(255, 50,  6, 0)', 'rgba(255,  96, 14, 0.86)', 'rgba(255, 162, 38, 0.72)');
      drawTurbulentPlume( 11,  9.8, 46, 20.1, 2.4, 'rgba(255, 48,  6, 0)', 'rgba(255,  90, 12, 0.84)', 'rgba(255, 152, 34, 0.70)');
      drawTurbulentPlume( -2, 13.5, 68, 14.6, 4.1, 'rgba(255, 68, 10, 0)', 'rgba(255, 122, 22, 0.94)', 'rgba(255, 194, 66, 0.84)');
      drawTurbulentPlume(  4, 11.2, 60, 16.2, 5.6, 'rgba(255, 62,  8, 0)', 'rgba(255, 114, 20, 0.90)', 'rgba(255, 182, 54, 0.78)');

      // Layer D: 2 agile incandescent pale-gold inner tongues
      ctx.globalAlpha = 0.94 * fl;
      drawTurbulentPlume(-3.0, 7.6, 42, 23.0, 1.3, 'rgba(255, 185, 45, 0)', 'rgba(255, 224, 112, 0.94)', 'rgba(255, 252, 210, 0.96)');
      drawTurbulentPlume( 3.4, 6.6, 36, 26.2, 3.8, 'rgba(255, 175, 40, 0)', 'rgba(255, 216, 100, 0.90)', 'rgba(255, 250, 198, 0.92)');

      // Layer E: Translucent sapphire-blue burning sugar-vapor flame root hugging the crust
      ctx.globalAlpha = 0.80 * fl;
      const blueG = ctx.createRadialGradient(0, 3, 1, 0, 3, 18);
      blueG.addColorStop(0, 'rgba(130, 204, 255, 0.90)');
      blueG.addColorStop(0.55, 'rgba(42, 118, 255, 0.50)');
      blueG.addColorStop(1, 'rgba(20, 60, 220, 0)');
      ctx.fillStyle = blueG;
      ctx.beginPath();
      ctx.ellipse(0, 3, 18, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }
}
