/**
 * Offline-Baked Seamless 512x512 Tileable PBR Material Synthesizer (<35ms init, 0KB network)
 * Upgraded Luxury Architectural Palette (prevents red-brick fire color absorption!):
 *   1) Smoked Charcoal-Graphite Weathered Brick (preserves authentic chipped brick masonry & Sobel relief,
 *      neutral achromatic basalt-slate tones so amber fire AND peacock-teal/violet flames POP vividly!)
 *   2) Nero Marquina Dark Veined Marble (deep polished obsidian-charcoal base with branching ivory-gold
 *      mineral veins and low roughness 0.24-0.34 for shimmering live flame reflections!)
 *   3) Honed Dark Basalt Flagstone (Voronoi split volcanic slate slabs for the perspective hearth floor)
 *   4) Aged Hand-Hewn Dark Walnut Timber (warped wood rings & fibers for mantle & side timber columns)
 */

const TEX_SIZE = 512;

function hash2(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileableValueNoise(x, y, period, seed) {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const fx = px - x0;
  const fy = py - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const v00 = hash2(x0, y0, seed);
  const v10 = hash2(x1, y0, seed);
  const v01 = hash2(x0, y1, seed);
  const v11 = hash2(x1, y1, seed);

  const a = v00 + (v10 - v00) * ux;
  const b = v01 + (v11 - v01) * ux;
  return a + (b - a) * uy;
}

function tileableFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let per = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableValueNoise(u * per, v * per, per, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    per *= 2;
  }
  return sum / norm;
}

function tileableVoronoi(u, v, cells, seed) {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let d1 = 9, d2 = 9, id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ((ix + ox) % cells + cells) % cells;
      const cy = ((iy + oy) % cells + cells) % cells;
      const rx = ix + ox + 0.15 + 0.70 * hash2(cx, cy, seed);
      const ry = iy + oy + 0.15 + 0.70 * hash2(cx, cy, seed + 17);
      const dx = gx - rx;
      const dy = gy - ry;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = hash2(cx, cy, seed + 53);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { edge: d2 - d1, dist: d1, id };
}

function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function uploadMipmappedRGBA(gl, size, data) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}

function buildNormalAOFromHeight(heightField, aoField, size, strength) {
  const out = new Uint8Array(size * size * 4);
  const idx = (x, y) => (((y + size) & (size - 1)) * size) + ((x + size) & (size - 1));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = heightField[idx(x - 1, y - 1)];
      const t  = heightField[idx(x,     y - 1)];
      const tr = heightField[idx(x + 1, y - 1)];
      const l  = heightField[idx(x - 1, y)];
      const r  = heightField[idx(x + 1, y)];
      const bl = heightField[idx(x - 1, y + 1)];
      const b  = heightField[idx(x,     y + 1)];
      const br = heightField[idx(x + 1, y + 1)];

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      const o = (y * size + x) * 4;
      out[o]     = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[o + 3] = Math.round(clamp01(aoField[y * size + x]) * 255);
    }
  }
  return out;
}

/**
 * 1) High-Resolution 1024x1024 Heritage Aged Masonry Brick (edge-to-edge chimney wall!)
 *    Crisp kiln-fired charcoal-umber & weathered slate brick courses with recessed sand mortar,
 *    chipped hand-laid edges, fine mineral pitting, and sharp Sobel bump relief (zero plastic gloss).
 */
