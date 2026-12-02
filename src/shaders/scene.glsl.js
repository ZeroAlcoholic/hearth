import { COMMON_GLSL } from './common.glsl.js';

/**
 * Layer 1: Dynamic Scene Lighting & Atmosphere Pass (HDR RGBA16F / RGBM fallback)
 * Reads pre-baked Layer 0 MRT (Albedo+Gloss, Normal+Roughness+Exposure) with 3% overscan & multi-plane parallax.
 */
export const SCENE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uNoiseTex;
uniform sampler2D uBackdropAlbedo0;
uniform sampler2D uBackdropNormal0;
uniform sampler2D uBackdropAlbedo1;
uniform sampler2D uBackdropNormal1;
uniform sampler2D uAuroraTex;

uniform vec2 uRes;
uniform float uTime;
uniform float uFire;          // 0.06 .. 1.0
uniform float uFlare;         // 0.0 .. 1.0
uniform float uEmberBoost;    // 0.0 .. 2.05
uniform float uWindGust;      // -1.0 .. 1.0
uniform int uThemeA;          // Theme ID currently baked in Slot A (0=Fireplace, 1=Aurora, 2=Beach)
uniform int uThemeB;          // Theme ID currently baked in Slot B
uniform float uSlotMix;       // 0.0 = pure Slot A, 1.0 = pure Slot B
uniform int uSlotIdx;         // Per-theme variant: which baked MRT slot (0 = A, 1 = B) this pass samples
uniform vec4 uOceanParams;    // x=swashLine, y=wetLine, z=crestEnergy, w=foamEnergy
uniform vec2 uParallax;       // -1 .. 1
uniform vec3 uFlameTint;      // chemistry flame tint (e.g. copper peacock teal / violet)
uniform float uFlameChemMix;  // 0 .. 1
uniform float uAuroraSubstorm;// 0.12 .. 1.0 subtle living emerald sky-bounce on snow
uniform int uWoodpileCount;   // 0 .. 10 dynamic logs over 1 grounded base log (full 11 -> 1 depletion range!)
uniform vec3 uWoodpileAnim;   // x = jostle (0..1), y = jostlePhase, z = restockFade (0..1)
uniform float uWoodpileHover; // 0 .. 1 subtle warm firelight rim kiss when hovered
uniform int uUseFloatHDR;     // 1 = RGBA16F, 0 = RGBM fallback

${COMMON_GLSL}

// Convert world uv [-0.03..1.03] back to overscanned FBO uv [0..1]
vec2 toBakedUv(vec2 worldUv) {
  return clamp((worldUv + 0.03) / 1.06, 0.001, 0.999);
}

vec4 sampleSlotAlbedo(int slotIdx, vec2 uv) {
  return slotIdx == 0 ? texture(uBackdropAlbedo0, uv) : texture(uBackdropAlbedo1, uv);
}

vec4 sampleSlotNormal(int slotIdx, vec2 uv) {
  return slotIdx == 0 ? texture(uBackdropNormal0, uv) : texture(uBackdropNormal1, uv);
}

// ---------- Native WebGL2 Dynamic Woodpile (100% identical PBR FBM bark, end-grain & firelight!) ----------
// woodMode: 0 = Indoor Seasoned Oak, 1 = Arctic Snow-Dusted, 2 = Sun-Bleached Coastal Driftwood
vec4 renderNativeWoodpile(
  vec2 uv, float aspect, vec2 pileCenter, float scale, float snowAmount,
  vec2 fireUv, float flicker, vec3 fireLightCol, int woodMode
) {
  vec2 p = vec2((uv.x - pileCenter.x) * aspect, uv.y - pileCenter.y) / scale;
  if (abs(p.x) > 0.34 || abs(p.y) > 0.26) return vec4(0.0);

  bool isOutdoor = (woodMode > 0);
  bool isAurora = (woodMode == 1);
  bool isDriftwood = (woodMode == 2);

  int totalLogs = 1 + clamp(uWoodpileCount, 0, 10);
  float jostle = uWoodpileAnim.x;
  float jPhase = uWoodpileAnim.y;
  float restockFade = clamp(uWoodpileAnim.z, 0.0, 1.0);

  // Live firelight vector toward woodpile
  vec3 toFire = vec3((fireUv.x - uv.x) * aspect, (fireUv.y + 0.06 - uv.y), 0.30);
  float dSq = dot(toFire.xy, toFire.xy);
  vec3 L = normalize(toFire);
  float atten = 1.0 / (1.0 + dSq * (isOutdoor ? 6.8 : 4.2));
  vec3 ambientCol = isAurora
    ? vec3(0.065, 0.105, 0.155) + vec3(0.03, 0.12, 0.09) * uAuroraSubstorm
    : (isDriftwood ? vec3(0.068, 0.095, 0.145) : vec3(0.072, 0.060, 0.064));

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // Abundant 11-log rustic split firewood stack (4 natural rows: 4 base + 3 mid-low + 3 mid-high + 1 crown)
  for (int i = 0; i < 11; i++) {
    if (i >= totalLogs) break;
    float fi = float(i);
    vec2 c;
    vec2 rad;
    float tilt;
    float splitCut;
    // Row 0 (grounded base: center-left & center-right first so 1-2 remaining logs look naturally centered!)
    if (i == 0)      { c = vec2(-0.052, -0.060); rad = vec2(0.048, 0.040); tilt = -0.09; splitCut = 1.0; }
    else if (i == 1) { c = vec2( 0.044, -0.058); rad = vec2(0.046, 0.039); tilt =  0.18; splitCut = 0.0; }
    else if (i == 2) { c = vec2(-0.145, -0.056); rad = vec2(0.044, 0.038); tilt =  0.14; splitCut = 0.0; }
    else if (i == 3) { c = vec2( 0.138, -0.054); rad = vec2(0.043, 0.037); tilt = -0.15; splitCut = 1.0; }
    // Row 1 (mid-low, 3 logs)
    else if (i == 4) { c = vec2(-0.104, -0.002); rad = vec2(0.042, 0.036); tilt = -0.18; splitCut = 1.0; }
    else if (i == 5) { c = vec2(-0.006,  0.000); rad = vec2(0.046, 0.038); tilt =  0.11; splitCut = 0.0; }
    else if (i == 6) { c = vec2( 0.094, -0.003); rad = vec2(0.043, 0.035); tilt = -0.22; splitCut = 0.0; }
    // Row 2 (mid-high, 3 logs)
    else if (i == 7) { c = vec2(-0.064,  0.052); rad = vec2(0.040, 0.034); tilt =  0.16; splitCut = 0.0; }
    else if (i == 8) { c = vec2( 0.028,  0.054); rad = vec2(0.042, 0.035); tilt = -0.12; splitCut = 1.0; }
    else if (i == 9) { c = vec2( 0.106,  0.046); rad = vec2(0.032, 0.028); tilt =  0.24; splitCut = 0.0; }
    // Row 3 (crown top log)
    else             { c = vec2(-0.014,  0.102); rad = vec2(0.039, 0.033); tilt =  0.08; splitCut = 1.0; }

    bool isTopmost = (i == totalLogs - 1);
    bool isRestocking = isTopmost && (i >= 1) && (restockFade < 0.999);
    float logVis = isRestocking ? restockFade : 1.0;

    // Physical micro-settle jostle when a log is lifted off the stack!
    float jAmt = jostle * (i >= 4 ? (isTopmost ? 0.0055 : 0.0032) : (isTopmost ? 0.0042 : 0.0014));
    vec2 cAnim = c + vec2(sin(jPhase + fi * 1.7) * jAmt, abs(cos(jPhase * 0.8 + fi * 1.1)) * jAmt * 0.55);
    if (isRestocking) cAnim.y += (1.0 - restockFade) * 0.028;
    float tiltAnim = tilt + sin(jPhase + fi * 2.1) * jostle * (i >= 4 ? 0.045 : 0.018);

    vec2 lp = p - cAnim;
    // Fast per-log bounding reject
    if (abs(lp.x) > rad.x * 1.65 || abs(lp.y) > rad.y * 1.65) continue;

    float toneVar = 0.72 + 0.44 * hash21(vec2(fi, 2.31));
    float rowAO = i < 4 ? 0.68 : (i < 7 ? 0.82 : (i < 10 ? 0.94 : 1.0));

    float cs = cos(tiltAnim), sn = sin(tiltAnim);
    vec2 rlp = vec2(cs * lp.x - sn * lp.y, sn * lp.x + cs * lp.y);

    vec2 backOff = vec2(0.016, 0.014);
    vec2 blp = rlp - backOff;
    float barkJitter = (tNoise(vec2(atan(rlp.y, rlp.x) * 3.5 + fi * 2.7, fi * 1.9)) - 0.5) * 0.007;

    // 1) Recessed dark bark depth receding up-right
    float dBack = length(blp / rad) - 1.02 + barkJitter * 8.0;
    if (splitCut > 0.5) dBack = max(dBack, -(blp.y / rad.y + 0.62));
    if (dBack < 0.08) {
      float m = invSmooth(-0.04, 0.08, dBack) * logVis;
      float bark = fbm3(p * vec2(26.0, 48.0) + fi * 4.1);
      vec3 barkCol = isDriftwood
        ? mix(vec3(0.045, 0.046, 0.048), vec3(0.142, 0.138, 0.132), bark) * toneVar * rowAO
        : mix(vec3(0.028, 0.019, 0.014), vec3(0.092, 0.058, 0.038), bark) * toneVar * rowAO;
      if (isAurora) barkCol *= vec3(0.55, 0.64, 0.78);
      if (snowAmount > 0.01) {
        float topCap = smoothstep(0.006, 0.036, lp.y) * snowAmount;
        barkCol = mix(barkCol, vec3(0.38, 0.48, 0.58), topCap * 0.82);
      }
      vec2 nXY = normalize(vec2(0.35 + (bark - 0.5) * 0.35, lp.y / max(rad.y, 0.02) * 0.7)) * 0.65;
      vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.12))));
      float NdotL = max(dot(N, L), 0.0);
      vec3 lit = barkCol * (ambientCol + fireLightCol * atten * flicker * (0.28 + 1.35 * NdotL) * (isOutdoor ? 2.15 : 1.75));
      col = mix(col, lit, m);
      alpha = max(alpha, m);
    }

    // 2) Weathered cut oak / sun-bleached driftwood end-grain face with organic growth rings & cracks
    float dFace = length(rlp / rad) - 1.0 + barkJitter * 8.0;
    if (splitCut > 0.5) dFace = max(dFace, -(rlp.y / rad.y + 0.62));
    if (dFace < 0.07) {
      float m = invSmooth(-0.04, 0.07, dFace) * logVis;
      float nd = length(rlp / rad);
      float ang = atan(rlp.y, rlp.x);
      float ring = sin(nd * 18.0 + tNoise(rlp * 26.0 + fi) * 2.8) * 0.5 + 0.5;
      float grain = fbm3(rlp * 34.0 + fi * 3.7);
      float crack = smoothstep(0.91, 0.99, sin(ang * 3.0 + fi * 2.4)) * smoothstep(0.12, 0.85, nd);
      vec3 heartA = isDriftwood ? vec3(0.118, 0.114, 0.108) : vec3(0.115, 0.078, 0.052);
      vec3 heartB = isDriftwood ? vec3(0.228, 0.218, 0.202) : vec3(0.225, 0.158, 0.104);
      vec3 woodCol = mix(heartA, heartB, ring * 0.45 + grain * 0.55) * toneVar;
      woodCol *= (1.0 - 0.52 * crack);

      float barkCollar = smoothstep(0.74, 0.94, nd);
      vec3 darkBark = isDriftwood
        ? vec3(0.068, 0.066, 0.064) * (0.75 + 0.5 * grain)
        : vec3(0.036, 0.024, 0.017) * (0.75 + 0.5 * grain);
      woodCol = mix(woodCol, darkBark, barkCollar);

      float sideShade = 0.56 + 0.44 * smoothstep(-rad.x * 0.9, rad.x * 0.7, lp.x);
      float vertShade = 0.62 + 0.38 * smoothstep(-rad.y * 0.8, rad.y * 0.6, lp.y);
      woodCol *= sideShade * vertShade * rowAO;
      if (isAurora) woodCol *= vec3(0.55, 0.64, 0.78);
      if (isDriftwood) woodCol *= vec3(0.88, 0.92, 0.98);

      if (snowAmount > 0.01 && (i >= 4 || isTopmost)) {
        float topDust = smoothstep(rad.y * 0.42, rad.y * 0.92, lp.y) * snowAmount;
        woodCol = mix(woodCol, vec3(0.32, 0.42, 0.52), topDust * 0.55);
      }

      vec2 nXY = normalize(rlp / rad + vec2(0.0001)) * (0.28 + 0.40 * barkCollar) + vec2(0.22, 0.05);
      vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.12))));
      float NdotL = max(dot(N, L), 0.0);
      float expGain = mix(0.45, 0.76, sideShade) * (isOutdoor ? 2.40 : 2.15);
      vec3 lit = woodCol * (ambientCol + fireLightCol * atten * flicker * (0.26 + 1.38 * NdotL) * expGain);
      // Subtle physical warm firelight rim kiss on topmost log when hovered!
      if (isTopmost && uWoodpileHover > 0.01) {
        float rimEdge = smoothstep(0.55, 0.95, nd) * smoothstep(-0.2, 0.8, lp.x / max(rad.x, 0.01));
        lit += fireLightCol * rimEdge * uWoodpileHover * flicker * 0.22;
      }
      col = mix(col, lit, m);
      alpha = max(alpha, m);
    }
  }

  // Soft snow-drift lap over bottom edge of outdoor Arctic pile; subtle sand nestle on Beach driftwood
  if (isAurora && alpha > 0.01) {
    float snowLap = invSmooth(0.052, 0.082, uv.y + (tNoise(vec2(uv.x * aspect * 8.0, 1.5)) - 0.5) * 0.014);
    alpha *= (1.0 - snowLap * 0.78);
  } else if (isDriftwood && alpha > 0.01) {
    float sandLap = invSmooth(0.052, 0.078, uv.y + (tNoise(vec2(uv.x * aspect * 9.0, 2.7)) - 0.5) * 0.012);
    alpha *= (1.0 - sandLap * 0.68);
  }
  return vec4(col, alpha);
}

