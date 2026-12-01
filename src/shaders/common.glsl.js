/**
 * Shared GLSL ES 3.00 utilities:
 * - Fullscreen vertex shader (3-vertex single triangle, zero seam)
 * - Hardware-accelerated noise, FBM, Ridged FBM, Curl Noise, Nimitz triNoise2d
 * - SDF primitives, IGN anti-banding dither, RGBM fallback encode/decode
 */

export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Single overshooting triangle covering [-1,1]^2
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const COMMON_GLSL = `
float invSmooth(float lo, float hi, float x) {
  return 1.0 - smoothstep(lo, hi, x);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Interleaved Gradient Noise for 8-bit anti-banding dithering
float ignDither(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

// Texture-accelerated noise (requires uniform sampler2D uNoiseTex)
float tNoise(vec2 p) {
  return texture(uNoiseTex, p * 0.0625).r;
}

vec2 tNoise2(vec2 p) {
  return texture(uNoiseTex, p * 0.0625).rg;
}

float tNoiseSmooth(vec2 p) {
  return texture(uNoiseTex, p * 0.0625).a;
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 m = mat2(1.62, 1.18, -1.18, 1.62);
  for (int i = 0; i < 3; i++) {
    v += a * tNoise(p);
    p = m * p + vec2(1.7, 9.2);
    a *= 0.48;
  }
  return v;
}

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 m = mat2(1.62, 1.18, -1.18, 1.62);
  for (int i = 0; i < 4; i++) {
    v += a * tNoise(p);
    p = m * p + vec2(3.1, 7.4);
    a *= 0.48;
  }
  return v;
}

float ridgedFbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 m = mat2(1.75, 1.05, -1.05, 1.75);
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(tNoise(p) * 2.0 - 1.0);
    v += a * n * n;
    p = m * p + vec2(2.3, 5.1);
    a *= 0.46;
  }
  return v;
}

// Divergence-free 2D Curl Noise for organic swirling flames & smoke
vec2 curlNoise2D(vec2 p) {
  float e = 0.08;
  float n1 = fbm3(p + vec2(0.0, e));
  float n2 = fbm3(p - vec2(0.0, e));
  float n3 = fbm3(p + vec2(e, 0.0));
  float n4 = fbm3(p - vec2(e, 0.0));
  return vec2(n1 - n2, -(n3 - n4)) / (2.0 * e);
}

// Fast 4-tap Divergence-Free Curl on pre-smoothed low-frequency R channel (3x fewer taps, silky continuous tongues)
vec2 fastCurl2D(vec2 p) {
  vec2 uv = p * 0.0625;
  float e = 0.0065;
  float nYp = texture(uNoiseTex, uv + vec2(0.0, e)).r;
  float nYm = texture(uNoiseTex, uv - vec2(0.0, e)).r;
  float nXp = texture(uNoiseTex, uv + vec2(e, 0.0)).r;
  float nXm = texture(uNoiseTex, uv - vec2(e, 0.0)).r;
  return vec2(nYp - nYm, -(nXp - nXm)) * 3.1;
}

// Nimitz triangular-wave folded noise for silky aurora curtains
float tri(float x) {
  return clamp(abs(fract(x) - 0.5), 0.01, 0.49);
}

vec2 tri2(vec2 p) {
  return vec2(tri(p.x) + tri(p.y), tri(p.y + tri(p.x)));
}

float triNoise2d(vec2 p, float spd, float t) {
  float z = 1.8;
  float z2 = 2.5;
  float rz = 0.0;
  p *= rot2(p.x * 0.06);
  vec2 bp = p;
  for (int i = 0; i < 4; i++) {
    vec2 dg = tri2(bp * 1.85) * 0.75;
    dg *= rot2(t * spd);
    p -= dg / z2;
    bp *= 1.3;
    z2 *= 0.45;
    z *= 0.42;
    p *= 1.21 + (rz - 1.0) * 0.02;
    rz += tri(p.x + tri(p.y)) * z;
    p *= -mat2(0.95534, 0.29552, -0.29552, 0.95534);
  }
  return clamp(1.0 / pow(max(rz * 29.0, 0.001), 1.3), 0.0, 0.55);
}

// Pseudo-HDR encode/decode when RGBA16F is unavailable
vec4 encodeHDR(vec3 col, float alpha, bool useFloat) {
  if (useFloat) {
    return vec4(col, alpha);
  }
  // Reversible Reinhard-like range compression for RGBA8
  vec3 enc = col / (1.0 + col * 0.25);
  return vec4(enc, alpha);
}

vec3 decodeHDR(vec3 col, bool useFloat) {
  if (useFloat) {
    return col;
  }
  return col / max(1.0 - col * 0.25, 0.04);
}

// Natural fire flicker helper shared across lighting & flames
float fireFlicker(float t, float effFire) {
  float f1 = sin(t * 6.8) * 0.5 + 0.5;
  float f2 = sin(t * 14.9 + 1.9) * 0.5 + 0.5;
  float f3 = tNoise(vec2(t * 4.4, 2.3));
  float flick = f1 * 0.22 + f2 * 0.23 + f3 * 0.55;
  return mix(0.84, 1.15, flick) * (0.52 + 0.70 * effFire);
}

// Shared Lofoten Reinefjord dramatic granite peak heights (guaranteed 1:1 match between backdrop & aurora sky mask!)
vec2 evalLofotenPeaks(float uvx, float mx) {
  float valleyDip = 1.0 - 0.52 * exp(-pow((uvx - 0.50) * 3.0, 2.0));
  float flankLift = 0.62 + 0.82 * smoothstep(0.10, 0.48, abs(uvx - 0.50));
  float farPeak = 0.285 + (0.195 * ridgedFbm(vec2(mx * 1.15 + 0.75, 0.55)) + 0.032 * sin(mx * 1.55 + 0.4)) * valleyDip * (0.85 + 0.35 * flankLift);
  float nearPeak = 0.264 + (0.178 * ridgedFbm(vec2(mx * 1.65 - 2.15, 1.92)) + 0.024 * cos(mx * 2.25)) * flankLift * (0.48 + 0.52 * smoothstep(0.06, 0.32, abs(uvx - 0.50)));
  return vec2(farPeak, nearPeak);
}
`;