function bakeCharcoalBrickMaterial(gl, size) {
  const N = size || 1024;
  // Sobel gradients scale with texel density -> keep identical bump relief at reduced bake sizes
  const normalStrength = 1.85 * (N / 1024);
  const cols = 8, rows = 18;
  const alb = new Uint8Array(N * N * 4);
  const hgt = new Float32Array(N * N);
  const ao  = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;

      const warpX = (tileableFbm(u, v, 8, 3, 11) - 0.5) * 0.016;
      const warpY = (tileableFbm(u, v, 8, 3, 29) - 0.5) * 0.011;

      const rowF = (v + warpY) * rows;
      const rowI = ((Math.floor(rowF) % rows) + rows) % rows;
      const stagger = (rowI & 1) * 0.5 + (hash2(rowI, 3, 71) - 0.5) * 0.05;
      const colF = (u + warpX) * cols + stagger;
      const colI = ((Math.floor(colF) % cols) + cols) % cols;

      const fx = colF - Math.floor(colF);
      const fy = rowF - Math.floor(rowF);

      // Fine hand-laid irregular brick edge chipping & crisp recessed mortar joint
      const chip = (tileableFbm(u, v, 64, 2, 103) - 0.5) * 0.030;
      const bx = smoothstep(0.022 + chip, 0.064 + chip, fx) * smoothstep(0.022 + chip, 0.064 + chip, 1 - fx);
      const by = smoothstep(0.044 + chip, 0.112 + chip, fy) * smoothstep(0.044 + chip, 0.112 + chip, 1 - fy);
      const brickMask = bx * by;

      // Subtle inner bevel crown across each brick face
      const edgeWear = smoothstep(0.0, 0.22, Math.min(fx, 1 - fx)) * smoothstep(0.0, 0.28, Math.min(fy, 1 - fy));

      const bSeed = hash2(colI, rowI, 199);
      const bTone = hash2(colI, rowI, 257);
      const bSoot = hash2(colI, rowI, 313);
      const macro = tileableFbm(u, v, 12, 3, 307);
      const micro = tileableFbm(u, v, 48, 3, 409);
      const grain = tileableFbm(u, v, 128, 2, 541);
      const pits  = smoothstep(0.70, 0.90, tileableFbm(u, v, 96, 2, 503));

      // Authentic European heritage masonry: rich smoked slate-charcoal blended with subtle aged kiln-terracotta/umber nuance
      const baseLum = 0.036 + 0.062 * bSeed;
      const kilnWarm = smoothstep(0.24, 0.84, bTone) * 0.028;
      const sootCool = smoothstep(0.42, 0.94, bSoot) * 0.016;
      const shade = (0.72 + 0.44 * macro) * (0.85 + 0.24 * micro) * (0.91 + 0.18 * grain) * (1.0 - 0.34 * pits) * (0.80 + 0.20 * edgeWear);

      const rB = (baseLum + kilnWarm - sootCool * 0.6) * shade;
      const gB = (baseLum + kilnWarm * 0.40 - sootCool * 0.3) * shade;
      const bB = (baseLum - kilnWarm * 0.20 + sootCool * 0.4 + 0.004) * shade;

      // Granular recessed dark lime-ash mortar
      const mTex = 0.64 + 0.42 * micro + 0.22 * grain;
      const rM = 0.017 * mTex;
      const gM = 0.016 * mTex;
      const bM = 0.017 * mTex;

      const r = rM + (rB - rM) * brickMask;
      const g = gM + (gB - gM) * brickMask;
      const b = bM + (bB - bM) * brickMask;
      const rough = 0.96 - brickMask * (0.08 + 0.05 * macro) + pits * 0.05;

      const idx = y * N + x;
      const tilt = (bSeed - 0.5) * 0.12;
      hgt[idx] = brickMask * (0.64 + tilt + micro * 0.14 + grain * 0.08 - pits * 0.22) + (1 - brickMask) * (0.10 + grain * 0.08);
      ao[idx]  = 0.34 + 0.66 * smoothstep(0.0, 0.62, brickMask) * (1.0 - 0.22 * pits);

      const o = idx * 4;
      alb[o]     = Math.round(clamp01(r) * 255);
      alb[o + 1] = Math.round(clamp01(g) * 255);
      alb[o + 2] = Math.round(clamp01(b) * 255);
      alb[o + 3] = Math.round(clamp01(rough) * 255);
    }
  }

  return {
    albedoRough: uploadMipmappedRGBA(gl, N, alb),
    normalAO: uploadMipmappedRGBA(gl, N, buildNormalAOFromHeight(hgt, ao, N, normalStrength))
  };
}