// ---------- Realistic 3D-Shaded Charred Logs & Deep Chunky Ember Bed ----------
vec4 renderBurningLogs(vec2 p, float t, float effFire, float emberBoost, float flicker, vec3 fireLightCol) {
  if (abs(p.x) > 0.34 || p.y < -0.10 || p.y > 0.17) return vec4(0.0);

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // Deep chunky charcoal & glowing red-hot ember bed with cellular glowing coal crevices
  float cMed = texture(uNoiseTex, p * 2.2 + vec2(0.0, t * 0.014)).b;
  float cFine = texture(uNoiseTex, p * 5.2 - vec2(t * 0.008, 0.0)).a;
  float cCrack = 1.0 - abs(texture(uNoiseTex, p * 3.6 + vec2(0.17, 0.31)).b * 2.0 - 1.0);
  float ashJitter = (cMed - 0.5) * 0.042;
  float ashD = length(vec2(p.x * 0.90, (p.y + 0.030) * 3.45)) - 0.195 + ashJitter;
  if (ashD < 0.045) {
    float ashM = invSmooth(-0.032, 0.045, ashD);
    // Keep glowing red-orange coals nestled INSIDE the woodpile; outer/lower skirt cools to dark matte ash
    float emberCoreMask = invSmooth(-0.088, -0.012, ashD) * smoothstep(-0.048, -0.016, p.y);
    float coal = cMed * 0.52 + cFine * 0.26 + pow(cCrack, 2.4) * 0.42;
    float hotCoal = smoothstep(0.38, 0.72, coal) * emberCoreMask;
    float coreHot = smoothstep(0.64, 0.88, coal) * emberCoreMask * clamp(emberBoost * 0.95 + effFire * 0.46 + 0.18, 0.0, 1.85);
    float oxygenBlast = smoothstep(0.85, 1.90, emberBoost);
    float breath = 0.72 + 0.28 * sin(t * 1.9 + p.x * 11.0 + cMed * 5.0);
    vec3 darkAsh = mix(vec3(0.008, 0.007, 0.007), vec3(0.032, 0.022, 0.019), cFine);
    vec3 emberRed = fireLightCol * vec3(1.22, 0.48, 0.18) * 1.60 * (0.48 + 0.85 * effFire + emberBoost * 1.25) * breath;
    vec3 ashCol = mix(darkAsh, emberRed, hotCoal);
    vec3 coreTint = mix(vec3(1.55, 0.76, 0.22), vec3(2.45, 1.62, 0.78), oxygenBlast);
    ashCol += coreTint * coreHot * (0.78 + 0.42 * oxygenBlast) * breath;
    col = mix(col, ashCol, ashM);
    alpha = max(alpha, ashM * mix(0.68, 1.0, emberCoreMask));
  }

  // 6 stacked/crossed charred wood logs (abundant realistic hearth & campfire pyramid!)
  for (int i = 0; i < 6; i++) {
    vec2 a, b;
    float r;
    if (i == 0)      { a = vec2(-0.22, -0.018); b = vec2( 0.14,  0.068); r = 0.032; }
    else if (i == 1) { a = vec2( 0.22, -0.015); b = vec2(-0.14,  0.072); r = 0.031; }
    else if (i == 2) { a = vec2(-0.19, -0.042); b = vec2( 0.19, -0.030); r = 0.036; }
    else if (i == 3) { a = vec2(-0.15,  0.028); b = vec2( 0.16, -0.016); r = 0.028; }
    else if (i == 4) { a = vec2(-0.10, -0.012); b = vec2( 0.13,  0.034); r = 0.026; }
    else             { a = vec2( 0.03, -0.034); b = vec2( 0.20,  0.014); r = 0.024; }

    vec2 pa = p - a;
    vec2 ba = b - a;
    float proj = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    vec2 closest = a + ba * proj;
    float d = length(p - closest) - r;
    if (d < 0.005) {
      float m = invSmooth(-0.004, 0.005, d);
      // Local cylindrical normal across log thickness
      vec2 perp = normalize(vec2(-ba.y, ba.x));
      float cyl = clamp(dot(p - closest, perp) / max(r, 0.01), -1.0, 1.0);
      float bark = texture(uNoiseTex, vec2(proj * 1.8 + float(i) * 0.37, cyl * 0.6 + float(i) * 0.19)).b;
      float fineBark = texture(uNoiseTex, p * 6.0 + float(i) * 1.3).a;

      // Deep dark carbonized wood with faint warm top rim & dark belly
      vec3 charCol = mix(vec3(0.010, 0.008, 0.008), vec3(0.055, 0.032, 0.020), bark * 0.7 + fineBark * 0.3);
      charCol *= (0.45 + 0.65 * smoothstep(-0.85, 0.75, cyl));

      // Subtle organic glowing red-orange ember fissures ONLY on inner heat-facing zones (no yellow lightning!)
      float heatZone = exp(-length(p - vec2(0.0, 0.005)) * 7.5);
      float fissure = smoothstep(0.62, 0.84, bark * 0.6 + fineBark * 0.4) * smoothstep(-0.3, 0.6, -cyl);
      float pulse = 0.76 + 0.24 * sin(t * 2.6 + proj * 9.0 + float(i));
      vec3 ember = fireLightCol * vec3(1.25, 0.48, 0.16) * 1.65 * fissure * heatZone * pulse * (0.65 + 0.90 * effFire + emberBoost * 0.95);

      float topRim = smoothstep(0.45, 0.92, cyl) * flicker * 0.42;
      charCol += fireLightCol * 0.40 * topRim * (0.4 + 0.6 * heatZone) + ember;

      col = mix(col, charCol, m);
      alpha = max(alpha, m);
    }
  }
  return vec4(col, alpha);
}

