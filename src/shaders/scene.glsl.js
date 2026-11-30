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
uniform float uFire;          // 0.25 .. 1.0
uniform float uFlare;         // 0.0 .. 1.0
uniform float uEmberBoost;    // 0.0 .. 1.4
uniform float uWindGust;      // -1.0 .. 1.0
uniform float uThemeMix;      // 0.0 = Alpine Fireplace, 1.0 = Lofoten Aurora
uniform vec2 uParallax;       // -1 .. 1
uniform vec3 uFlameTint;      // chemistry flame tint (e.g. copper peacock teal / violet)
uniform float uFlameChemMix;  // 0 .. 1
uniform float uAuroraSubstorm;// 0.12 .. 1.0 subtle living emerald sky-bounce on snow
uniform int uWoodpileCount;   // 0 .. 4 dynamic upper logs over 3 grounded base logs (total 3..7)
uniform vec3 uWoodpileAnim;   // x = jostle (0..1), y = jostlePhase, z = restockFade (0..1)
uniform float uWoodpileHover; // 0 .. 1 subtle warm firelight rim kiss when hovered
uniform int uUseFloatHDR;     // 1 = RGBA16F, 0 = RGBM fallback

${COMMON_GLSL}

// Convert world uv [-0.03..1.03] back to overscanned FBO uv [0..1]
vec2 toBakedUv(vec2 worldUv) {
  return clamp((worldUv + 0.03) / 1.06, 0.001, 0.999);
}