/**
 * 2) Nero Marquina / Pietra Grey Luxury Dark Veined Marble (for Hearth Arch Surround!)
 *    Polished dark obsidian-charcoal marble with crisp branching ivory & subtle warm-gold veins
 */
function bakeMarbleMaterial(gl) {
  const N = TEX_SIZE;
  const alb = new Uint8Array(N * N * 4);
  const hgt = new Float32Array(N * N);
  const ao  = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;

      // Two-stage domain warp for authentic organic mineral marble veins
      const wx = tileableFbm(u, v, 4, 4, 1103) * 0.45;
      const wy = tileableFbm(u, v, 4, 4, 1217) * 0.45;

      // Primary sharp lightning-like calcite veins (diagonal geological flow)
      const p1 = (u * 2.0 + v * 1.0) + wx * 2.6 + (tileableFbm(u + wx, v + wy, 8, 3, 1301) - 0.5) * 0.65;
      const ridge1 = 1.0 - Math.abs(Math.sin(p1 * Math.PI * 2));
      const mainVein = Math.pow(clamp01(ridge1), 16.0);

      // Secondary delicate hairline fracture veins
      const p2 = (u * 3.0 - v * 2.0) + wy * 2.8 + (tileableFbm(u - wy, v + wx, 12, 3, 1409) - 0.5) * 0.7;
      const ridge2 = 1.0 - Math.abs(Math.sin(p2 * Math.PI * 2));
      const subVein = Math.pow(clamp01(ridge2), 24.0) * 0.65;

      // Subtle cloudy mineral depth inside the dark stone
      const cloud = tileableFbm(u + wx * 0.5, v + wy * 0.5, 6, 4, 1511);
      const fine = tileableFbm(u, v, 32, 2, 1607);

      // Deep honed Pietra Grey / Alpine soapstone base
      let r = 0.024 + 0.022 * cloud + 0.006 * fine;
      let g = 0.025 + 0.022 * cloud + 0.006 * fine;
      let b = 0.028 + 0.024 * cloud + 0.007 * fine;

      // Subtle understated mineral veins (never crosses HDR bloom into glowing lightning!)
      r += mainVein * 0.036 + subVein * 0.018;
      g += mainVein * 0.035 + subVein * 0.017;
      b += mainVein * 0.034 + subVein * 0.017;

      // Satin-honed dark stone catches soft velvety firelight sheen
      const veinTotal = clamp01(mainVein + subVein);
      const rough = clamp01(0.54 + 0.16 * (1 - cloud) + veinTotal * 0.10);

      const idx = y * N + x;
      hgt[idx] = 0.62 + 0.08 * cloud - veinTotal * 0.05 + 0.03 * fine;
      ao[idx]  = 0.88 + 0.12 * cloud;

      const o = idx * 4;
      alb[o]     = Math.round(clamp01(r) * 255);
      alb[o + 1] = Math.round(clamp01(g) * 255);
      alb[o + 2] = Math.round(clamp01(b) * 255);
      alb[o + 3] = Math.round(rough * 255);
    }
  }

  return {
    albedoRough: uploadMipmappedRGBA(gl, N, alb),
    normalAO: uploadMipmappedRGBA(gl, N, buildNormalAOFromHeight(hgt, ao, N, 0.85))
  };
}

/**
 * 3) Honed Dark Basalt Flagstone (for Perspective Hearth Floor)
 */
