import { COMMON_GLSL } from './common.glsl.js';

/**
 * Photorealistic Sweeping 3D Silk-Ribbon Volumetric Aurora Borealis (Half-Res 0.5x, Half-Rate FBO)
 * Calibrated directly to camera sky-dome projection (bpos.z in [0.9 .. 4.0], bpos.x in [-3.5 .. 3.5]):
 *   - 3 graceful S-folded geomagnetic curtains spanning left-to-right across the Arctic night sky
 *   - True 3D perspective vertical ray pillars fanning upward from a razor-crisp ~100km lower ionization edge
 *   - Authentic emission physics:
 *       * Razor-luminous 557.7nm oxygen emerald lower curtain
 *       * Rapidly rippling 427.8nm N2+ electric violet-magenta dancing lower fringe
 *       * Translucent teal mid-veil fading into 630.0nm deep ruby-crimson upper tips
 *   - Deep velvety starry midnight-navy negative space preserved between ribbons
 */
export const AURORA_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uNoiseTex;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uParallax;
uniform float uAuroraSubstorm; // 0.12 .. 1.0 dynamic substorm arc
uniform int uAuroraSteps;      // 20 normal, 12 auto-quality guard
uniform int uUseFloatHDR;

${COMMON_GLSL}

// Evaluate a crisp, sinuous S-folded magnetic curtain ribbon arching gracefully across the 3D sky dome
void evalRibbon(
  vec2 xz, float t, float zCenter, float tiltSlope, float amp, float freq, float width, float seed,
  out float mask, out float along
) {
  float x = xz.x;
  // Graceful, unhurried Arctic geomagnetic drift
  float slowT = t * 0.048;
  float nFold1 = texture(uNoiseTex, vec2(x * 0.055 + slowT * 0.028 + seed * 0.21, slowT * 0.016 + seed * 0.43)).r - 0.5;
  float nFold2 = texture(uNoiseTex, vec2(x * 0.135 - slowT * 0.022 + seed * 0.57, slowT * 0.024 + seed * 0.19)).g - 0.5;
  float spineZ = zCenter
               + x * tiltSlope
               + sin(x * freq + slowT + seed) * (amp * 0.70)
               + nFold1 * (amp * 1.40)
               + nFold2 * (amp * 0.62);

  float d = abs(xz.y - spineZ);
  // Smooth Gaussian-like folded curtain cross-section -> satisfies Nyquist sampling (zero step-slicing!) while keeping starry dark sky between ribbons!
  float core = exp(-sq(d / max(width, 0.065)));

  // Organic 2D evolving breathing along the ribbon so arcs swell and taper gracefully
  float arcMod = texture(uNoiseTex, vec2(x * 0.068 - slowT * 0.026 + seed * 0.37, spineZ * 0.085 + slowT * 0.020)).g;
  mask = core * smoothstep(0.18, 0.78, arcMod + 0.16);
  along = x * 1.05 + spineZ * 0.50 + nFold1 * 0.90;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 skyUv = vUv + uParallax * 0.005;

  // Sky ray looking out over the Lofoten fjord toward the Arctic zenith
  float elev = max(skyUv.y - 0.21, 0.004);
  vec3 rd = normalize(vec3((skyUv.x - 0.5) * aspect * 1.48, elev * 1.24, 1.0));
  float dither = ignDither(gl_FragCoord.xy);

  int steps = uAuroraSteps;
  float invSteps = 1.0 / max(float(steps), 1.0);

  vec3 accRgb = vec3(0.0);
  float accA = 0.0;

  // March upward through 3D atmospheric emission layer with full stochastic sub-step jitter (zero banding/slicing!)
  // AURORA_MAX_STEPS is injected by the renderer (28 desktop; smaller on embedded GPUs so drivers that fully
  // unroll constant-bound loops emit a proportionally smaller program).
#ifndef AURORA_MAX_STEPS
#define AURORA_MAX_STEPS 28
#endif
  for (int i = 0; i < AURORA_MAX_STEPS; i++) {
    if (i >= steps) break;
    float fi = float(i);
    float hNorm = (fi + dither) / max(float(steps), 1.0);
    if (hNorm > 1.0) break;

    // Smoothly spaced altitude shell: luminous ~100km lower border tapering seamlessly into high stars
    float alt = 0.90 + pow(hNorm, 1.22) * 1.38;
    float pt = alt / max(rd.y + 0.145, 0.095);
    vec2 xz = rd.xz * pt;

    // 3 sculpted sweeping diagonal geomagnetic silk ribbons (Nyquist-safe width -> zero ladder rungs, rich dark sky!)
    float m1, a1, m2, a2, m3, a3;
    // Ribbon 1: Hero sweeping diagonal S-curtain arching across the central fjord sky
    evalRibbon(xz, uTime, 2.05, 0.22, 0.50, 0.82, 0.155, 0.8, m1, a1);
    // Ribbon 2: Distant graceful lower-horizon ribbon curving behind the far peaks
    evalRibbon(xz, uTime * 0.80 + 6.0, 3.45, -0.14, 0.58, 0.60, 0.215, 3.4, m2, a2);
    // Ribbon 3: High delicate overhead zenith veil sweeping down from upper-left
    evalRibbon(xz, uTime * 0.68 + 12.0, 1.22, 0.30, 0.34, 1.05, 0.135, 6.1, m3, a3);

    float totalM = m1 + m2 * 0.72 + m3 * 0.52;
    if (totalM < 0.004) continue;

    // Silky luminous geomagnetic curtain pleats (soft organic folds with subtle altitude flow — ZERO rigid barcode lines!)
    float along = (a1 * m1 + a2 * m2 * 0.72 + a3 * m3 * 0.52) / max(totalM, 1e-4);
    float slowDrift = uTime * (0.038 + 0.042 * uAuroraSubstorm);
    float warp = (texture(uNoiseTex, vec2(along * 0.18 + slowDrift * 0.16, slowDrift * 0.22 + hNorm * 0.08)).r - 0.5) * 0.55;
    float rBroad = texture(uNoiseTex, vec2(along * 0.34 + warp * 0.40, slowDrift * 0.26 + hNorm * 0.06 + 0.17)).r;
    float rFine  = texture(uNoiseTex, vec2(along * 0.88 - warp * 0.32, -slowDrift * 0.18 + hNorm * 0.12 + 0.53)).g;
    float rMicro = texture(uNoiseTex, vec2(along * 1.45 + warp * 0.24, slowDrift * 0.14 + hNorm * 0.16 + 0.81)).b;
    float rays = mix(0.32, 1.58, smoothstep(0.14, 0.88, rBroad * 0.58 + rFine * 0.34 + rMicro * 0.08));

    // Authentic altitude ionization profile: crisp luminous ~100km lower edge tapering swiftly into starry sky
    float lowerEdge = smoothstep(0.0, 0.085, hNorm);
    float upperFade = exp(-hNorm * 3.05);
    float bottomGlow = exp(-sq((hNorm - 0.085) * 12.5)) * 0.92;

    float density = totalM * rays * lowerEdge * upperFade;

    // Authentic atmospheric emission spectrum:
    // 427.8nm N2+ violet-magenta dancing lower fringe -> 557.7nm O jewel emerald -> ethereal teal -> 630nm crimson veil
    vec3 n2Violet = vec3(0.92, 0.18, 0.68);
    vec3 oEmerald = vec3(0.06, 0.98, 0.46);
    vec3 midTeal  = vec3(0.05, 0.72, 0.66);
    vec3 oCrimson = vec3(0.74, 0.12, 0.34);

    vec3 spec = mix(oEmerald, midTeal, smoothstep(0.14, 0.48, hNorm));
    spec = mix(spec, oCrimson, smoothstep(0.42, 0.86, hNorm));

    // Crisp violet-magenta shimmer strictly along active substorm lower ribbon folds
    float n2Mask = invSmooth(0.0, 0.13, hNorm) * smoothstep(0.18, 0.85, uAuroraSubstorm + 0.18)
                 * smoothstep(0.44, 0.84, rBroad * 0.60 + rFine * 0.40);
    spec = mix(spec, n2Violet, n2Mask * 0.78);

    float distFade = exp(-max(pt - 2.6, 0.0) * 0.16);
    accRgb += spec * density * (1.0 + bottomGlow) * distFade * invSteps;
    accA   += density * distFade * invSteps;
  }

  float intensity = 2.95 + 1.95 * uAuroraSubstorm;
  vec3 totalRgb = accRgb * intensity;
  float totalAlpha = clamp(accA * 2.10, 0.0, 1.0);

  // Soft horizon atmospheric extinction right behind the snow peaks
  float horFade = smoothstep(0.25, 0.36, skyUv.y);
  totalRgb *= horFade;
  totalAlpha *= horFade;

  outColor = encodeHDR(totalRgb, totalAlpha, uUseFloatHDR == 1);
}
`;