// ---------- Photorealistic 3D Normal-Mapped Foreground Campfire Boulders ----------
// Shared angular chiseled granite (Aurora) & dark basalt (Beach) boulder ring with:
//   - Irregular overlapping rock sizes, tilts & geological fracture facets (ZERO smooth bean-ring!)
//   - Per-pixel 3D heightfield bump normals + directional inner firelight & specular mineral glints
//   - Authentic charcoal soot patina on fire-facing edges + outer ground contact shadow & snow/sand collar!
#if !defined(THEME_ID) || THEME_ID != 0
void compositeForegroundBoulders(
  inout vec3 scene, vec2 fp, float flicker, vec3 fireLightCol, bool isSnow, float seedOff
) {
  if (length(fp) > 0.46 || fp.y > 0.058) return;

  // 9 irregular overlapping natural boulders across the front semicircle
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float jitA = (hash21(vec2(fi + seedOff, 8.3)) - 0.5) * 0.22;
    float ang = -3.02 + fi * 0.365 + jitA;
    float radX = 0.226 + (hash21(vec2(fi + seedOff, 4.1)) - 0.5) * 0.046;
    float radY = 0.062 + (hash21(vec2(fi + seedOff, 6.7)) - 0.5) * 0.020;
    vec2 sc = vec2(cos(ang) * radX, sin(ang) * radY - 0.020);
    vec2 sp = fp - sc;

    float rW = 0.030 + 0.024 * hash21(vec2(fi + seedOff, 2.7));
    float rH = 0.021 + 0.014 * hash21(vec2(fi + seedOff, 9.2));
    if (abs(sp.x) > rW * 2.1 || abs(sp.y) > rH * 2.1) continue;

    float tilt = (hash21(vec2(fi + seedOff, 14.5)) - 0.5) * 0.65;
    vec2 rsp = rot2(tilt) * sp;

    // Grounding cast shadow extending outward away from the campfire beneath each individual boulder!
    vec2 outDir = normalize(sc + vec2(0.0001));
    vec2 shP = sp - vec2(outDir.x * 0.016, -0.013);
    float shD = length(shP / vec2(rW * 1.26, rH * 0.72)) - 1.0;
    float shMask = invSmooth(-0.12, 0.42, shD) * invSmooth(-0.012, 0.012, sp.y);
    scene *= (1.0 - (isSnow ? 0.56 : 0.62) * shMask);

    // Chiseled angular superellipse + geological fracture ridges (zero oval bean look!)
    float facet = (ridgedFbm(rsp * 19.0 + (fi + seedOff) * 4.3) - 0.45) * 0.28
                + (fbm3(rsp * 36.0 + (fi + seedOff) * 2.1) - 0.5) * 0.14;
    float dRock = length(pow(abs(rsp / vec2(rW, rH)), vec2(1.44))) - 1.0 + facet;
    if (dRock < 0.11) {
      float sm = invSmooth(-0.075, 0.11, dRock);
      // 3D analytical rock heightfield normal (macro boulder dome + sharp chiseled bump!)
      float eR = 0.0038;
      float h0 = ridgedFbm(rsp * 26.0 + (fi + seedOff) * 3.1) * 0.62 + fbm3(rsp * 54.0 + fi) * 0.38;
      float hX = ridgedFbm((rsp + vec2(eR, 0.0)) * 26.0 + (fi + seedOff) * 3.1) * 0.62 + fbm3((rsp + vec2(eR, 0.0)) * 54.0 + fi) * 0.38;
      float hY = ridgedFbm((rsp + vec2(0.0, eR)) * 26.0 + (fi + seedOff) * 3.1) * 0.62 + fbm3((rsp + vec2(0.0, eR)) * 54.0 + fi) * 0.38;
      vec2 domeN = clamp(rsp / vec2(rW, rH) * 0.72, vec2(-0.82), vec2(0.82));
      vec2 bumpN = vec2(h0 - hX, h0 - hY) * 4.2;
      vec2 nXY = clamp(rot2(-tilt) * (domeN + bumpN), vec2(-0.92), vec2(0.92));
      vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.14))));

      // True 3D directional firelight from ember/flame core (-sc, slightly elevated!)
      vec3 Lfire = normalize(vec3(-sc.x, -sc.y + 0.055, 0.16));
      vec3 V = vec3(0.0, 0.15, 0.988);
      vec3 H = normalize(Lfire + V);
      float NdotL = max(dot(N, Lfire), 0.0);
      float spec = pow(max(dot(N, H), 0.0), isSnow ? 18.0 : 28.0) * (0.28 + 0.55 * h0);

      // Authentic rock albedo: cold Nordic speckled granite vs wet dark coastal basalt
      vec3 baseRock = isSnow
        ? mix(vec3(0.012, 0.018, 0.028), vec3(0.048, 0.058, 0.072), h0)
        : mix(vec3(0.007, 0.009, 0.013), vec3(0.028, 0.031, 0.037), h0);

      // Blackened charcoal heat soot on inner rim facing fire + crisp grazing amber highlight right on top bevel!
      float innerFace = smoothstep(-0.15, 0.75, dot(normalize(sp + vec2(0.0001)), normalize(-sc + vec2(0.0, 0.03))));
      float topBevel = smoothstep(-rH * 0.05, rH * 0.80, sp.y);
      baseRock *= (1.0 - 0.42 * innerFace * (1.0 - topBevel * 0.5));

      // Subtle snow/frost dusting clinging to outer cold side (Aurora) or fine sand dusting at bottom (Beach)
      float baseEmbed = smoothstep(-rH * 1.02, -rH * 0.42, sp.y + (h0 - 0.5) * rH * 0.45);
      if (isSnow) {
        float coldSide = (1.0 - innerFace) * invSmooth(-rH * 0.78, rH * 0.05, sp.y) * smoothstep(0.38, 0.74, h0);
        baseRock = mix(baseRock, vec3(0.075, 0.135, 0.188), coldSide * 0.55);
      }

      // Cool sky/aurora ambient + razor-crisp flickering directional firelight & mineral specular!
      vec3 skyAmb = isSnow
        ? (vec3(0.048, 0.092, 0.138) + vec3(0.025, 0.125, 0.105) * uAuroraSubstorm) * max(N.y * 0.7 + 0.35, 0.15)
        : vec3(0.036, 0.054, 0.088) * max(N.y * 0.7 + 0.30, 0.15);

      float contactAO = 0.26 + 0.74 * smoothstep(-rH * 0.95, rH * 0.10, sp.y);
      vec3 stoneCol = baseRock * (skyAmb * 1.35 + contactAO * 0.45)
                    + baseRock * fireLightCol * (0.20 + 2.35 * NdotL + 1.15 * topBevel * innerFace) * flicker
                    + fireLightCol * (spec * 0.42 + topBevel * innerFace * 0.22) * flicker;

      // Softly nestle lower edge into surrounding snow/sand so boulder feels genuinely buried!
      scene = mix(scene, stoneCol, sm * mix(0.35, 1.0, baseEmbed));
    }
  }
}
#endif

// Aurora is rendered into dedicated Half-Rate 0.5x FBO (aurora.glsl.js) and sampled via uAuroraTex!