// ---------- Native WebGL2 Dynamic Woodpile (100% identical PBR FBM bark, end-grain & firelight!) ----------
// Bounding box early-out covers ~2.5% of screen pixels -> ~0ms GPU cost with zero 2D/3D visual mismatch!
vec4 renderNativeWoodpile(
  vec2 uv, float aspect, vec2 pileCenter, float scale, float snowAmount,
  vec2 fireUv, float flicker, vec3 fireLightCol, bool isAurora
) {
  vec2 p = vec2((uv.x - pileCenter.x) * aspect, uv.y - pileCenter.y) / scale;
  if (abs(p.x) > 0.27 || abs(p.y) > 0.21) return vec4(0.0);

  int totalLogs = 3 + clamp(uWoodpileCount, 0, 4);
  float jostle = uWoodpileAnim.x;
  float jPhase = uWoodpileAnim.y;
  float restockFade = clamp(uWoodpileAnim.z, 0.0, 1.0);

  // Live firelight vector toward woodpile
  vec3 toFire = vec3((fireUv.x - uv.x) * aspect, (fireUv.y + 0.06 - uv.y), 0.30);
  float dSq = dot(toFire.xy, toFire.xy);
  vec3 L = normalize(toFire);
  float atten = 1.0 / (1.0 + dSq * (isAurora ? 6.8 : 4.2));
  vec3 ambientCol = isAurora
    ? vec3(0.065, 0.105, 0.155) + vec3(0.03, 0.12, 0.09) * uAuroraSubstorm
    : vec3(0.072, 0.060, 0.064);

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  for (int i = 0; i < 7; i++) {
    if (i >= totalLogs) break;
    float fi = float(i);
    vec2 c;
    vec2 rad;
    float tilt;
    float splitCut;
    if (i == 0)      { c = vec2(-0.092, -0.044); rad = vec2(0.044, 0.038); tilt =  0.14; splitCut = 0.0; }
    else if (i == 1) { c = vec2(-0.004, -0.048); rad = vec2(0.048, 0.040); tilt = -0.08; splitCut = 1.0; }
    else if (i == 2) { c = vec2( 0.088, -0.042); rad = vec2(0.043, 0.039); tilt =  0.22; splitCut = 0.0; }
    else if (i == 3) { c = vec2(-0.056,  0.016); rad = vec2(0.042, 0.036); tilt = -0.18; splitCut = 1.0; }
    else if (i == 4) { c = vec2( 0.036,  0.018); rad = vec2(0.045, 0.037); tilt =  0.12; splitCut = 0.0; }
    else if (i == 5) { c = vec2( 0.104,  0.014); rad = vec2(0.032, 0.029); tilt = -0.25; splitCut = 0.0; }
    else             { c = vec2(-0.008,  0.072); rad = vec2(0.040, 0.034); tilt =  0.09; splitCut = 1.0; }

    bool isTopmost = (i == totalLogs - 1);
    bool isRestocking = isTopmost && (i >= 3) && (restockFade < 0.999);
    float logVis = isRestocking ? restockFade : 1.0;

    // Physical micro-settle jostle when a log is lifted off the stack!
    float jAmt = jostle * (i >= 3 ? (isTopmost ? 0.0055 : 0.0032) : 0.0012);
    vec2 cAnim = c + vec2(sin(jPhase + fi * 1.7) * jAmt, abs(cos(jPhase * 0.8 + fi * 1.1)) * jAmt * 0.55);
    if (isRestocking) cAnim.y += (1.0 - restockFade) * 0.028;
    float tiltAnim = tilt + sin(jPhase + fi * 2.1) * jostle * (i >= 3 ? 0.045 : 0.012);

    vec2 lp = p - cAnim;
    // Fast per-log bounding reject
    if (abs(lp.x) > rad.x * 1.65 || abs(lp.y) > rad.y * 1.65) continue;

    float toneVar = 0.74 + 0.42 * hash21(vec2(fi, 2.31));
    float rowAO = i < 3 ? 0.72 : (i < 6 ? 0.88 : 1.0);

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
      vec3 barkCol = mix(vec3(0.028, 0.019, 0.014), vec3(0.092, 0.058, 0.038), bark) * toneVar * rowAO;
      if (isAurora) barkCol *= vec3(0.55, 0.64, 0.78);
      if (snowAmount > 0.01) {
        float topCap = smoothstep(0.006, 0.036, lp.y) * snowAmount;
        barkCol = mix(barkCol, vec3(0.38, 0.48, 0.58), topCap * 0.82);
      }
      vec2 nXY = normalize(vec2(0.35 + (bark - 0.5) * 0.35, lp.y / max(rad.y, 0.02) * 0.7)) * 0.65;
      vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.12))));
      float NdotL = max(dot(N, L), 0.0);
      vec3 lit = barkCol * (ambientCol + fireLightCol * atten * flicker * (0.28 + 1.35 * NdotL) * (isAurora ? 2.1 : 1.75));
      col = mix(col, lit, m);
      alpha = max(alpha, m);
    }

    // 2) Weathered cut oak end-grain face with organic growth rings, cracks & dark bark collar
    float dFace = length(rlp / rad) - 1.0 + barkJitter * 8.0;
    if (splitCut > 0.5) dFace = max(dFace, -(rlp.y / rad.y + 0.62));
    if (dFace < 0.07) {
      float m = invSmooth(-0.04, 0.07, dFace) * logVis;
      float nd = length(rlp / rad);
      float ang = atan(rlp.y, rlp.x);
      float ring = sin(nd * 18.0 + tNoise(rlp * 26.0 + fi) * 2.8) * 0.5 + 0.5;
      float grain = fbm3(rlp * 34.0 + fi * 3.7);
      float crack = smoothstep(0.91, 0.99, sin(ang * 3.0 + fi * 2.4)) * smoothstep(0.12, 0.85, nd);
      vec3 heartA = vec3(0.115, 0.078, 0.052);
      vec3 heartB = vec3(0.225, 0.158, 0.104);
      vec3 woodCol = mix(heartA, heartB, ring * 0.45 + grain * 0.55) * toneVar;
      woodCol *= (1.0 - 0.52 * crack);

      float barkCollar = smoothstep(0.74, 0.94, nd);
      vec3 darkBark = vec3(0.036, 0.024, 0.017) * (0.75 + 0.5 * grain);
      woodCol = mix(woodCol, darkBark, barkCollar);

      float sideShade = 0.56 + 0.44 * smoothstep(-rad.x * 0.9, rad.x * 0.7, lp.x);
      float vertShade = 0.62 + 0.38 * smoothstep(-rad.y * 0.8, rad.y * 0.6, lp.y);
      woodCol *= sideShade * vertShade * rowAO;
      if (isAurora) woodCol *= vec3(0.55, 0.64, 0.78);

      if (snowAmount > 0.01 && (i >= 3 || totalLogs <= 3)) {
        float topDust = smoothstep(rad.y * 0.42, rad.y * 0.92, lp.y) * snowAmount;
        woodCol = mix(woodCol, vec3(0.32, 0.42, 0.52), topDust * 0.55);
      }

      vec2 nXY = normalize(rlp / rad + vec2(0.0001)) * (0.28 + 0.40 * barkCollar) + vec2(0.22, 0.05);
      vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.12))));
      float NdotL = max(dot(N, L), 0.0);
      float expGain = mix(0.45, 0.76, sideShade) * (isAurora ? 2.45 : 2.15);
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

  // Soft snow-drift lap over bottom edge of outdoor Arctic pile
  if (isAurora && alpha > 0.01) {
    float snowLap = invSmooth(0.052, 0.082, uv.y + (tNoise(vec2(uv.x * aspect * 8.0, 1.5)) - 0.5) * 0.014);
    alpha *= (1.0 - snowLap * 0.78);
  }
  return vec4(col, alpha);
}