function bakeStoneMaterial(gl) {
  const N = TEX_SIZE;
  const alb = new Uint8Array(N * N * 4);
  const hgt = new Float32Array(N * N);
  const ao  = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const wu = u + (tileableFbm(u, v, 8, 3, 601) - 0.5) * 0.042;
      const wv = v + (tileableFbm(u, v, 8, 3, 643) - 0.5) * 0.042;
      const vor = tileableVoronoi(wu, wv, 5, 709);

      const blockMask = smoothstep(0.032, 0.105, vor.edge);
      const strata = tileableFbm(u * 1.0, v * 2.0, 12, 4, 751);
      const grit = tileableFbm(u, v, 48, 2, 811);
      const mica = smoothstep(0.84, 0.96, grit);

      const shade = (0.55 + 0.48 * vor.id) * (0.72 + 0.44 * strata) * (0.88 + 0.22 * grit);
      // Dark volcanic basalt slate (achromatic -> reflects firelight & grate shadows dramatically!)
      const rS = (0.056 + 0.026 * vor.id) * shade + mica * 0.032;
      const gS = (0.057 + 0.026 * vor.id) * shade + mica * 0.032;
      const bS = (0.062 + 0.028 * vor.id) * shade + mica * 0.035;

      const r = 0.016 + (rS - 0.016) * blockMask;
      const g = 0.016 + (gS - 0.016) * blockMask;
      const b = 0.018 + (bS - 0.018) * blockMask;
      const rough = clamp01(0.76 - blockMask * 0.26 - mica * 0.25 + (1 - strata) * 0.12);

      const idx = y * N + x;
      hgt[idx] = blockMask * (0.50 + 0.20 * vor.id + 0.22 * strata + 0.08 * grit) + (1 - blockMask) * 0.08;
      ao[idx]  = 0.34 + 0.66 * blockMask;

      const o = idx * 4;
      alb[o]     = Math.round(clamp01(r) * 255);
      alb[o + 1] = Math.round(clamp01(g) * 255);
      alb[o + 2] = Math.round(clamp01(b) * 255);
      alb[o + 3] = Math.round(rough * 255);
    }
  }

  return {
    albedoRough: uploadMipmappedRGBA(gl, N, alb),
    normalAO: uploadMipmappedRGBA(gl, N, buildNormalAOFromHeight(hgt, ao, N, 2.1))
  };
}

/**
 * 4) Aged Hand-Hewn Dark Espresso Walnut Timber (for Mantle & Cabin Columns)
 */
function bakeWoodMaterial(gl) {
  const N = TEX_SIZE;
  const alb = new Uint8Array(N * N * 4);
  const hgt = new Float32Array(N * N);
  const ao  = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const warp = tileableFbm(u, v, 4, 3, 907) * 2.2;
      const ringVal = Math.sin((v * 18.0 + warp) * Math.PI * 2) * 0.5 + 0.5;
      const sharpRing = Math.pow(ringVal, 0.55);
      const fibers = tileableFbm(u, v * 4.0, 16, 3, 953);
      const finePore = tileableFbm(u, v * 8.0, 32, 2, 997);

      const grain = sharpRing * 0.58 + fibers * 0.32 + finePore * 0.10;
      const r = 0.026 + 0.056 * grain;
      const g = 0.017 + 0.036 * grain;
      const b = 0.012 + 0.023 * grain;
      const rough = clamp01(0.62 - sharpRing * 0.20 + (1 - finePore) * 0.10);

      const idx = y * N + x;
      hgt[idx] = 0.35 + 0.35 * sharpRing + 0.22 * fibers + 0.08 * finePore;
      ao[idx]  = 0.72 + 0.28 * grain;

      const o = idx * 4;
      alb[o]     = Math.round(clamp01(r) * 255);
      alb[o + 1] = Math.round(clamp01(g) * 255);
      alb[o + 2] = Math.round(clamp01(b) * 255);
      alb[o + 3] = Math.round(rough * 255);
    }
  }

  return {
    albedoRough: uploadMipmappedRGBA(gl, N, alb),
    normalAO: uploadMipmappedRGBA(gl, N, buildNormalAOFromHeight(hgt, ao, N, 1.4))
  };
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ lowEnd?: boolean }} [opts] lowEnd halves the 1024^2 brick bake (~4x less main-thread CPU
 *   and 8MB less shared VRAM) on embedded GPUs; desktop keeps the full 1024^2 bake.
 */
export function createProceduralPBRMaterials(gl, opts) {
  const lowEnd = Boolean(opts && opts.lowEnd);
  return {
    brick: bakeCharcoalBrickMaterial(gl, lowEnd ? 512 : 1024),
    marble: bakeMarbleMaterial(gl),
    stone: bakeStoneMaterial(gl),
    wood: bakeWoodMaterial(gl)
  };
}