// =========================================================================
// THEME 0 DYNAMIC PASS: Pulled-Back Alpine Fireplace + Duo Candles + Warm Wall Sconces
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 0
vec3 renderFireplaceDynamic(vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol, int slotIdx) {
  float flicker = fireFlicker(t, effFire);
  vec2 fireUv = FIRE_POS_0;
  vec2 midUv = uv + uParallax * 0.012;
  vec2 fgUv = uv + uParallax * 0.017;

  // Subtle upward heat shimmer only directly above the hearth fire
  vec2 fp = vec2((fgUv.x - fireUv.x) * aspect, fgUv.y - fireUv.y) / 0.78;
  float heatMask = exp(-dot(vec2(fp.x * 3.0, (fp.y - 0.24) * 3.4), vec2(fp.x * 3.0, (fp.y - 0.24) * 3.4)));
  vec2 shimmer = (tNoise2(vec2(midUv.x * 16.0, midUv.y * 14.0 - t * 4.0)) - 0.5) * 0.006 * heatMask * effFire;

  vec2 sampleUv = toBakedUv(midUv + shimmer);
  vec4 albedoGloss = sampleSlotAlbedo(slotIdx, sampleUv);
  vec4 normMat = sampleSlotNormal(slotIdx, sampleUv);

  vec3 albedo = albedoGloss.rgb;
  float gloss = albedoGloss.a;
  vec2 nXY = normMat.rg * 2.0 - 1.0;
  float rough = normMat.b;
  float exposure = normMat.a;
  vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.08))));

  // Dual-Point Physically-Based Firelight + Dynamic Grate Cast Shadows!
  vec2 emberPos = fireUv + vec2(0.0, -0.014);
  vec2 flamePos = fireUv + vec2(sin(t * 5.1) * 0.014 + cos(t * 9.3) * 0.006 + gust * 0.022, 0.064 + effFire * 0.038 + sin(t * 7.8) * 0.009);

  vec3 toEmber = vec3((emberPos.x - midUv.x) * aspect, emberPos.y - midUv.y, 0.28);
  vec3 toFlame = vec3((flamePos.x - midUv.x) * aspect, flamePos.y - midUv.y, 0.32);
  float dSqE = dot(toEmber.xy, toEmber.xy);
  float dSqF = dot(toFlame.xy, toFlame.xy);

  vec3 Le = normalize(toEmber);
  vec3 Lf = normalize(toFlame);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 Hf = normalize(Lf + V);

  float attenE = (1.0 / (1.0 + dSqE * 5.8)) * (0.72 + 0.45 * emberBoost);
  float attenF = (1.0 / (1.0 + dSqF * 4.2)) * 0.88 + (1.0 / (1.0 + dSqF * 1.15)) * 0.26;

  float NdotE = max(dot(N, Le), 0.0);
  float NdotF = max(dot(N, Lf), 0.0);
  float specPow = mix(48.0, 7.0, rough);
  float spec = pow(max(dot(N, Hf), 0.0), specPow) * gloss * 0.78;

  // Dynamic Cast-Iron Grate Bar Shadows projected forward onto perspective flagstone floor!
  float grateShadow = 1.0;
  if (midUv.y < 0.172) {
    float floorDist = max(0.180 - midUv.y, 0.005);
    float rayX = (midUv.x - flamePos.x) * aspect * (0.042 / (floorDist + 0.042)) + (flamePos.x - 0.50) * aspect * 0.5;
    if (abs(rayX) < 0.20) {
      float barPat = abs(fract((rayX + 0.21) * 11.5) - 0.5);
      float penumbra = 0.05 + floorDist * 0.85;
      float barOcc = invSmooth(0.04, 0.04 + penumbra, barPat);
      float fade = smoothstep(0.01, 0.045, floorDist) * invSmooth(0.125, 0.175, floorDist);
      grateShadow = 1.0 - 0.46 * barOcc * fade;
    }
  }

  // Mantle casts realistic shadow above uv.y = 0.538
  float mantleShadow = 1.0 - 0.42 * smoothstep(0.532, 0.592, midUv.y) * invSmooth(0.455, 0.560, abs((midUv.x - 0.50) * aspect));

  // Hearth inner walls receive stronger direct radiance
  vec2 hp = vec2((midUv.x - 0.50) * aspect, midUv.y - 0.172);
  float archTop = 0.268 + 0.032 * cos(clamp(hp.x / 0.256, -1.0, 1.0) * 1.5707);
  float hearthMask = invSmooth(0.249, 0.260, abs(hp.x)) * smoothstep(-0.014, 0.0, hp.y) * invSmooth(archTop - 0.007, archTop + 0.004, hp.y);
  float hearthBoost = mix(1.0, 2.25, hearthMask);

  vec3 emberCol = fireLightCol * vec3(1.12, 0.62, 0.38);
  vec3 flameCol = fireLightCol * vec3(1.04, 1.18, 1.08);
  vec3 ambient = vec3(0.070, 0.060, 0.066);

  vec3 directE = emberCol * attenE * (0.25 + 1.15 * NdotE) * (0.85 + 0.15 * flicker);
  vec3 directF = flameCol * attenF * flicker * (0.24 + 1.42 * NdotF) * grateShadow;
  vec3 totalDirect = (directE * 0.58 + directF * 0.92) * hearthBoost * mantleShadow * exposure;

  vec3 scene = albedo * (ambient + totalDirect * 2.22) + flameCol * spec * attenF * flicker * grateShadow * exposure * 1.55;

  // Subtle warm atmospheric bounce inside hearth + delicate Mie-like volumetric room light spill
  float distFlame = length(toFlame.xy);
  scene += fireLightCol * exp(-distFlame * 3.2) * flicker * (0.11 + 0.13 * hearthMask);
  float roomSpill = exp(-distFlame * 1.48) * smoothstep(-0.04, 0.44, midUv.y) * (1.0 - hearthMask * 0.55);
  scene += fireLightCol * vec3(1.0, 0.72, 0.46) * roomSpill * flicker * 0.045;

  // Moon in the window reflected by the brass mirror (see backdrop 4b). Drawn here because the baked
  // surface only shows what the fire lights; a moon does not dim when the fire burns low.
  vec2 mirMp = vec2((midUv.x - MOON_POS.x) * aspect, midUv.y - MOON_POS.y);
  if (dot(mirMp, mirMp) < 0.0025) {
    float mirFit = fireplaceMirrorFit(aspect);
    float inGlass = invSmooth(MIRROR_GLASS_R - 0.0020, MIRROR_GLASS_R + 0.0005, length(mirMp)) * mirFit;
    const float MIRROR_MOON_R = 0.0105;
    vec2 win = fireplaceMirrorWindow(mirMp / MIRROR_GLASS_R);
    vec3 night = mix(vec3(0.034, 0.058, 0.118), vec3(0.012, 0.024, 0.062), smoothstep(-0.45, 0.50, win.y));
    scene += (night * win.x
            + applyCrescentMoon(vec3(0.0), mirMp, MIRROR_MOON_R) * 0.80
            + vec3(0.68, 0.80, 0.96) * moonGlint(mirMp * 1.6, t)) * inGlass;
  }

  // Duo of flickering beeswax pillar candles on left mantle (warm bounce onto brick & painting frame!)
  for (int ci = 0; ci < 2; ci++) {
    vec2 cPos = ci == 0 ? vec2(0.50 - 0.345 / aspect, 0.172 + 0.461) : vec2(0.50 - 0.292 / aspect, 0.172 + 0.436);
    vec2 cfP = vec2((midUv.x - cPos.x) * aspect, midUv.y - cPos.y);
    float phase = float(ci) * 2.3;
    float cSway = sin(t * (5.4 + float(ci) * 0.9) + phase) * 0.0016;
    float cDist = length(vec2((cfP.x - cSway) * 2.5, cfP.y - 0.009));
    float cFlick = 0.89 + 0.11 * sin(t * 10.7 + phase);
    float cCore = invSmooth(0.0, 0.0115, cDist) * smoothstep(-0.0035, 0.0035, cfP.y);
    float cHalo = exp(-length(cfP) * 12.5) * cFlick;
    vec3 toCandle = normalize(vec3(-cfP.x, -cfP.y, 0.12));
    float cBounce = max(dot(N, toCandle), 0.0) * exp(-length(cfP) * 5.0) * cFlick;
    scene += albedo * vec3(1.0, 0.56, 0.20) * cBounce * (ci == 0 ? 1.15 : 0.82);
    scene += vec3(1.0, 0.52, 0.16) * cHalo * (ci == 0 ? 0.32 : 0.24) + vec3(2.15, 1.60, 0.72) * cCore * cFlick;
  }

  // Pair of warm antique wall sconces in the left & right recessed brick alcoves (soft cozy architectural wash!)
  for (int si = 0; si < 2; si++) {
    vec2 sPos = vec2(0.50 + (si == 0 ? -0.695 : 0.695) / aspect, 0.172 + 0.538);
    vec2 sfP = vec2((midUv.x - sPos.x) * aspect, midUv.y - sPos.y);
    float sDist = length(sfP);
    if (sDist < 0.62) {
      float sPulse = 0.96 + 0.04 * sin(t * 2.1 + float(si) * 1.9);
      vec3 toS = normalize(vec3(-sfP.x, -sfP.y, 0.16));
      float sNdotL = max(dot(N, toS), 0.0);
      // Soft upward & downward hourglass wall wash from frosted amber sconce shade
      float coneWash = exp(-length(vec2(sfP.x * 1.35, sfP.y * 0.85)) * 4.4) * (0.35 + 0.85 * sNdotL);
      float shadeGlow = exp(-length(vec2(sfP.x * 1.1, (sfP.y + 0.002) * 0.9)) * 22.0);
      scene += albedo * vec3(1.0, 0.60, 0.24) * coneWash * sPulse * 1.65;
      scene += vec3(1.0, 0.62, 0.26) * (shadeGlow * 0.42 + exp(-sDist * 6.0) * 0.065) * sPulse;
    }
  }

  // Rising delicate dark smoke inside upper hearth cavity
  if (hearthMask > 0.01 && fp.y > 0.14) {
    float smk = fbm3(vec2(fp.x * 5.2 - gust * 0.35, fp.y * 4.2 - t * 0.55));
    float smkM = smoothstep(0.14, 0.38, fp.y) * invSmooth(0.24, 0.34, abs(fp.x)) * hearthMask;
    scene = mix(scene, vec3(0.025, 0.018, 0.015) * (0.5 + 0.5 * flicker), smk * smkM * 0.38);
  }

  // Burning charred logs & glowing ember bed (6 stacked charred logs!)
  vec4 logs = renderBurningLogs(fp, t, effFire, emberBoost, flicker, fireLightCol);
  scene = mix(scene, logs.rgb, logs.a);

  // Native WebGL2 Interactive Stacked Woodpile (bottom-left cradle: 5 base + 0..6 dynamic upper = 11 logs!)
  vec4 pile = renderNativeWoodpile(midUv, aspect, vec2(0.158, 0.128), 0.78, 0.0, fireUv, flicker, fireLightCol, 0);
  scene = mix(scene, pile.rgb, pile.a);

  // Cast-iron hearth grate silhouette with crisp fire-lit metallic rim specular
  if (abs(fp.x) < 0.24 && fp.y > -0.062 && fp.y < 0.075) {
    float barX = abs(fract((fp.x + 0.24) * 10.5) - 0.5);
    float bar = invSmooth(0.065, 0.105, barX) * smoothstep(-0.056, -0.042, fp.y) * invSmooth(0.058, 0.072, fp.y);
    float rail = invSmooth(0.007, 0.013, abs(fp.y + 0.032)) * invSmooth(0.22, 0.24, abs(fp.x));
    float ironM = clamp(bar + rail, 0.0, 1.0);
    float ironEdge = smoothstep(0.04, 0.085, barX) * bar + invSmooth(0.0, 0.007, abs(fp.y + 0.026)) * rail;
    vec3 ironCol = vec3(0.016, 0.015, 0.016) + fireLightCol * (0.28 + 0.55 * ironEdge) * flicker * 0.65;
    scene = mix(scene, ironCol, ironM * 0.94);
  }

  return scene;
}
#endif