// ---------- Realistic 3D-Shaded Charred Logs & Deep Chunky Ember Bed ----------
vec4 renderBurningLogs(vec2 p, float t, float effFire, float emberBoost, float flicker, vec3 fireLightCol) {
  if (abs(p.x) > 0.34 || p.y < -0.10 || p.y > 0.17) return vec4(0.0);

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // Deep chunky charcoal & glowing red-hot ember bed with feathered cooled-ash outer rim
  float cMed = texture(uNoiseTex, p * 2.2 + vec2(0.0, t * 0.015)).b;
  float cFine = texture(uNoiseTex, p * 4.5).a;
  float ashJitter = (cMed - 0.5) * 0.042;
  float ashD = length(vec2(p.x * 0.90, (p.y + 0.030) * 3.45)) - 0.195 + ashJitter;
  if (ashD < 0.045) {
    float ashM = invSmooth(-0.032, 0.045, ashD);
    // Keep glowing red-orange coals nestled INSIDE the woodpile; outer/lower skirt cools to dark matte ash
    float emberCoreMask = invSmooth(-0.088, -0.012, ashD) * smoothstep(-0.048, -0.016, p.y);
    float coal = cMed * 0.65 + cFine * 0.35;
    float hotCoal = smoothstep(0.42, 0.74, coal) * emberCoreMask;
    float coreHot = smoothstep(0.66, 0.88, coal) * emberCoreMask * clamp(emberBoost * 0.85 + effFire * 0.42, 0.0, 1.3);
    float pulse = 0.78 + 0.22 * sin(t * 2.2 + p.x * 11.0 + cMed * 4.0);
    vec3 darkAsh = mix(vec3(0.010, 0.008, 0.008), vec3(0.034, 0.024, 0.021), cFine);
    vec3 emberRed = fireLightCol * vec3(1.15, 0.55, 0.25) * 1.50 * (0.65 + 0.85 * effFire + emberBoost * 1.1) * pulse;
    vec3 ashCol = mix(darkAsh, emberRed, hotCoal);
    ashCol += vec3(1.45, 0.72, 0.20) * coreHot * 0.68;
    col = mix(col, ashCol, ashM);
    alpha = max(alpha, ashM * mix(0.68, 1.0, emberCoreMask));
  }

  // 4 stacked/crossed charred wood logs with cylindrical 3D shading & subtle deep-red glowing fissures
  for (int i = 0; i < 4; i++) {
    vec2 a, b;
    float r;
    if (i == 0) { a = vec2(-0.20, -0.022); b = vec2(0.14, 0.056); r = 0.033; }
    else if (i == 1) { a = vec2(0.20, -0.018); b = vec2(-0.13, 0.062); r = 0.031; }
    else if (i == 2) { a = vec2(-0.16, -0.040); b = vec2(0.17, -0.028); r = 0.036; }
    else { a = vec2(-0.07, -0.005); b = vec2(0.12, 0.024); r = 0.026; }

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

// Aurora is rendered into dedicated Half-Rate 0.5x FBO (aurora.glsl.js) and sampled via uAuroraTex!

// =========================================================================
// THEME 0 DYNAMIC PASS: Alpine Fireplace
// =========================================================================
vec3 renderFireplaceDynamic(vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol) {
  float flicker = fireFlicker(t, effFire);
  vec2 fireUv = vec2(0.50, 0.245);
  vec2 midUv = uv + uParallax * 0.012;
  vec2 fgUv = uv + uParallax * 0.017;

  // Subtle upward heat shimmer only directly above the hearth fire
  vec2 fp = vec2((fgUv.x - fireUv.x) * aspect, fgUv.y - fireUv.y) / 0.88;
  float heatMask = exp(-dot(vec2(fp.x * 3.0, (fp.y - 0.24) * 3.4), vec2(fp.x * 3.0, (fp.y - 0.24) * 3.4)));
  vec2 shimmer = (tNoise2(vec2(midUv.x * 16.0, midUv.y * 14.0 - t * 4.0)) - 0.5) * 0.007 * heatMask * effFire;

  vec2 sampleUv = toBakedUv(midUv + shimmer);
  vec4 albedoGloss = texture(uBackdropAlbedo0, sampleUv);
  vec4 normMat = texture(uBackdropNormal0, sampleUv);

  vec3 albedo = albedoGloss.rgb;
  float gloss = albedoGloss.a;
  vec2 nXY = normMat.rg * 2.0 - 1.0;
  float rough = normMat.b;
  float exposure = normMat.a;
  vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.08))));

  // =======================================================================
  // Dual-Point Physically-Based Firelight + Dynamic Grate Cast Shadows!
  //   Light A: Deep Ember Bed steady crimson-amber radiance
  //   Light B: Agile dancing flame plume sweeping highlights across Sobel brick & stone normals
  // =======================================================================
  vec2 emberPos = fireUv + vec2(0.0, -0.015);
  vec2 flamePos = fireUv + vec2(sin(t * 5.1) * 0.015 + cos(t * 9.3) * 0.007 + gust * 0.025, 0.072 + effFire * 0.042 + sin(t * 7.8) * 0.010);

  vec3 toEmber = vec3((emberPos.x - midUv.x) * aspect, emberPos.y - midUv.y, 0.28);
  vec3 toFlame = vec3((flamePos.x - midUv.x) * aspect, flamePos.y - midUv.y, 0.32);
  float dSqE = dot(toEmber.xy, toEmber.xy);
  float dSqF = dot(toFlame.xy, toFlame.xy);

  vec3 Le = normalize(toEmber);
  vec3 Lf = normalize(toFlame);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 Hf = normalize(Lf + V);

  float attenE = (1.0 / (1.0 + dSqE * 5.6)) * (0.72 + 0.45 * emberBoost);
  float attenF = (1.0 / (1.0 + dSqF * 4.2)) * 0.88 + (1.0 / (1.0 + dSqF * 1.25)) * 0.24;

  float NdotE = max(dot(N, Le), 0.0);
  float NdotF = max(dot(N, Lf), 0.0);
  float specPow = mix(48.0, 7.0, rough);
  float spec = pow(max(dot(N, Hf), 0.0), specPow) * gloss * 0.78;

  // Dynamic Cast-Iron Grate Bar Shadows projected forward onto the perspective flagstone floor!
  float grateShadow = 1.0;
  if (midUv.y < 0.195) {
    float floorDist = max(0.205 - midUv.y, 0.005);
    // Project fragment back along ray from dancing flame light to grate plane (y ≈ 0.215)
    float rayX = (midUv.x - flamePos.x) * aspect * (0.045 / (floorDist + 0.045)) + (flamePos.x - 0.50) * aspect * 0.5;
    if (abs(rayX) < 0.23) {
      float barPat = abs(fract((rayX + 0.24) * 10.5) - 0.5);
      // Soft penumbra widens with distance from the grate
      float penumbra = 0.05 + floorDist * 0.85;
      float barOcc = invSmooth(0.04, 0.04 + penumbra, barPat);
      float fade = smoothstep(0.01, 0.05, floorDist) * invSmooth(0.14, 0.20, floorDist);
      grateShadow = 1.0 - 0.46 * barOcc * fade;
    }
  }

  // Mantle casts realistic shadow above uv.y = 0.61
  float mantleShadow = 1.0 - 0.48 * smoothstep(0.60, 0.66, midUv.y) * invSmooth(0.50, 0.62, abs((midUv.x - 0.50) * aspect));

  // Hearth inner walls receive stronger direct radiance
  vec2 hp = vec2((midUv.x - 0.50) * aspect, midUv.y - 0.20);
  float archTop = 0.305 + 0.038 * cos(clamp(hp.x / 0.295, -1.0, 1.0) * 1.5707);
  float hearthMask = invSmooth(0.288, 0.300, abs(hp.x)) * smoothstep(-0.015, 0.0, hp.y) * invSmooth(archTop - 0.008, archTop + 0.004, hp.y);
  float hearthBoost = mix(1.0, 2.25, hearthMask);

  vec3 emberCol = fireLightCol * vec3(1.12, 0.62, 0.38);
  vec3 flameCol = fireLightCol * vec3(1.04, 1.18, 1.08);
  vec3 ambient = vec3(0.068, 0.058, 0.064);

  vec3 directE = emberCol * attenE * (0.25 + 1.15 * NdotE) * (0.85 + 0.15 * flicker);
  vec3 directF = flameCol * attenF * flicker * (0.24 + 1.42 * NdotF) * grateShadow;
  vec3 totalDirect = (directE * 0.58 + directF * 0.92) * hearthBoost * mantleShadow * exposure;

  vec3 scene = albedo * (ambient + totalDirect * 2.20) + flameCol * spec * attenF * flicker * grateShadow * exposure * 1.55;

  // Subtle warm atmospheric bounce inside hearth + delicate Mie-like volumetric room light spill
  float distFlame = length(toFlame.xy);
  scene += fireLightCol * exp(-distFlame * 3.1) * flicker * (0.11 + 0.13 * hearthMask);
  float roomSpill = exp(-distFlame * 1.55) * smoothstep(-0.04, 0.44, midUv.y) * (1.0 - hearthMask * 0.55);
  scene += fireLightCol * vec3(1.0, 0.72, 0.46) * roomSpill * flicker * 0.046;

  // Flickering brass candlestick micro-flame + warm normal-mapped bounce on left brick wall & painting!
  vec2 cFlamePos = vec2(0.50 - 0.345 / aspect, 0.20 + 0.524);
  vec2 cfP = vec2((midUv.x - cFlamePos.x) * aspect, midUv.y - cFlamePos.y);
  float cSway = sin(t * 5.6) * 0.0018;
  float cDist = length(vec2((cfP.x - cSway) * 2.4, cfP.y - 0.010));
  float cFlick = 0.88 + 0.12 * sin(t * 11.3 + 0.7);
  float cCore = invSmooth(0.0, 0.013, cDist) * smoothstep(-0.004, 0.004, cfP.y);
  float cHalo = exp(-length(cfP) * 11.5) * cFlick;
  vec3 toCandle = normalize(vec3(-cfP.x, -cfP.y, 0.12));
  float cBounce = max(dot(N, toCandle), 0.0) * exp(-length(cfP) * 5.2) * cFlick;
  scene += albedo * vec3(1.0, 0.55, 0.18) * cBounce * 1.25;
  scene += vec3(1.0, 0.52, 0.16) * cHalo * 0.36 + vec3(2.2, 1.65, 0.75) * cCore * cFlick;

  // Rising delicate dark smoke inside upper hearth cavity
  if (hearthMask > 0.01 && fp.y > 0.14) {
    float smk = fbm3(vec2(fp.x * 5.2 - gust * 0.35, fp.y * 4.2 - t * 0.55));
    float smkM = smoothstep(0.14, 0.38, fp.y) * invSmooth(0.24, 0.34, abs(fp.x)) * hearthMask;
    scene = mix(scene, vec3(0.025, 0.018, 0.015) * (0.5 + 0.5 * flicker), smk * smkM * 0.38);
  }

  // Burning charred logs & glowing ember bed
  vec4 logs = renderBurningLogs(fp, t, effFire, emberBoost, flicker, fireLightCol);
  scene = mix(scene, logs.rgb, logs.a);

  // Native WebGL2 Interactive Stacked Woodpile (bottom-left cradle: 3 base + 0..4 dynamic upper logs)
  vec4 pile = renderNativeWoodpile(midUv, aspect, vec2(0.165, 0.138), 0.84, 0.0, fireUv, flicker, fireLightCol, false);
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

