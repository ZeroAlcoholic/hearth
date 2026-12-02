import { COMMON_GLSL } from './common.glsl.js';

/**
 * Layer 3: Dual Kawase Bloom (Downsample + Upsample) & Final Composite
 * - Soft HDR threshold on first downsample
 * - ACES Filmic tone mapping + Gamma 2.2 + Interleaved Gradient Noise (IGN) 8-bit anti-banding dither
 */

export const BLOOM_DOWN_FRAG = `#version 300 es
precision mediump float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSrcTex;
uniform sampler2D uFireTex;
uniform vec2 uTexelSize;
uniform int uFirstPass;
uniform int uUseFloatHDR;

vec3 decodeH(vec3 c) {
  return uUseFloatHDR == 1 ? c : c / max(1.0 - c * 0.25, 0.04);
}
vec3 encodeH(vec3 c) {
  return uUseFloatHDR == 1 ? c : c / (1.0 + c * 0.25);
}

vec3 softThreshold(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float knee = 0.45;
  float thresh = 0.72;
  float soft = clamp(br - thresh + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-5);
  float contrib = max(soft, br - thresh) / max(br, 1e-5);
  return c * max(contrib, 0.0);
}

void main() {
  vec2 hp = uTexelSize * 0.5;
  vec3 c = decodeH(texture(uSrcTex, vUv).rgb) * 4.0;
  c += decodeH(texture(uSrcTex, vUv - hp).rgb);
  c += decodeH(texture(uSrcTex, vUv + hp).rgb);
  c += decodeH(texture(uSrcTex, vUv + vec2(hp.x, -hp.y)).rgb);
  c += decodeH(texture(uSrcTex, vUv + vec2(-hp.x, hp.y)).rgb);
  c *= 0.125;

  if (uFirstPass == 1) {
    c += decodeH(texture(uFireTex, vUv).rgb);
    c = softThreshold(c);
  }
  outColor = vec4(encodeH(c), 1.0);
}
`;

export const BLOOM_UP_FRAG = `#version 300 es
precision mediump float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSrcTex;
uniform vec2 uTexelSize;
uniform int uUseFloatHDR;

vec3 decodeH(vec3 c) {
  return uUseFloatHDR == 1 ? c : c / max(1.0 - c * 0.25, 0.04);
}
vec3 encodeH(vec3 c) {
  return uUseFloatHDR == 1 ? c : c / (1.0 + c * 0.25);
}

void main() {
  vec2 hp = uTexelSize * 0.5;
  vec3 s = vec3(0.0);
  s += decodeH(texture(uSrcTex, vUv + vec2(-hp.x * 2.0, 0.0)).rgb);
  s += decodeH(texture(uSrcTex, vUv + vec2(-hp.x, hp.y)).rgb) * 2.0;
  s += decodeH(texture(uSrcTex, vUv + vec2(0.0, hp.y * 2.0)).rgb);
  s += decodeH(texture(uSrcTex, vUv + vec2(hp.x, hp.y)).rgb) * 2.0;
  s += decodeH(texture(uSrcTex, vUv + vec2(hp.x * 2.0, 0.0)).rgb);
  s += decodeH(texture(uSrcTex, vUv + vec2(hp.x, -hp.y)).rgb) * 2.0;
  s += decodeH(texture(uSrcTex, vUv + vec2(0.0, -hp.y * 2.0)).rgb);
  s += decodeH(texture(uSrcTex, vUv + vec2(-hp.x, -hp.y)).rgb) * 2.0;
  s /= 12.0;
  outColor = vec4(encodeH(s), 1.0);
}
`;

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSceneTex;
uniform sampler2D uFireTex;
uniform sampler2D uBloomTex;
uniform float uTime;
uniform float uOutdoorMix;
uniform float uBloomStrength;
uniform int uUseFloatHDR;
uniform float uShadowLift;

float ignDither(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}

vec3 decodeH(vec3 c) {
  return uUseFloatHDR == 1 ? c : c / max(1.0 - c * 0.25, 0.04);
}

void main() {
  vec3 sceneCol = decodeH(texture(uSceneTex, vUv).rgb);
  vec4 fireRaw = texture(uFireTex, vUv);
  vec3 fireCol = decodeH(fireRaw.rgb);
  float smokeAlpha = fireRaw.a;
  vec3 bloomCol = decodeH(texture(uBloomTex, vUv).rgb);

  // Subtle dark smoke absorption behind additive volumetric flames
  vec3 col = sceneCol * (1.0 - smokeAlpha * 0.55) + fireCol;
  // Cinematic HDR Dual Kawase Bloom
  col += bloomCol * uBloomStrength;

  // Soft cinematic Chiaroscuro vignette (stronger in cabin, gentler in wide Arctic & Starry Beach skies)
  vec2 vc = (vUv - 0.5) * vec2(1.12, 1.04);
  float vigAmt = mix(0.68, 0.34, uOutdoorMix);
  float vig = clamp(1.0 - dot(vc, vc) * vigAmt, 0.28, 1.0);
  col *= vig;

  // ACES Filmic Tone Mapping
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = clamp(col, 0.0, 1.0);

  // sRGB Gamma 2.2
  col = pow(max(col, 0.0001), vec3(1.0 / 2.2));

  // Display shadow-toe compensation for large signage panels (embedded profile only; 0.0 on desktop = identity).
  // Monotonic for uShadowLift < 7: peaks at ~8% display level, fades out before mid-tones (snow/sky untouched).
  if (uShadowLift > 0.0) {
    col += uShadowLift * col * exp(-col * 12.0);
    col = clamp(col, 0.0, 1.0);
  }

  // Ultra-subtle animated 35mm cinema film grain (mid-shadow weighted, breaks sterile digital smoothness)
  float grainPhase = fract(uTime * 1.37) * 53.17;
  float filmGrain = ignDither(gl_FragCoord.xy + vec2(grainPhase * 17.3, grainPhase * 31.7)) - 0.5;
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  float midWeight = clamp(luma * (1.0 - luma) * 4.0 + 0.18, 0.0, 1.0);
  col += filmGrain * 0.014 * midWeight;

  // Interleaved Gradient Noise 8-bit anti-banding dither (+/- 0.5 LSB)
  float dither = (ignDither(gl_FragCoord.xy) - 0.5) / 255.0;
  col = clamp(col + dither, 0.0, 1.0);

  outColor = vec4(col, 1.0);
}
`;