// =========================================================================
// THEME 1 DYNAMIC PASS: Lofoten Arctic Fjord
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 1
vec3 renderAuroraDynamic(vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol, int slotIdx) {
  float flicker = fireFlicker(t, effFire);
  vec2 fireUv = FIRE_POS_1;
  vec2 skyUv = uv + uParallax * 0.005;
  vec2 midUv = uv + uParallax * 0.011;
  vec2 fgUv = uv + uParallax * 0.016;
  float dither = ignDither(gl_FragCoord.xy);

  vec2 sampleUv = toBakedUv(midUv);
  vec4 albedoGloss = sampleSlotAlbedo(slotIdx, sampleUv);
  vec4 normMat = sampleSlotNormal(slotIdx, sampleUv);

  vec3 albedo = albedoGloss.rgb;
  float gloss = albedoGloss.a;
  vec2 nXY = normMat.rg * 2.0 - 1.0;
  float rough = normMat.b;
  float exposure = normMat.a;
  vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.10))));

  float mx = midUv.x * aspect;
  float lakeTop = 0.278;
  float shoreH = evalAuroraShore(midUv.x, mx);

  // Analytical mountain & spruce silhouette check:
  // Sky pixels have baked exposure == 0.0, rough >= 0.99; mountains & towering foreground spruces cleanly occlude aurora!
  float isSky;
  float mtnFill = 0.0;
  if (midUv.y > 0.56) {
    isSky = 1.0;
  } else if (midUv.y < 0.25) {
    isSky = 0.0;
  } else {
    vec2 peaks = evalLofotenPeaks(midUv.x, mx);
    float mtnTop = max(peaks.x, peaks.y);
    float aboveMtn = smoothstep(mtnTop - 0.0025, mtnTop + 0.0025, midUv.y);
    // Tall spruce crowns extending above lake/mountain line carry baked exposure > 0.04 & rough < 0.95!
    float notSpruce = smoothstep(0.92, 0.98, rough);
    isSky = aboveMtn * notSpruce;
    // Rock and glacier only: the cabins and the far treeline carry a little baked gloss. Fades out
    // toward the height where this band ends, so the fill never stops on a line across a summit.
    mtnFill = (1.0 - aboveMtn) * notSpruce * step(0.278, midUv.y)
            * (1.0 - smoothstep(0.01, 0.03, gloss)) * (1.0 - smoothstep(0.50, 0.56, midUv.y));
  }

  vec3 scene = albedo;
  // Aurora fill light: the mountains brighten and dim with the aurora instead of staying a fixed print.
  vec3 auroraFill = vec3(0.06, 0.36, 0.30) * (0.16 + 0.32 * uAuroraSubstorm);
  scene += albedo * auroraFill * (2.4 * mtnFill);

  // 1. Sample Half-Rate Dual-Curtain Volumetric Aurora FBO (0 raymarch cost here!)
  if (isSky > 0.001) {
    vec4 aurRaw = texture(uAuroraTex, clamp(uv, 0.001, 0.999));
    vec3 aurRgb = decodeHDR(aurRaw.rgb, uUseFloatHDR == 1);
    vec2 moonMp = vec2((midUv.x - MOON_POS.x) * aspect, midUv.y - MOON_POS.y);
    float notMoon = smoothstep(0.023, 0.032, length(moonMp));
    float starMask = smoothstep(0.18, 0.52, dot(scene, vec3(0.333))) * notMoon;
    float twinkle = mix(1.0, 0.78 + 0.22 * sin(t * 2.8 + hash21(floor(midUv * 180.0)) * 45.0), starMask);
    // The aurora curtain is in front of the stars but the moon stays crisp through it
    scene = scene * twinkle * (1.0 - clamp(aurRaw.a * 0.24, 0.0, 0.38) * notMoon) + aurRgb * isSky;
    scene += vec3(0.68, 0.80, 0.96) * moonGlint(moonMp, t);
  }

  // 2. Calm Fjord Lake animated ripples + Shared Mirrored Aurora Reflection (0 duplicate raymarching!)
  float lakeMask = invSmooth(lakeTop - 0.0025, lakeTop + 0.0025, midUv.y)
                 * smoothstep(shoreH - 0.003, shoreH + 0.003, midUv.y) * smoothstep(0.60, 0.85, gloss);
  if (lakeMask > 0.001) {
    float r1 = (texture(uNoiseTex, vec2(mx * 1.4, midUv.y * 8.5 + t * 0.08)).b - 0.5);
    float r2 = (texture(uNoiseTex, vec2(mx * 3.1 - t * 0.05, midUv.y * 16.0 - t * 0.11)).a - 0.5);
    vec2 rippleOff = vec2(r1 * 0.018 + r2 * 0.008, r1 * 0.042 + r2 * 0.022);
    // Vertically mirror sky aurora + subtle dark mountain shadow + warm red-cabin lantern streaks into calm fjord water!
    vec2 reflUv = clamp(vec2(uv.x + rippleOff.x, lakeTop + (lakeTop - midUv.y) * 3.8 + 0.06 + rippleOff.y), 0.002, 0.998);
    vec3 aurRefl = decodeHDR(texture(uAuroraTex, reflUv).rgb, uUseFloatHDR == 1);
    float fresnel = mix(0.36, 0.64, invSmooth(shoreH, lakeTop, midUv.y));
    // Subtle dark reflection of flanking Lofoten mountain walls near far shore
    float mtnReflMask = smoothstep(0.14, 0.38, abs(midUv.x - 0.50)) * smoothstep(shoreH, lakeTop, midUv.y);
    vec3 waterCol = scene * (1.0 - 0.38 * mtnReflMask) + aurRefl * fresnel * (1.0 - 0.48 * mtnReflMask);

    // Delicate shimmering vertical warm amber reflections beneath the two distant Norwegian rorbuer cabins!
    for (int c = 0; c < 2; c++) {
      float cx = c == 0 ? 0.742 : 0.768;
      float cabReflX = exp(-sq(((midUv.x - cx) + rippleOff.x * 0.45) * aspect * 135.0));
      float cabReflY = smoothstep(shoreH + 0.012, lakeTop, midUv.y);
      float cabShimmer = 0.45 + 0.55 * sin(midUv.y * 230.0 - t * 3.2 + float(c) * 2.4 + rippleOff.y * 65.0);
      waterCol += vec3(1.15, 0.58, 0.20) * cabReflX * cabReflY * cabShimmer * 0.48;
    }

    // Shimmering campfire reflection column on dark fjord water
    float fireRefl = exp(-abs((midUv.x - fireUv.x) * aspect) * 6.2) * invSmooth(shoreH, lakeTop, midUv.y);
    float waveGlint = 0.42 + 0.58 * sin(midUv.y * 165.0 - t * 4.0 + rippleOff.y * 55.0);
    waterCol += fireLightCol * fireRefl * flicker * waveGlint * 0.64;
    scene = mix(scene, waterCol, lakeMask);
  }

  // 3. Distant Norwegian Red Rorbuer warm amber lantern window pinpoints (crisp delicate scale anchor!)
  for (int c = 0; c < 2; c++) {
    vec2 winPos = c == 0 ? vec2(0.742, lakeTop + 0.0072) : vec2(0.768, lakeTop + 0.0054);
    vec2 wp = vec2((midUv.x - winPos.x) * aspect, midUv.y - winPos.y);
    float winGlow = exp(-length(wp) * 620.0) * 1.35 + exp(-length(wp) * 190.0) * 0.12;
    float warmPulse = 0.96 + 0.04 * sin(t * 1.4 + float(c) * 2.1);
    scene += vec3(1.30, 0.72, 0.26) * winGlow * warmPulse;
  }

  // 4. Foreground Snowy Shore normal-mapped campfire light + soft organic stone-ring ambient shadow
  if (exposure > 0.01) {
    vec2 lightPos = fireUv + vec2(gust * 0.012, 0.028);
    vec3 toLight = vec3((lightPos.x - midUv.x) * aspect, (lightPos.y - midUv.y) * 2.15, 0.22);
    float distSq = dot(toLight.xy, toLight.xy);
    vec3 L = normalize(toLight);
    float NdotL = max(dot(N, L), 0.0);
    float atten = 1.0 / (1.0 + distSq * 7.8);

    // Organic soft occlusion band outside the irregular boulder ring (no geometric clock-tick spokes!)
    float campScale = 0.62;
    vec2 fpMid = vec2((midUv.x - fireUv.x) * aspect, midUv.y - fireUv.y) / campScale;
    float rDist = length(fpMid * vec2(1.0, 2.35));
    float occNoise = fbm3(fpMid * 9.5 + vec2(1.7, 3.1));
    float stoneShadow = 1.0 - 0.34 * smoothstep(0.21, 0.27, rDist) * invSmooth(0.32, 0.50, rDist) * (0.55 + 0.45 * occNoise);

    // Powdery snow subsurface wrap-diffuse + broad velvety satin sheen (ZERO artificial blinking dot sparkles!)
    float onSnow = invSmooth(shoreH - 0.008, shoreH + 0.002, midUv.y);
    float wrapNdotL = clamp((dot(N, L) + 0.28) / 1.28, 0.0, 1.0);
    vec3 Vsnow = vec3(0.0, 0.24, 0.97);
    vec3 Hsnow = normalize(L + Vsnow);
    float satinSheen = pow(max(dot(N, Hsnow), 0.0), mix(14.0, 6.0, rough)) * gloss * 0.34 * onSnow;

    vec3 warmBounce = fireLightCol * atten * flicker * stoneShadow * (0.24 + 1.48 * wrapNdotL) * exposure;
    // Living aurora emerald-cyan sky-bounce sculpting every wind-carved snowdrift crest vs deep cobalt trough!
    vec3 auroraSkyBounce = auroraFill * smoothstep(-0.15, 0.85, N.y) * (1.0 - atten * 0.65);
    // The spruces (rough, above the snow line) catch the same light on their boughs
    float onTree = smoothstep(0.80, 0.88, rough) * (1.0 - onSnow) * smoothstep(0.01, 0.05, exposure);
    scene += albedo * (warmBounce * 3.10 + auroraSkyBounce * (onSnow + 7.0 * onTree)) + fireLightCol * satinSheen * atten * flicker * stoneShadow;
  }

  // 5. Campfire atmospheric warm halo, burning charred logs & 3D FOREGROUND stone ring!
  float campScale = 0.62;
  vec2 fp = vec2((fgUv.x - fireUv.x) * aspect, fgUv.y - fireUv.y) / campScale;
  float airGlow = exp(-length(fp * vec2(1.15, 1.55)) * 3.4) * flicker;
  scene += fireLightCol * airGlow * 0.12;

  vec4 logs = renderBurningLogs(fp, t, effFire, emberBoost, flicker, fireLightCol);
  scene = mix(scene, logs.rgb, logs.a);

  // Native WebGL2 Interactive Outdoor Arctic Woodpile (5 base + 0..6 dynamic upper = 11 logs with live snow/firelight!)
  vec4 pile = renderNativeWoodpile(midUv, aspect, vec2(0.215, 0.112), 0.56, 0.78, fireUv, flicker, fireLightCol, 1);
  scene = mix(scene, pile.rgb, pile.a);

  // Foreground 3D normal-mapped angular granite boulders nestled deeply into Arctic snowbank!
  compositeForegroundBoulders(scene, fp, flicker, fireLightCol, true, 0.0);

  return scene;
}
#endif