// =========================================================================
// THEME 1 DYNAMIC PASS: Lofoten Arctic Fjord
// =========================================================================
vec3 renderAuroraDynamic(vec2 uv, float aspect, float t, float effFire, float emberBoost, float gust, vec3 fireLightCol) {
  float flicker = fireFlicker(t, effFire);
  vec2 fireUv = vec2(0.54, 0.132);
  vec2 skyUv = uv + uParallax * 0.005;
  vec2 midUv = uv + uParallax * 0.011;
  vec2 fgUv = uv + uParallax * 0.016;
  float dither = ignDither(gl_FragCoord.xy);

  vec2 sampleUv = toBakedUv(midUv);
  vec4 albedoGloss = texture(uBackdropAlbedo1, sampleUv);
  vec4 normMat = texture(uBackdropNormal1, sampleUv);

  vec3 albedo = albedoGloss.rgb;
  float gloss = albedoGloss.a;
  vec2 nXY = normMat.rg * 2.0 - 1.0;
  float rough = normMat.b;
  float exposure = normMat.a;
  vec3 N = normalize(vec3(nXY, sqrt(max(1.0 - dot(nXY, nXY), 0.10))));

  float mx = midUv.x * aspect;
  float lakeTop = 0.278;
  float shoreH = 0.194 + 0.011 * sin(mx * 2.6 + 0.4) + 0.006 * tNoise(vec2(mx * 6.5, 2.1));

  // Analytical mountain silhouette check with fast vertical band early-out (skips 8 noise taps on ~75% of screen!)
  float isSky;
  if (midUv.y > 0.50) {
    isSky = 1.0;
  } else if (midUv.y < 0.24) {
    isSky = 0.0;
  } else {
    float valleyDip = 1.0 - 0.38 * exp(-pow((midUv.x - 0.48) * 3.1, 2.0));
    float farPeak = 0.280 + (0.145 * ridgedFbm(vec2(mx * 1.25 + 0.8, 0.5)) + 0.024 * sin(mx * 1.7)) * valleyDip;
    float nearPeak = 0.258 + (0.135 * ridgedFbm(vec2(mx * 1.85 - 2.3, 1.9)) + 0.020 * cos(mx * 2.5)) * (0.72 + 0.45 * abs(midUv.x - 0.48));
    float mtnTop = max(farPeak, nearPeak);
    isSky = smoothstep(mtnTop - 0.003, mtnTop + 0.003, midUv.y);
  }

  vec3 scene = albedo;

  // 1. Sample Half-Rate Dual-Curtain Volumetric Aurora FBO (0 raymarch cost here!)
  if (isSky > 0.001) {
    vec4 aurRaw = texture(uAuroraTex, clamp(uv, 0.001, 0.999));
    vec3 aurRgb = decodeHDR(aurRaw.rgb, uUseFloatHDR == 1);
    float starMask = smoothstep(0.18, 0.52, dot(scene, vec3(0.333)));
    float twinkle = mix(1.0, 0.78 + 0.22 * sin(t * 2.8 + hash21(floor(midUv * 180.0)) * 45.0), starMask);
    scene = scene * twinkle * (1.0 - clamp(aurRaw.a * 0.24, 0.0, 0.38)) + aurRgb * isSky;
  }

  // 2. Calm Fjord Lake animated ripples + Shared Mirrored Aurora Reflection (0 duplicate raymarching!)
  float lakeMask = invSmooth(lakeTop - 0.0025, lakeTop + 0.0025, midUv.y)
                 * smoothstep(shoreH - 0.003, shoreH + 0.003, midUv.y) * smoothstep(0.60, 0.85, gloss);
  if (lakeMask > 0.001) {
    float r1 = (texture(uNoiseTex, vec2(mx * 1.4, midUv.y * 8.5 + t * 0.08)).b - 0.5);
    float r2 = (texture(uNoiseTex, vec2(mx * 3.1 - t * 0.05, midUv.y * 16.0 - t * 0.11)).a - 0.5);
    vec2 rippleOff = vec2(r1 * 0.018 + r2 * 0.008, r1 * 0.042 + r2 * 0.022);
    // Vertically mirror sky aurora across lakeTop into the calm fjord water
    vec2 reflUv = clamp(vec2(uv.x + rippleOff.x, lakeTop + (lakeTop - midUv.y) * 3.8 + 0.06 + rippleOff.y), 0.002, 0.998);
    vec3 aurRefl = decodeHDR(texture(uAuroraTex, reflUv).rgb, uUseFloatHDR == 1);
    float fresnel = mix(0.36, 0.64, invSmooth(shoreH, lakeTop, midUv.y));
    vec3 waterCol = scene + aurRefl * fresnel;

    // Shimmering campfire reflection column on dark fjord water
    float fireRefl = exp(-abs((midUv.x - fireUv.x) * aspect) * 6.2) * invSmooth(shoreH, lakeTop, midUv.y);
    float waveGlint = 0.42 + 0.58 * sin(midUv.y * 165.0 - t * 4.0 + rippleOff.y * 55.0);
    waterCol += fireLightCol * fireRefl * flicker * waveGlint * 0.64;
    scene = mix(scene, waterCol, lakeMask);
  }

  // 3. Distant Norwegian Red Rorbuer warm amber window pinpoints (crisp scale anchor!)
  for (int c = 0; c < 2; c++) {
    vec2 winPos = c == 0 ? vec2(0.742, lakeTop + 0.0085) : vec2(0.768, lakeTop + 0.0062);
    vec2 wp = vec2((midUv.x - winPos.x) * aspect, midUv.y - winPos.y);
    float winGlow = exp(-length(wp) * 340.0) * 1.45 + exp(-length(wp) * 95.0) * 0.14;
    float warmPulse = 0.95 + 0.05 * sin(t * 1.6 + float(c) * 2.1);
    scene += vec3(1.35, 0.72, 0.22) * winGlow * warmPulse;
  }

  // 4. Foreground Snowy Shore normal-mapped campfire light + radial stone cast shadows
  if (exposure > 0.01) {
    vec2 lightPos = fireUv + vec2(gust * 0.012, 0.028);
    vec3 toLight = vec3((lightPos.x - midUv.x) * aspect, (lightPos.y - midUv.y) * 2.15, 0.22);
    float distSq = dot(toLight.xy, toLight.xy);
    vec3 L = normalize(toLight);
    float NdotL = max(dot(N, L), 0.0);
    float atten = 1.0 / (1.0 + distSq * 7.8);

    // Radial cast shadows behind the campfire ring stones onto surrounding snow
    float campScale = 0.62;
    vec2 fpMid = vec2((midUv.x - fireUv.x) * aspect, midUv.y - fireUv.y) / campScale;
    float rDist = length(fpMid * vec2(1.0, 2.2));
    float stoneShadow = 1.0;
    if (rDist > 0.20 && rDist < 0.62) {
      float fragAng = atan(fpMid.y * 2.6, fpMid.x);
      for (int i = 0; i < 8; i++) {
        float stAng = -3.08 + float(i) * 0.445;
        float dAng = abs(atan(sin(fragAng - stAng), cos(fragAng - stAng)));
        float sh = invSmooth(0.08, 0.19, dAng) * smoothstep(0.20, 0.26, rDist) * invSmooth(0.45, 0.62, rDist);
        stoneShadow *= (1.0 - 0.58 * sh);
      }
    }

    vec3 warmBounce = fireLightCol * atten * flicker * stoneShadow * (0.35 + 1.15 * NdotL) * exposure;
    // Subtle living aurora emerald-teal sky-bounce breathing gently across the snowdrifts!
    vec3 auroraSkyBounce = vec3(0.08, 0.36, 0.28) * (0.14 + 0.28 * uAuroraSubstorm) * max(N.y, 0.25) * (1.0 - atten * 0.7);
    // Razor-sharp 1px diamond micro snow-crystal sparkle strictly on snowy shore (no square blocks!)
    float onSnow = invSmooth(shoreH - 0.008, shoreH + 0.002, midUv.y);
    vec2 spGrid = vec2(mx * 340.0, midUv.y * 420.0);
    vec2 spId = floor(spGrid);
    vec2 spF = fract(spGrid) - 0.5;
    float spRnd = hash21(spId);
    float spDot = step(0.986, spRnd) * invSmooth(0.0, 0.32, length(spF));
    float microSpec = spDot * (0.45 + 0.55 * sin(t * 4.2 + spRnd * 80.0)) * onSnow;
    scene += albedo * (warmBounce * 3.1 + auroraSkyBounce * onSnow) + fireLightCol * microSpec * atten * flicker * 1.15;
  }

  // 5. Campfire atmospheric warm halo, burning charred logs & 3D FOREGROUND stone ring!
  float campScale = 0.62;
  vec2 fp = vec2((fgUv.x - fireUv.x) * aspect, fgUv.y - fireUv.y) / campScale;
  float airGlow = exp(-length(fp * vec2(1.15, 1.55)) * 3.4) * flicker;
  scene += fireLightCol * airGlow * 0.12;

  vec4 logs = renderBurningLogs(fp, t, effFire, emberBoost, flicker, fireLightCol);
  scene = mix(scene, logs.rgb, logs.a);

  // Native WebGL2 Interactive Outdoor Arctic Woodpile (3 base + 0..4 dynamic upper logs with live snow/firelight)
  vec4 pile = renderNativeWoodpile(midUv, aspect, vec2(0.22, 0.112), 0.56, 0.78, fireUv, flicker, fireLightCol, true);
  scene = mix(scene, pile.rgb, pile.a);

  // Foreground semicircle of river stones rendered IN FRONT of the burning logs so the fire sits INSIDE the stone pit!
  if (length(fp) < 0.38 && fp.y < 0.04) {
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float ang = -3.02 + fi * 0.425; // Front semicircle
      vec2 sc = vec2(cos(ang) * 0.240, sin(ang) * 0.068 - 0.022);
      vec2 sp = fp - sc;
      float rJit = 0.036 + 0.011 * hash21(vec2(fi, 2.7));
      float rockBump = (tNoise(sp * 22.0 + fi * 4.3) - 0.5) * 0.010;
      float rdStone = length(sp * vec2(0.80, 1.34)) - rJit + rockBump;
      if (rdStone < 0.007) {
        float sm = invSmooth(-0.004, 0.007, rdStone);
        float rTex = fbm3(sp * 24.0 + fi * 3.1);
        // Dark Arctic cold shadow on outer front face + crisp warm orange firelight rim along top/inner lip!
        vec3 coldRock = mix(vec3(0.010, 0.018, 0.032), vec3(0.030, 0.044, 0.064), rTex);
        float topRim = smoothstep(-rJit * 0.15, rJit * 0.72, sp.y) * smoothstep(-0.02, 0.04, -sp.y + rJit);
        float innerRim = smoothstep(0.0, 0.025, dot(normalize(-sc), normalize(sp + vec2(0.0001))));
        float contactAO = smoothstep(-rJit * 0.95, -rJit * 0.1, sp.y);
        vec3 stoneCol = coldRock * (0.35 + 0.65 * contactAO);
        stoneCol += fireLightCol * (0.36 * topRim + 0.22 * innerRim) * flicker * (0.55 + 0.45 * rTex);
        scene = mix(scene, stoneCol, sm);
      }
    }
  }

  return scene;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float effFire = clamp(uFire + uFlare * 0.44, 0.25, 1.40);

  // Flame light chromaticity blends naturally with chemistry (e.g. copper peacock teal / violet)
  vec3 baseWarm = vec3(1.0, 0.44, 0.10);
  vec3 fireLightCol = mix(baseWarm, uFlameTint, uFlameChemMix * 0.78);

  vec3 col;
  if (uThemeMix <= 0.001) {
    col = renderFireplaceDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
  } else if (uThemeMix >= 0.999) {
    col = renderAuroraDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
  } else {
    float m = smoothstep(0.0, 1.0, uThemeMix);
    vec3 colA = renderFireplaceDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
    vec3 colB = renderAuroraDynamic(vUv, aspect, uTime, effFire, uEmberBoost, uWindGust, fireLightCol);
    col = mix(colA, colB, m);
  }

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
uniform float uThemeMix;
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

  // Velvety turbulent optical density with organic dark crevices & clean tapering tips
  float turb = medLobe * 0.60 + fineLick * 0.40;
  float env = invSmooth(0.16, 1.08, d + h * 0.46) * smoothstep(-0.025, 0.035, q.y) * invSmooth(0.76, 1.28, h);
  float wisp = smoothstep(0.24, 0.76, turb + (1.0 - clamp(h, 0.0, 1.0)) * 0.50 - h * 0.22);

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

  float hScale = 0.50 + 0.72 * effFire;
  float wScale = 0.76 + 0.34 * effFire;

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

  float density = backD * 0.72 + frontD * 0.82;
  // Balanced temperature curve: preserves deep molten orange & crimson texture instead of flat white blowout
  float temp = clamp(pow(max(density, 0.0001), 0.92) * (0.56 + 0.34 * effFire), 0.0, 1.0);

  // Sample physical Blackbody LUT with natural HDR peak only in hottest inner core
  vec3 bbCol = texture(uBlackbodyLUT, vec2(temp, 0.5)).rgb;
  float hdrGain = mix(0.75, 2.05, smoothstep(0.45, 0.98, temp)) * (0.82 + 0.32 * effFire);
  vec3 col = bbCol * hdrGain * smoothstep(0.035, 0.17, density);

  // Flame chemistry reaction (Copper sea-salt peacock teal or Potassium violet)
  if (uFlameChemMix > 0.005) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 chemCol = mix(uFlameTint * lum * 1.32, vec3(0.84, 1.0, 0.96) * lum * 1.08, smoothstep(0.72, 0.98, temp));
    col = mix(col, chemCol, uFlameChemMix * (0.88 - 0.25 * smoothstep(0.75, 1.0, temp)));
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

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float effFire = clamp(uFire + uFlare * 0.44, 0.25, 1.40);
  vec2 fgUv = vUv + uParallax * 0.017;

  float indoorWind = uWindGust + 0.032 * sin(uTime * 1.15);
  float outdoorWind = 0.24 + 0.12 * sin(uTime * 0.42) + uWindGust;

  vec4 fireRes;
  if (uThemeMix <= 0.001) {
    fireRes = evalFireAt(fgUv, aspect, vec2(0.50, 0.245), 0.88, indoorWind, effFire, uTime);
  } else if (uThemeMix >= 0.999) {
    fireRes = evalFireAt(fgUv, aspect, vec2(0.54, 0.132), 0.62, outdoorWind, effFire, uTime);
  } else {
    float m = smoothstep(0.0, 1.0, uThemeMix);
    vec4 fA = evalFireAt(fgUv, aspect, vec2(0.50, 0.245), 0.88, indoorWind, effFire, uTime);
    vec4 fB = evalFireAt(fgUv, aspect, vec2(0.54, 0.132), 0.62, outdoorWind, effFire, uTime);
    fireRes = mix(fA, fB, m);
  }

  outColor = encodeHDR(fireRes.rgb, fireRes.a, uUseFloatHDR == 1);
}
`;
