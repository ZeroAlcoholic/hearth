/**
 * Procedural GPU textures:
 * 1) 256x256 seamless 4-channel tileable SMOOTH noise (bicubic-interpolated periodic value noise)
 *    - R: 16x16 smooth tileable noise (fluid fire curls & clouds)
 *    - G: 16x16 independent smooth tileable noise (2nd curl axis)
 *    - B: 32x32 medium-detail smooth tileable noise (embers, wood, stone)
 *    - A: 64x64 fine-detail smooth tileable noise (micro bump, snow glints)
 * 2) 256x1 physically-inspired Blackbody radiation LUT (coal red -> orange -> gold -> incandescent white)
 */

function makePeriodicSmoothField(outSize, gridSize, seedInit) {
  let seed = seedInit >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  const out = new Uint8Array(outSize * outSize);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10); // Quintic C2 smoothstep

  for (let y = 0; y < outSize; y++) {
    const gy = (y / outSize) * gridSize;
    const y0 = Math.floor(gy) % gridSize;
    const y1 = (y0 + 1) % gridSize;
    const fy = fade(gy - Math.floor(gy));

    for (let x = 0; x < outSize; x++) {
      const gx = (x / outSize) * gridSize;
      const x0 = Math.floor(gx) % gridSize;
      const x1 = (x0 + 1) % gridSize;
      const fx = fade(gx - Math.floor(gx));

      const v00 = grid[y0 * gridSize + x0];
      const v10 = grid[y0 * gridSize + x1];
      const v01 = grid[y1 * gridSize + x0];
      const v11 = grid[y1 * gridSize + x1];

      const vx0 = v00 + (v10 - v00) * fx;
      const vx1 = v01 + (v11 - v01) * fx;
      const val = vx0 + (vx1 - vx0) * fy;
      out[y * outSize + x] = Math.max(0, Math.min(255, Math.round(val * 255)));
    }
  }
  return out;
}

export function createSeamlessNoiseTexture(gl) {
  const size = 256;
  const chR = makePeriodicSmoothField(size, 16, 133791);
  const chG = makePeriodicSmoothField(size, 16, 847293);
  const chB = makePeriodicSmoothField(size, 32, 419283);
  const chA = makePeriodicSmoothField(size, 64, 991823);

  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    data[o] = chR[i];
    data[o + 1] = chG[i];
    data[o + 2] = chB[i];
    data[o + 3] = chA[i];
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}

export function createBlackbodyLUT(gl) {
  const width = 256;
  const data = new Uint8Array(width * 4);

  // Physically-tuned wood-fire Blackbody ramp:
  // Deep glowing crimson -> rich molten orange -> warm amber gold -> tight pale-gold core (prevents flat white blowout!)
  const stops = [
    { t: 0.00, r: 0.00, g: 0.00, b: 0.00 },
    { t: 0.16, r: 0.34, g: 0.018, b: 0.002 },
    { t: 0.36, r: 0.78, g: 0.10, b: 0.006 },
    { t: 0.58, r: 0.98, g: 0.30, b: 0.018 },
    { t: 0.78, r: 1.00, g: 0.58, b: 0.08 },
    { t: 0.92, r: 1.00, g: 0.84, b: 0.36 },
    { t: 1.00, r: 1.00, g: 0.95, b: 0.78 }
  ];

  for (let i = 0; i < width; i++) {
    const u = i / (width - 1);
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (u >= stops[k].t && u <= stops[k + 1].t) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const f = s1.t > s0.t ? (u - s0.t) / (s1.t - s0.t) : 0;
    const e = f * f * (3 - 2 * f);
    const o = i * 4;
    data[o] = Math.round((s0.r + (s1.r - s0.r) * e) * 255);
    data[o + 1] = Math.round((s0.g + (s1.g - s0.g) * e) * 255);
    data[o + 2] = Math.round((s0.b + (s1.b - s0.b) * e) * 255);
    data[o + 3] = 255;
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