// =========================================================================
// THEME 2 DYNAMIC PASS: Starry Night Beach & Surging Surf Bonfire
// (4-Band Vertical Early-Out + 3-Band Wave Normals + GGX Silver Moon Glitter
//  + Asymmetric Swash Lace Foam + 4-6s Delayed Wet-Sand Mirror + Driftwood)
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 2
vec3 renderBeachDynamic(vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol, int slotIdx) {
  float flicker = fireFlicker(t, effFire);
  vec2 fireUv = FIRE_POS_2;
  float horizonY = 0.438;
  float moonX = MOON_POS.x;
  vec2 midUv = uv + uParallax * 0.011;
  vec2 fgUv = uv + uParallax * 0.016;

  vec2 sampleUv = toBakedUv(midUv);
  vec4 albedoGloss = sampleSlotAlbedo(slotIdx, sampleUv);
  vec4 normMat = sampleSlotNormal(slotIdx, sampleUv);
  vec3 albedo = albedoGloss.rgb;

  // -----------------------------------------------------------------------
  // BAND 1 EARLY-OUT (y > horizonY + 0.004): Starry Sky & Subtle Distant Cape Lighthouse Pulse!
  // Skips 100% of ocean wave, foam, wet-sand, cobble & driftwood ALU on top ~56% of frame.
  // -----------------------------------------------------------------------
  if (midUv.y > horizonY + 0.004) {
    float starMask = smoothstep(0.16, 0.52, dot(albedo, vec3(0.333)));
    vec2 moonMp = vec2((midUv.x - moonX) * aspect, midUv.y - MOON_POS.y);
    float notMoon = smoothstep(0.023, 0.032, length(moonMp));
    float twinkle = mix(1.0, 0.82 + 0.18 * sin(t * 2.5 + hash21(floor(midUv * 220.0)) * 47.0), starMask * notMoon);
    albedo += vec3(0.68, 0.80, 0.96) * moonGlint(moonMp, t);
    vec3 skyCol = albedo * twinkle;
    // Ultra-delicate far-left coastal headland lighthouse warm beacon (slow 6.5s maritime pulse — scale anchor!)
    if (midUv.x < 0.16 && midUv.y < horizonY + 0.08) {
      vec2 lhP = vec2((midUv.x - 0.088) * aspect, midUv.y - (horizonY + 0.034));
      float lhPulse = 0.22 + 0.78 * pow(0.5 + 0.5 * sin(t * 0.95), 7.0);
      float lhDot = exp(-length(lhP) * 580.0) * 1.15 + exp(-length(lhP) * 145.0) * 0.09;
      skyCol += vec3(1.25, 0.84, 0.42) * lhDot * lhPulse;
    }
    return skyCol;
  }

  float mx = midUv.x * aspect;
  vec2 nXY = normMat.rg * 2.0 - 1.0;
  float rough = normMat.b;
  float exposure = normMat.a;
  vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.10))));

  // Curved natural coastal shoreline driven 1:1 by non-periodic state.ocean (uOceanParams)
  float shoreWave = 0.012 * sin(mx * 1.15 - 0.55)
                  + 0.006 * (texture(uNoiseTex, vec2(mx * 0.24, 0.31)).r - 0.5)
                  + 0.003 * sin(mx * 3.8 + t * 0.32);
  float swashY = 0.246 - uOceanParams.x * 0.064 + shoreWave;
  float wetY   = 0.246 - uOceanParams.y * 0.092 + shoreWave;
  float crestE = clamp(uOceanParams.z, 0.0, 1.25);
  float foamE  = clamp(uOceanParams.w, 0.0, 1.20);

  vec3 scene = albedo;
  float waterMask = smoothstep(swashY - 0.003, swashY + 0.004, midUv.y) * invSmooth(horizonY - 0.002, horizonY + 0.003, midUv.y);

  // -----------------------------------------------------------------------
  // BAND 2: Deep Ocean to Approaching Surf (3-Band Wave Normals + Schlick Fresnel + GGX Moon Glitter)
  // -----------------------------------------------------------------------
  if (waterMask > 0.001) {
    float viewDepth = max(horizonY - midUv.y, 0.002);
    float z = 0.20 / (viewDepth + 0.014);
    float nearShore = invSmooth(swashY, horizonY, midUv.y);

    // 3-Band Wave Normals reusing uNoiseTex R (swell), G (gravity chop), A (capillary micro-ripples)
    vec2 uvSwell = vec2(mx * 0.38, z * 0.26 + t * 0.13);
    vec2 uvGrav  = vec2(mx * 1.18 - t * 0.032, z * 0.72 + t * 0.28);
    vec2 uvCap   = vec2(mx * 2.95 + t * 0.055, z * 1.65 + t * 0.52);

    float eS = 0.012;
    float wS0 = texture(uNoiseTex, uvSwell).r;
    float wSx = texture(uNoiseTex, uvSwell + vec2(eS, 0.0)).r - wS0;
    float wSz = texture(uNoiseTex, uvSwell + vec2(0.0, eS)).r - wS0;

    float wG0 = texture(uNoiseTex, uvGrav).g;
    float wGx = texture(uNoiseTex, uvGrav + vec2(eS, 0.0)).g - wG0;
    float wGz = texture(uNoiseTex, uvGrav + vec2(0.0, eS)).g - wG0;

    float wC0 = texture(uNoiseTex, uvCap).a;
    float wCx = texture(uNoiseTex, uvCap + vec2(eS, 0.0)).a - wC0;
    float wCz = texture(uNoiseTex, uvCap + vec2(0.0, eS)).a - wC0;

    float slopeScale = mix(0.55, 1.35, nearShore);
    vec2 wSlope = (vec2(wSx, wSz) * 3.8 + vec2(wGx, wGz) * 2.4 + vec2(wCx, wCz) * 1.3) * slopeScale;
    vec3 Nw = normalize(vec3(wSlope.x, 1.0, wSlope.y));

    // Grazing view vector & Schlick Fresnel (F0 = 0.02)
    vec3 Vw = normalize(vec3((midUv.x - 0.5) * aspect * 0.32, 0.10 + viewDepth * 1.45, -1.0));
    float NdotV = clamp(dot(Nw, Vw), 0.0, 1.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);

    vec3 deepSea = mix(vec3(0.004, 0.012, 0.025), vec3(0.008, 0.020, 0.038), nearShore);
    vec3 skyRefl = mix(vec3(0.014, 0.032, 0.062), vec3(0.005, 0.013, 0.034), clamp(Nw.z * 0.8 + nearShore * 0.7, 0.0, 1.0));
    // Subtle reflected Milky Way sheen across mid-ocean ripples
    float mwRefl = exp(-sq((midUv.x - 0.56 + wSlope.x * 0.25) * 3.4)) * 0.032;
    skyRefl += vec3(0.32, 0.44, 0.68) * mwRefl;

    vec3 waterCol = mix(deepSea, skyRefl, clamp(fresnel * 1.15 + 0.14, 0.0, 0.88));

    // Analytical GGX Silver Moonlight Glitter Path directly beneath the razor crescent moon!
    vec3 Lmoon = normalize(vec3((moonX - midUv.x) * aspect * 0.62, 0.34, 1.0));
    vec3 Hm = normalize(Lmoon + Vw);
    float NdotH = max(dot(Nw, Hm), 0.0);
    float alphaG = mix(0.055, 0.130, nearShore);
    float a2 = alphaG * alphaG;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    float ggx = a2 / (3.14159 * denom * denom + 1e-5);
    float moonAxis = exp(-sq((midUv.x - moonX) * aspect * 4.2));
    float moonGlitter = min(ggx * 0.016, 1.35) * moonAxis * smoothstep(0.0, 0.015, viewDepth);
    waterCol += vec3(0.76, 0.86, 1.0) * moonGlitter;

    // Approaching breaking wave crest roll just behind the shoreline swash
    float dFromSwash = midUv.y - swashY;
    float breakerBand = exp(-sq((dFromSwash - 0.036) / 0.016)) * (0.28 + 0.92 * crestE);
    float breakerTex = texture(uNoiseTex, vec2(mx * 3.2 - t * 0.03, midUv.y * 22.0 + t * 0.32)).b;
    float breakerFoam = breakerBand * smoothstep(0.36, 0.74, breakerTex + crestE * 0.20);
    // Secondary distant swell white-glint line
    float farSwellLine = exp(-sq((dFromSwash - 0.088) / 0.012)) * smoothstep(0.54, 0.84, wS0 * 0.6 + breakerTex * 0.4) * 0.26;
    float seaFoam = clamp(breakerFoam * 0.72 + farSwellLine, 0.0, 0.88);
    vec3 foamShade = vec3(0.36, 0.46, 0.62) + fireLightCol * exp(-abs((midUv.x - fireUv.x) * aspect) * 4.2) * flicker * 0.42;
    waterCol = mix(waterCol, foamShade, seaFoam);

    // Warm campfire (and sea-salt copper teal/violet!) reflection column dancing on near-shore waves
    float fireWaterX = exp(-sq((midUv.x - fireUv.x) * aspect * 4.6));
    float fireWaterY = invSmooth(swashY, horizonY - 0.06, midUv.y);
    float waveGlintF = 0.40 + 0.60 * smoothstep(-0.18, 0.32, wSlope.y * 1.4 + (wC0 - 0.5));
    waterCol += fireLightCol * fireWaterX * fireWaterY * flicker * waveGlintF * 0.56;

    // Horizon atmospheric mist blend for crisp infinite sea edge
    float horMist = invSmooth(0.0, 0.018, viewDepth);
    waterCol = mix(waterCol, vec3(0.016, 0.033, 0.062), horMist * 0.62);

    scene = mix(scene, waterCol, waterMask);
  }

  // -----------------------------------------------------------------------
  // BAND 3 & 4: Wet-Sand Mirror Strip (4-6s delayed, roughness=0.18),
  // Organic Bubble-Lace Swash Foam, Foreground Dark Sand, Cobbles & Driftwood
  // -----------------------------------------------------------------------
  float onBeach = 1.0 - waterMask;
  if (onBeach > 0.001) {
    // Exposed gleaming wet-sand mirror strip between wetY and swashY!
    float wetBand = smoothstep(wetY - 0.007, wetY + 0.011, midUv.y) * invSmooth(swashY - 0.003, swashY + 0.004, midUv.y);
    float wetProg = clamp((midUv.y - wetY) / max(swashY - wetY, 0.010), 0.0, 1.0);
    float wetness = wetBand * (0.48 + 0.52 * smoothstep(0.0, 0.55, wetProg));

    // Darken water-saturated sand & plunge roughness to 0.18 mirror sheen
    vec3 sandAlb = albedo * mix(1.0, 0.38, wetness);
    float sandRough = mix(rough, 0.18, wetness);

    // Normal-mapped campfire lighting on foreground coastal sand + organic cobble AO
    vec2 lightPos = fireUv + vec2(gust * 0.012, 0.026);
    vec3 toLight = vec3((lightPos.x - midUv.x) * aspect, (lightPos.y - midUv.y) * 2.15, 0.22);
    float distSq = dot(toLight.xy, toLight.xy);
    vec3 L = normalize(toLight);
    float NdotL = max(dot(N, L), 0.0);
    float atten = 1.0 / (1.0 + distSq * 7.6);

    float campScale = 0.54;
    vec2 fpMid = vec2((midUv.x - fireUv.x) * aspect, midUv.y - fireUv.y) / campScale;
    float rDist = length(fpMid * vec2(1.0, 2.35));
    float occNoise = fbm3(fpMid * 9.5 + vec2(2.3, 4.1));
    float stoneShadow = 1.0 - 0.34 * smoothstep(0.21, 0.27, rDist) * invSmooth(0.32, 0.50, rDist) * (0.55 + 0.45 * occNoise);

    vec3 warmBounce = fireLightCol * atten * flicker * stoneShadow * (0.34 + 1.18 * NdotL) * exposure;
    // Subtle cool moonlit ambient on dark coastal sand
    vec3 moonAmb = vec3(0.032, 0.048, 0.078) * max(N.y, 0.25);

    // Glossy GGX-like specular on wet sand from campfire (amplifies warm orange & copper-salt teal/violet!)
    vec3 Vsand = vec3(0.0, 0.22, 0.975);
    vec3 Hsand = normalize(L + Vsand);
    float sandSpecPow = mix(9.0, 46.0, wetness);
    float sandSpec = pow(max(dot(N, Hsand), 0.0), sandSpecPow) * mix(0.06, 1.15, wetness);

    vec3 beachCol = sandAlb * (1.0 + moonAmb * 1.4 + warmBounce * 3.15)
                  + fireLightCol * sandSpec * atten * flicker * 2.25;

    // Wet-Sand Thin-Water-Film Mirror Reflections (stars + crescent moon streak + campfire / sea-salt tint!)
    if (wetness > 0.01) {
      float sandRipple = (texture(uNoiseTex, vec2(mx * 4.5, midUv.y * 26.0)).a - 0.5) * 0.22;
      vec3 mirrorSky = vec3(0.024, 0.048, 0.094) * (0.86 + 0.28 * sandRipple);
      // Shimmering vertical silver moon reflection column across the glossy wet sand film
      float moonMirror = exp(-sq((midUv.x - moonX + sandRipple * 0.035) * aspect * 5.2));
      // Vivid foreground campfire & copper-salt teal/violet mirror streak across the wet sand!
      float fireMirror = exp(-sq((midUv.x - fireUv.x + sandRipple * 0.03) * aspect * 3.2))
                       * invSmooth(0.140, 0.255, midUv.y);
      // Crisp 1px pinpoint reflected star/sand-grain glints on glossy wet-sand film (ZERO square blocks!)
      vec2 wsG = vec2(mx * 310.0, midUv.y * 380.0);
      vec2 wsId = floor(wsG);
      vec2 wsF = fract(wsG) - 0.5;
      float wsR = hash21(wsId);
      float wetStar = step(0.986, wsR) * invSmooth(0.0, 0.28, length(wsF)) * (0.45 + 0.55 * sin(t * 3.2 + wsR * 60.0)) * 0.28;
      float filmFresnel = (0.42 + 0.56 * wetness) * (0.82 + 0.18 * (1.0 - sandRough));
      vec3 mirrorCol = mirrorSky + vec3(0.65, 0.80, 1.0) * wetStar
                     + vec3(0.72, 0.84, 1.0) * moonMirror * (0.38 + 0.30 * smoothstep(-0.08, 0.10, sandRipple))
                     + fireLightCol * fireMirror * flicker * (1.28 + 0.65 * uFlameChemMix) * (0.80 + 0.32 * sandRipple);
      beachCol = mix(beachCol, beachCol * 0.68 + mirrorCol * filmFresnel, wetness);
    }

    scene = mix(scene, beachCol, onBeach);
  }

  // Organic Dual-Layer Bubble-Lace Swash Foam straddling swashY (crisp leading edge + receding lace)
  float dSwash = midUv.y - swashY;
  if (dSwash > -0.024 && dSwash < 0.056) {
    float fTex1 = texture(uNoiseTex, vec2(mx * 2.5 + t * 0.015, midUv.y * 18.0 - uOceanParams.x * 1.6)).b;
    float fTex2 = texture(uNoiseTex, vec2(mx * 6.2 - t * 0.022, midUv.y * 38.0 - uOceanParams.x * 2.4)).b;
    // Cellular bubble-lace web: bright ridges with dark translucent water holes
    float laceWeb = smoothstep(0.40, 0.72, fTex1 * 0.60 + fTex2 * 0.40);
    float bubbleHoles = smoothstep(0.60, 0.86, fTex2) * 0.52;
    float lace = clamp(laceWeb - bubbleHoles * (1.0 - smoothstep(-0.002, 0.006, -abs(dSwash))), 0.0, 1.0);

    // Crisp leading whitewater curl right at swash edge + receding lacy sheet behind it
    float leadingLip = exp(-sq(dSwash / 0.0055)) * (0.55 + 0.65 * fTex1) * (0.45 + 0.75 * max(foamE, crestE));
    float surfTrail  = smoothstep(-0.002, 0.004, dSwash) * invSmooth(0.012, 0.052, dSwash) * lace * (0.32 + 0.72 * foamE);
    float sandCling  = smoothstep(-0.018, -0.001, dSwash) * invSmooth(0.000, 0.004, dSwash) * lace * (0.25 + 0.65 * foamE);

    float foamMask = clamp(leadingLip * 0.92 + surfTrail * 0.76 + sandCling * 0.55, 0.0, 0.94);
    if (foamMask > 0.005) {
      float fireFoamProx = exp(-sq((midUv.x - fireUv.x) * aspect * 2.6));
      vec3 foamCol = vec3(0.46, 0.56, 0.72) * (0.78 + 0.22 * fTex2)
                   + fireLightCol * fireFoamProx * flicker * (0.68 + 0.30 * uFlameChemMix);
      scene = mix(scene, foamCol, foamMask);
    }
  }

  // -----------------------------------------------------------------------
  // Foreground Bonfire Warm Halo, Burning Logs, Sun-Bleached Driftwood Pile & Basalt Cobbles
  // -----------------------------------------------------------------------
  if (midUv.y < 0.28) {
    float campScale = 0.54;
    vec2 fp = vec2((fgUv.x - fireUv.x) * aspect, fgUv.y - fireUv.y) / campScale;
    float airGlow = exp(-length(fp * vec2(1.15, 1.55)) * 3.4) * flicker;
    scene += fireLightCol * airGlow * 0.11;

    vec4 logs = renderBurningLogs(fp, t, effFire, emberBoost, flicker, fireLightCol);
    scene = mix(scene, logs.rgb, logs.a);

    // Native WebGL2 Interactive Sun-Bleached Coastal Driftwood Pile (11 logs, woodMode = 2)
    vec4 pile = renderNativeWoodpile(midUv, aspect, vec2(0.200, 0.110), 0.54, 0.0, fireUv, flicker, fireLightCol, 2);
    scene = mix(scene, pile.rgb, pile.a);

    // Foreground 3D normal-mapped dark coastal basalt boulders embedded naturally in beach sand!
    compositeForegroundBoulders(scene, fp, flicker, fireLightCol, false, 11.0);
  }

  return scene;
}
#endif

