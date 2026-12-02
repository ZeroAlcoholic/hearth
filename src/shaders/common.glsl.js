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
float sq(float x) {
  return x * x;
}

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

// Shared Lofoten Reinefjord dramatic faceted alpine peak heights (1:1 match between backdrop & aurora sky mask!)
// ---- Crescent moon, shared by all three scenes -------------------------------------------------
// mp = offset from the moon centre, x already multiplied by the aspect ratio.
// The shape is defined at a reference radius; other radii scale the input, so every scene shows
// the same moon at its own size.
const float MOON_REF_R = 0.0205;

float moonDiscMask(vec2 mp, float moonR) {
  return invSmooth(MOON_REF_R - 0.0011, MOON_REF_R + 0.0011, length(mp) * (MOON_REF_R / moonR));
}

// Returns base with the forward-scatter halo and the thin sunlit crescent added. The dark side keeps
// the colour behind it (plus faint earthshine), so there is never a dark disc cut out of the sky.
vec3 applyCrescentMoon(vec3 base, vec2 mpIn, float moonR) {
  vec2 mp = mpIn * (MOON_REF_R / moonR);
  float dMoon = length(mp);
  float moonDisc = invSmooth(MOON_REF_R - 0.0011, MOON_REF_R + 0.0011, dMoon);
  vec2 sunlitDir = normalize(vec2(0.88, -0.47));
  float dArc = length(mp - sunlitDir * (MOON_REF_R * 0.85));
  float moonHalo = exp(-dArc * 28.0) * 0.036 + exp(-dArc * 74.0) * 0.068;
  vec3 col = base + vec3(0.68, 0.80, 0.96) * moonHalo;
  if (moonDisc > 0.001) {
    float shadowDist = length(mp + sunlitDir * (MOON_REF_R * 0.20));
    float shadowMask = invSmooth(MOON_REF_R - 0.0011, MOON_REF_R + 0.0011, shadowDist);
    float crescent = clamp(moonDisc * (1.0 - shadowMask), 0.0, 1.0);
    float limbTerm = smoothstep(0.0, 0.0045, shadowDist - MOON_REF_R);
    float maria = fbm3(mp * 62.0 + vec2(3.1, 1.7));
    float softEarth = invSmooth(0.0, MOON_REF_R, dMoon) * (0.35 + 0.65 * smoothstep(-0.4, 0.85, dot(normalize(mp + vec2(1e-5)), sunlitDir)));
    vec3 earthshine = col + vec3(0.0016, 0.0026, 0.0048) * softEarth * (0.7 + 0.4 * maria);
    vec3 silverArc = vec3(1.12, 1.20, 1.32) * (0.66 + 0.34 * limbTerm) * (0.90 + 0.12 * maria);
    col = mix(earthshine, silverArc, crescent);
  }
  return col;
}

// The only hint that the moon can be tapped: a faint glow that swells for a few seconds about every
// 40 s. Costs nothing outside a small circle around the moon.
float moonGlint(vec2 mp, float t) {
  float d2 = dot(mp, mp);
  if (d2 > 0.012) return 0.0;
  float swell = pow(0.5 + 0.5 * sin(t * 0.157), 20.0);
  return exp(-sqrt(d2) * 46.0) * 0.075 * swell;
}

// The fireplace mirror hangs on the chimney breast between the painting and the edge of the breast.
// Its distance from the centre grows with the aspect ratio: narrower than 16:10 it would overlap the
// painting, on ultrawide screens it would leave the breast. Outside that range it is not drawn.
float fireplaceMirrorFit(float aspect) {
  float cx = (MOON_POS.x - 0.50) * aspect;
  return smoothstep(0.300, 0.318, cx) * (1.0 - smoothstep(0.430, 0.448, cx));
}

// Convex mirror: g = position on the glass (-1..1). Returns how much of the pixel is open window pane
// (x) and the vertical position inside the window (y). The baked glass and the scene pass both call
// this, so the night sky that the scene pass adds lands exactly on the baked panes.
const float MIRROR_GLASS_R = 0.0485;
vec2 fireplaceMirrorWindow(vec2 g) {
  vec2 refl = g * (1.0 + 0.55 * dot(g, g));
  // Three lights side by side; the moon is in the middle one, clear of the glazing bars.
  vec2 wq = refl - vec2(0.0, 0.04);
  float winM = invSmooth(-0.015, 0.015, sdRoundBox(wq, vec2(0.56, 0.50), 0.01));
  float bar = max(invSmooth(0.012, 0.026, abs(abs(wq.x) - 0.31)), invSmooth(0.012, 0.026, abs(wq.y - 0.33)));
  return vec2(winM * (1.0 - bar), wq.y);
}

float evalTriPeak(float x, float center, float width, float height) {
  float d = abs(x - center) / max(width, 0.001);
  return height * pow(max(1.0 - d, 0.0), 1.28);
}

vec2 evalLofotenPeaks(float uvx, float mx) {
  // Dramatic serrated Reinebringen / Olstinden alpine granite massif framing an open central aurora fjord!
  float farSpires =
      evalTriPeak(uvx, 0.05, 0.21, 0.205)
    + evalTriPeak(uvx, 0.21, 0.19, 0.178)
    + evalTriPeak(uvx, 0.36, 0.15, 0.078)
    + evalTriPeak(uvx, 0.52, 0.17, 0.052)
    + evalTriPeak(uvx, 0.69, 0.17, 0.125)
    + evalTriPeak(uvx, 0.85, 0.21, 0.222)
    + evalTriPeak(uvx, 0.98, 0.17, 0.152);
  float farCrag = (ridgedFbm(vec2(mx * 2.55 + 0.85, 0.42)) - 0.36) * 0.062
                + (ridgedFbm(vec2(mx * 6.40 - 1.30, 1.15)) - 0.42) * 0.018;
  float farPeak = 0.284 + farSpires + farCrag * (0.48 + 0.52 * smoothstep(0.05, 0.28, abs(uvx - 0.49)));

  float nearSpires =
      evalTriPeak(uvx, 0.02, 0.17, 0.168)
    + evalTriPeak(uvx, 0.16, 0.16, 0.138)
    + evalTriPeak(uvx, 0.30, 0.13, 0.062)
    + evalTriPeak(uvx, 0.77, 0.15, 0.130)
    + evalTriPeak(uvx, 0.93, 0.19, 0.184);
  float nearCrag = (ridgedFbm(vec2(mx * 3.45 - 1.95, 1.72)) - 0.38) * 0.048
                 + (ridgedFbm(vec2(mx * 7.80 + 2.40, 0.78)) - 0.42) * 0.015;
  float nearPeak = 0.272 + nearSpires + nearCrag * smoothstep(0.08, 0.28, abs(uvx - 0.50));
  return vec2(farPeak, nearPeak);
}

// Shared organic sweeping Arctic fjord cove shoreline (eliminates straight horizontal ruler line!)
float evalAuroraShore(float uvx, float mx) {
  float cove = -0.015 * exp(-sq((uvx - 0.52) * 3.1));
  float banks = 0.014 * smoothstep(0.18, 0.46, abs(uvx - 0.52));
  float meander = 0.008 * sin(mx * 2.1 - 0.6) + 0.004 * cos(mx * 4.8 + 1.3) + 0.003 * (tNoise(vec2(mx * 5.2, 2.4)) - 0.5);
  return 0.194 + cove + banks + meander;
}
`;
