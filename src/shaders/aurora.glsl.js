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

// Evaluate a sinuous S-folded magnetic curtain ribbon centered around zCenter in 3D sky-plane space
void evalRibbon(
  vec2 xz, float t, float zCenter, float amp, float freq, float width, float seed,
  out float mask, out float along
) {
  float x = xz.x;
  // Graceful, unhurried Arctic geomagnetic drift (zero jittery electronic wave!)
  float slowT = t * 0.052;
  float nFold1 = texture(uNoiseTex, vec2(x * 0.055 + slowT * 0.032 + seed * 0.21, slowT * 0.018 + seed * 0.43)).r - 0.5;
  float nFold2 = texture(uNoiseTex, vec2(x * 0.115 - slowT * 0.024 + seed * 0.57, slowT * 0.026 + seed * 0.19)).g - 0.5;
  float spineZ = zCenter
               + sin(x * freq + slowT + seed) * (amp * 0.72)
               + nFold1 * (amp * 1.45)
               + nFold2 * (amp * 0.68);

  float d = abs(xz.y - spineZ);
  // Silky translucent folded curtain cross-section
  float core = exp(-pow(d / max(width, 0.05), 1.55));

  // Organic 2D evolving breathing along the ribbon so curtains swell and fade naturally
  float arcMod = texture(uNoiseTex, vec2(x * 0.065 - slowT * 0.028 + seed * 0.37, spineZ * 0.085 + slowT * 0.022)).g;
  mask = core * smoothstep(0.14, 0.78, arcMod + 0.22);
  along = x * 0.95 + spineZ * 0.45 + nFold1 * 0.85;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 skyUv = vUv + uParallax * 0.005;

  // Sky ray looking out over the Lofoten fjord toward the Arctic zenith
  float elev = max(skyUv.y - 0.22, 0.004);
  vec3 rd = normalize(vec3((skyUv.x - 0.5) * aspect * 1.48, elev * 1.18, 1.0));
  float dither = ignDither(gl_FragCoord.xy);

  int steps = uAuroraSteps;
  float fSteps = max(float(steps - 1), 1.0);
  float invSteps = 1.0 / max(float(steps), 1.0);

  vec3 accRgb = vec3(0.0);
  float accA = 0.0;

  // March upward through 3D atmospheric emission layer (28 smooth silky steps — zero electronic mesh!)
  for (int i = 0; i < 28; i++) {
    if (i >= steps) break;
    float fi = float(i);
    // Gentle sub-step jitter avoids both slice banding and half-res pixel-mesh grain
    float hNorm = (fi + 0.35 + 0.30 * dither) / fSteps;
    if (hNorm > 1.0) break;

    // Curved altitude shell intersection: vertical columns automatically fan in true 3D perspective!
    float alt = 0.92 + pow(hNorm, 1.18) * 1.25;
    float pt = alt / max(rd.y + 0.08, 0.04);
    vec2 xz = rd.xz * pt;

    // 3 gracefully weaving geomagnetic ribbons across the sky dome
    float m1, a1, m2, a2, m3, a3;
    // Ribbon 1: Hero foreground emerald/violet sweeping S-curtain across center sky
    evalRibbon(xz, uTime, 1.95, 0.48, 0.78, 0.15, 0.8, m1, a1);
    // Ribbon 2: Distant lower-horizon sweeping curtain above the granite peaks
    evalRibbon(xz, uTime * 0.82 + 6.0, 3.30, 0.62, 0.58, 0.21, 3.4, m2, a2);
    // Ribbon 3: High overhead wispy zenith ribbon
    evalRibbon(xz, uTime * 0.70 + 12.0, 1.15, 0.32, 1.05, 0.12, 6.1, m3, a3);

    float totalM = m1 + m2 * 0.85 + m3 * 0.62;
    if (totalM < 0.005) continue;

    // Organic 2D evolving vertical geomagnetic silk striations (ZERO periodic sine wave or conveyor-belt scrolling!)
    float along = (a1 * m1 + a2 * m2 * 0.85 + a3 * m3 * 0.62) / max(totalM, 1e-4);
    float slowDrift = uTime * (0.042 + 0.048 * uAuroraSubstorm);
    float warp = (texture(uNoiseTex, vec2(along * 0.18 + slowDrift * 0.18, slowDrift * 0.26)).r - 0.5) * 0.55;
    // 2D smooth evolving curtain pillars: rays brighten, sway & dissolve softly in place
    float rBroad = texture(uNoiseTex, vec2(along * 0.34 + warp * 0.35, slowDrift * 0.32 + 0.17)).r;
    float rFine  = texture(uNoiseTex, vec2(along * 0.88 - warp * 0.25, -slowDrift * 0.24 + hNorm * 0.06 + 0.53)).g;
    float rays = mix(0.42, 1.52, smoothstep(0.18, 0.86, rBroad * 0.58 + rFine * 0.42));

    // Authentic altitude ionization profile:
    // Softly luminous ~100km lower ionization edge + silky translucent upward fade
    float lowerEdge = smoothstep(0.0, 0.085, hNorm);
    float upperFade = exp(-hNorm * 2.35);
    float bottomGlow = exp(-pow((hNorm - 0.085) * 12.0, 2.0)) * 0.72;

    float density = totalM * rays * lowerEdge * upperFade;

    // Authentic atmospheric emission spectrum:
    // 427.8nm N2+ violet-rose bottom shimmer -> 557.7nm O emerald -> ethereal teal -> 630nm O crimson tips
    vec3 n2Violet = vec3(0.88, 0.18, 0.62);
    vec3 oEmerald = vec3(0.08, 0.96, 0.48);
    vec3 midTeal  = vec3(0.06, 0.74, 0.68);
    vec3 oCrimson = vec3(0.76, 0.13, 0.32);

    vec3 spec = mix(oEmerald, midTeal, smoothstep(0.14, 0.50, hNorm));
    spec = mix(spec, oCrimson, smoothstep(0.46, 0.90, hNorm));

    // Subtle organic violet-rose shimmer along active substorm lower folds
    float n2Mask = invSmooth(0.0, 0.15, hNorm) * smoothstep(0.22, 0.88, uAuroraSubstorm + 0.15)
                 * smoothstep(0.42, 0.84, rBroad * 0.65 + rFine * 0.35);
    spec = mix(spec, n2Violet, n2Mask * 0.72);

    // Distance perspective dimming for distant low-horizon ribbon
    float distFade = exp(-max(pt - 2.6, 0.0) * 0.16);
    accRgb += spec * density * (1.0 + bottomGlow) * distFade * invSteps;
    accA   += density * distFade * invSteps;
  }

  float intensity = 3.45 + 2.15 * uAuroraSubstorm;
  vec3 totalRgb = accRgb * intensity;
  float totalAlpha = clamp(accA * 2.35, 0.0, 1.0);

  // Soft horizon atmospheric extinction right behind the snow peaks
  float horFade = smoothstep(0.22, 0.30, skyUv.y);
  totalRgb *= horFade;
  totalAlpha *= horFade;

  outColor = encodeHDR(totalRgb, totalAlpha, uUseFloatHDR == 1);
}
`;