#if !defined(THEME_ID)
vec3 renderThemeById(int themeId, int slotIdx, vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol) {
  if (themeId == 0) {
    return renderFireplaceDynamic(uv, aspect, t, effFire, emberBoost, gust, fireLightCol, slotIdx);
  } else if (themeId == 1) {
    return renderAuroraDynamic(uv, aspect, t, effFire, emberBoost, gust, fireLightCol, slotIdx);
  }
  return renderBeachDynamic(uv, aspect, t, effFire, emberBoost, gust, fireLightCol, slotIdx);
}
#endif

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float effFire = clamp(uFire + uFlare * 0.44, 0.06, 1.40);

  // Flame light chromaticity blends naturally with chemistry (e.g. copper peacock teal / violet)
  vec3 baseWarm = vec3(1.0, 0.44, 0.10);
  vec3 fireLightCol = mix(baseWarm, uFlameTint, uFlameChemMix * 0.92);

  vec3 col;
#if defined(THEME_ID)
  // Per-theme program variant: exactly ONE inlined theme body per program (was 4 call sites x 3 themes).
  // Theme crossfades are composited by the renderer as two passes with constant-alpha hardware blending,
  // which is mathematically identical to mix(colA, colB, smoothstep(uSlotMix)) on RGBA16F targets.
#if THEME_ID == 0
  col = renderFireplaceDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol, uSlotIdx);
#elif THEME_ID == 1
  col = renderAuroraDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol, uSlotIdx);
#else
  col = renderBeachDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol, uSlotIdx);
#endif
#else
  if (uSlotMix <= 0.001) {
    col = renderThemeById(uThemeA, 0, vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
  } else if (uSlotMix >= 0.999) {
    col = renderThemeById(uThemeB, 1, vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
  } else {
    float m = smoothstep(0.0, 1.0, uSlotMix);
    vec3 colA = renderThemeById(uThemeA, 0, vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
    vec3 colB = renderThemeById(uThemeB, 1, vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
    col = mix(colA, colB, m);
  }
#endif

  outColor = encodeHDR(col, 1.0, uUseFloatHDR == 1);
}
`;

/**
 * Layer 2: Half-Resolution (0.5x / 0.38x) Volumetric Curl-Noise Fire & Smoke FBO
 * Renders multi-layered turbulent flames with physical Blackbody LUT, dark smoke crevices,
 * blue-violet wood-gas root, and flame chemistry tinting in true HDR.
 */
export const FIRE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uNoiseTex;
uniform sampler2D uBlackbodyLUT;

uniform vec2 uRes;
uniform float uTime;
uniform float uFire;
uniform float uFlare;
uniform float uWindGust;
uniform int uThemeA;
uniform int uThemeB;
uniform float uSlotMix;
uniform vec2 uParallax;
uniform vec3 uFlameTint;
uniform float uFlameChemMix;
uniform int uUseFloatHDR;

${COMMON_GLSL}

// Multi-scale Recursive Domain-Warped Wood-Fire Tongue:
// Stage 1: Coarse buoyancy curl (R/G) -> Stage 2: Recursive warped medium flame lobes (B) + fine torn tips (A)
float evalVolumetricTongue(vec2 p, vec2 origin, float width, float height, float t, float seed, float wind) {
  vec2 q = p - origin;
  float yPos = max(q.y, 0.0);
  q.x -= wind * pow(yPos, 1.18) * 0.56;
  if (q.y < -0.04 || q.y > height * 1.50 || abs(q.x) > width * 3.0) return 0.0;

  float h = clamp(q.y / max(height, 0.05), 0.0, 1.40);

  // Stage 1: Coarse buoyancy curl (4-tap fast divergence-free curl -> 3x faster with identical organic sway!)
  vec2 curlPos = vec2(q.x * 2.1 + seed, q.y * 1.8 - t * (1.75 + fract(seed) * 0.55));
  vec2 warp1 = fastCurl2D(curlPos) * (0.042 + 0.18 * pow(h, 1.15));

  // Stage 2: Recursive domain warp calibrated to B-channel (32x32 grid) for cohesive, sculptural wood-fire billows
  vec2 wCoord = vec2(q.x * 0.72 + warp1.x * 0.95 + seed * 0.31, q.y * 0.64 - t * 0.34 + warp1.y * 0.55);
  float medLobe = texture(uNoiseTex, wCoord).b;
  vec2 warp2 = vec2(medLobe - 0.5, texture(uNoiseTex, wCoord + vec2(0.37, 0.61)).b - 0.5) * (0.055 + 0.095 * h);

  // Stage 3: Smooth organic licking flame tips calibrated to A-channel (64x64 grid — zero speckled confetti!)
  float fineLick = texture(uNoiseTex, vec2(q.x * 0.85 + warp2.x * 1.4 - seed * 0.47, q.y * 0.74 - t * 0.48 + warp2.y * 0.95)).a;

  float edgeWarp = warp1.x + warp2.x + (fineLick - 0.5) * 0.056 * h;
  float taper = mix(width, width * 0.08, pow(clamp(h, 0.0, 1.0), 0.76));
  float d = abs(q.x + edgeWarp) / max(taper, 0.007);

  // Velvety turbulent optical density with organic dark smoke crevices & clean tapering tips
  float turb = medLobe * 0.60 + fineLick * 0.40;
  float crevice = smoothstep(0.28, 0.62, abs(medLobe - fineLick) * 1.65);
  float env = invSmooth(0.16, 1.08, d + h * 0.46) * smoothstep(-0.025, 0.035, q.y) * invSmooth(0.76, 1.28, h);
  float wisp = smoothstep(0.20, 0.72, turb + (1.0 - clamp(h, 0.0, 1.0)) * 0.50 - h * 0.22) * (1.0 - crevice * 0.24 * h);

  return env * wisp;
}

// Front charred-log silhouette mask so back flames sit BEHIND the logs while front tongues lick OVER them!
float evalFrontLogOcclusion(vec2 p) {
  float dFrontBase = sdSegment(p, vec2(-0.16, -0.040), vec2(0.17, -0.028)) - 0.036;
  float dFrontCross = sdSegment(p, vec2(-0.07, -0.005), vec2(0.12, 0.024)) - 0.026;
  float d = min(dFrontBase, dFrontCross);
  return invSmooth(-0.005, 0.006, d);
}

vec4 evalFireAt(vec2 uv, float aspect, vec2 fireUv, float fireScale, float wind, float effFire, float t) {
  vec2 fp = vec2((uv.x - fireUv.x) * aspect, uv.y - fireUv.y) / fireScale;
  if (abs(fp.x) > 0.52 || fp.y < -0.10 || fp.y > 0.85) return vec4(0.0);

  float hScale = 0.20 + 0.94 * effFire;
  float wScale = 0.58 + 0.48 * effFire;

  // Back roaring plumes (rise behind the front charred logs)
  float backD = 0.0;
  backD += evalVolumetricTongue(fp, vec2(-0.105 * wScale, 0.006), 0.105 * wScale, 0.30 * hScale, t * 1.04, 1.3, wind) * 0.85;
  backD += evalVolumetricTongue(fp, vec2(-0.025 * wScale, 0.012), 0.125 * wScale, 0.40 * hScale, t * 0.98, 4.7, wind) * 1.08;
  backD += evalVolumetricTongue(fp, vec2( 0.068 * wScale, 0.010), 0.118 * wScale, 0.35 * hScale, t * 1.06, 8.2, wind) * 0.96;
  backD += evalVolumetricTongue(fp, vec2( 0.115 * wScale, 0.002), 0.088 * wScale, 0.25 * hScale, t * 1.12, 15.1, wind) * 0.72;

  // Front charred logs physically occlude the back flame plumes (real 3D wood-fire depth!)
  float logOcc = evalFrontLogOcclusion(fp);
  backD *= (1.0 - logOcc * 0.86);

  // Front sharp licking tongues wrapping AROUND and IN FRONT of the burning logs
  float frontD = 0.0;
  frontD += evalVolumetricTongue(fp, vec2(-0.055 * wScale, -0.012), 0.072 * wScale, 0.24 * hScale, t * 1.18, 12.6, wind) * 0.92;
  frontD += evalVolumetricTongue(fp, vec2( 0.048 * wScale, -0.010), 0.068 * wScale, 0.22 * hScale, t * 1.24, 19.4, wind) * 0.88;
  frontD += evalVolumetricTongue(fp, vec2( 0.002 * wScale, -0.018), 0.062 * wScale, 0.19 * hScale, t * 1.30, 27.9, wind) * 0.78;

  // Flame body: the continuous volume of burning gas the tongues grow out of. Without it the tongues
  // read as separate scraps above a white spot. Analytic (no texture fetch); it leans with the wind
  // and sways, and it is hidden behind the front logs like the back plumes.
  float bodyH = clamp(fp.y / (0.21 * hScale), 0.0, 1.5);
  float bodyX = (fp.x - wind * fp.y * 0.50) / (0.150 * wScale) + 0.22 * sin(t * 3.1 + bodyH * 3.2) * bodyH;
  float body = exp(-bodyX * bodyX * (1.0 + 2.4 * bodyH)) * invSmooth(0.50, 1.25, bodyH) * smoothstep(-0.03, 0.02, fp.y);
  // A fire that has burned down to embers has no gas volume: the body fades out with the fire level.
  body *= (1.0 - logOcc * 0.86) * (0.55 + 0.45 * effFire) * smoothstep(0.10, 0.45, effFire);

  float density = backD * 0.72 + frontD * 0.82 + body * 0.36;
  // Balanced temperature curve: preserves deep molten orange & crimson texture instead of flat white blowout
  float temp = clamp(pow(max(density, 0.0001), 0.92) * (0.56 + 0.34 * effFire), 0.0, 1.0);

  // Sample physical Blackbody LUT with natural HDR peak only in hottest inner core
  vec3 bbCol = texture(uBlackbodyLUT, vec2(temp, 0.5)).rgb;
  float hdrGain = mix(0.80, 1.85, smoothstep(0.45, 0.98, temp)) * (0.82 + 0.32 * effFire);
  vec3 col = bbCol * hdrGain * smoothstep(0.035, 0.17, density);

  // Flame chemistry reaction (Copper sea-salt peacock teal or Potassium violet)
  if (uFlameChemMix > 0.005) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 deepTint = uFlameTint * vec3(0.95, 1.08, 1.12);
    vec3 coreTint = mix(uFlameTint, vec3(0.75, 1.0, 0.98), 0.42);
    vec3 chemCol = mix(deepTint * lum * 1.48, coreTint * lum * 1.18, smoothstep(0.68, 0.98, temp));
    col = mix(col, chemCol, uFlameChemMix * (0.94 - 0.18 * smoothstep(0.78, 1.0, temp)));
  }

  // Very subtle wood-gas blue plasma hugging the very bottom log gap (no pink/magenta tint!)
  float blueRoot = exp(-dot(vec2(fp.x * 6.5 / wScale, (fp.y + 0.004) * 38.0), vec2(fp.x * 6.5 / wScale, (fp.y + 0.004) * 38.0)));
  col += vec3(0.03, 0.18, 0.78) * blueRoot * smoothstep(0.18, 0.65, density) * 0.16;

  // Smooth multi-octave wispy smoke right above flame tips (zero square blocks!)
  float smokeRegion = smoothstep(0.16 * hScale, 0.44 * hScale, fp.y) * invSmooth(0.14 * wScale, 0.32 * wScale, abs(fp.x - wind * fp.y * 0.45));
  float smokeTurb = fbm3(vec2(fp.x * 4.2 - wind * 0.45, fp.y * 3.4 - t * 0.85));
  float smokeAlpha = smokeRegion * smoothstep(0.42, 0.80, smokeTurb) * invSmooth(0.18, 0.55, density) * 0.22;

  return vec4(col, smokeAlpha);
}

vec4 evalFireForTheme(int themeId, vec2 fgUv, float aspect, float effFire, float t) {
#if defined(THEME_ID)
  // Per-theme variant: a single evalFireAt() inline per program (was 4 call sites x 3 themes)
#if THEME_ID == 0
  float indoorWind = uWindGust + 0.032 * sin(t * 1.15);
  return evalFireAt(fgUv, aspect, FIRE_POS_0, 0.78, indoorWind, effFire, t);
#elif THEME_ID == 1
  float arcticWind = 0.24 + 0.12 * sin(t * 0.42) + uWindGust;
  return evalFireAt(fgUv, aspect, FIRE_POS_1, 0.62, arcticWind, effFire, t);
#else
  float beachWind = 0.14 + 0.08 * sin(t * 0.52) + uWindGust;
  return evalFireAt(fgUv, aspect, FIRE_POS_2, 0.54, beachWind, effFire, t);
#endif
#else
  if (themeId == 0) {
    float indoorWind = uWindGust + 0.032 * sin(t * 1.15);
    return evalFireAt(fgUv, aspect, FIRE_POS_0, 0.78, indoorWind, effFire, t);
  } else if (themeId == 1) {
    float arcticWind = 0.24 + 0.12 * sin(t * 0.42) + uWindGust;
    return evalFireAt(fgUv, aspect, FIRE_POS_1, 0.62, arcticWind, effFire, t);
  }
  // Theme 2: Starry Night Beach bonfire (scale 0.54x, gentle coastal night breeze)
  float beachWind = 0.14 + 0.08 * sin(t * 0.52) + uWindGust;
  return evalFireAt(fgUv, aspect, FIRE_POS_2, 0.54, beachWind, effFire, t);
#endif
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float effFire = clamp(uFire + uFlare * 0.44, 0.06, 1.40);
  vec2 fgUv = vUv + uParallax * 0.017;

  vec4 fireRes;
#if defined(THEME_ID)
  fireRes = evalFireForTheme(THEME_ID, fgUv, aspect, effFire, uTime);
#else
  if (uSlotMix <= 0.001) {
    fireRes = evalFireForTheme(uThemeA, fgUv, aspect, effFire, uTime);
  } else if (uSlotMix >= 0.999) {
    fireRes = evalFireForTheme(uThemeB, fgUv, aspect, effFire, uTime);
  } else {
    float m = smoothstep(0.0, 1.0, uSlotMix);
    vec4 fA = evalFireForTheme(uThemeA, fgUv, aspect, effFire, uTime);
    vec4 fB = evalFireForTheme(uThemeB, fgUv, aspect, effFire, uTime);
    fireRes = mix(fA, fB, m);
  }
#endif

  outColor = encodeHDR(fireRes.rgb, fireRes.a, uUseFloatHDR == 1);
}
`;
