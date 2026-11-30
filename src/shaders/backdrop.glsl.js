import { COMMON_GLSL } from './common.glsl.js';

/**
 * Layer 0: MRT Static Backdrop Baker (1.0x max 1920x1080, 3% overscan)
 * Outputs:
 *   location 0 (outAlbedo):    rgb = linear Albedo with baked AO, a = specular / glossiness (0..1)
 *   location 1 (outNormalMat): rg  = tangent normal XY * 0.5 + 0.5, b = roughness (0..1), a = firelight exposure (0..1)
 *
 * Strictly continuous physical channels (no discrete enum IDs in LINEAR textures).
 */
export const BACKDROP_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
layout(location = 0) out vec4 outAlbedo;
layout(location = 1) out vec4 outNormalMat;

uniform sampler2D uNoiseTex;
uniform sampler2D uBrickAlb;
uniform sampler2D uBrickNor;
uniform sampler2D uMarbleAlb;
uniform sampler2D uMarbleNor;
uniform sampler2D uStoneAlb;
uniform sampler2D uStoneNor;
uniform sampler2D uWoodAlb;
uniform sampler2D uWoodNor;
uniform vec2 uRes;
uniform int uTheme; // 0 = Alpine Fireplace, 1 = Lofoten Aurora Fjord

${COMMON_GLSL}

// ---------- Natural Rustic Stacked Firewood Pile (organic split/oval logs + optional iron rack) ----------
float blendWoodpile(
  vec2 uv, float aspect, vec2 pileCenter, float scale, float snowAmount, bool withIronRack,
  inout vec3 albedo, inout vec2 normalXY, inout float rough, inout float gloss, inout float exposure
) {
  vec2 p = vec2((uv.x - pileCenter.x) * aspect, uv.y - pileCenter.y) / scale;
  if (abs(p.x) > 0.36 || abs(p.y) > 0.24) return 0.0;

  // Grounding contact AO + soft directional cast shadow extending left (away from fire)
  float contactSh = invSmooth(0.025, 0.19, length(vec2((p.x + 0.015) * 0.88, (p.y + 0.088) * 3.4)));
  float castSh = invSmooth(0.05, 0.30, length(vec2((p.x + 0.105) * 0.78, (p.y + 0.075) * 2.8)));
  float shadowAmt = clamp(contactSh * 0.64 + castSh * 0.26, 0.0, 0.76);
  albedo *= (1.0 - shadowAmt);
  exposure *= (1.0 - contactSh * 0.42);

  float logMask = 0.0;

  // Optional minimalist matte wrought-iron U-cradle back bar (indoor fireplace)
  if (withIronRack) {
    float rackBack = sdRoundBox(p - vec2(0.0, 0.015), vec2(0.155, 0.095), 0.012);
    float rackHollow = sdRoundBox(p - vec2(0.0, 0.032), vec2(0.141, 0.098), 0.008);
    float rackD = max(rackBack, -rackHollow);
    float legL = sdSegment(p, vec2(-0.142, -0.078), vec2(-0.152, -0.102)) - 0.007;
    float legR = sdSegment(p, vec2( 0.142, -0.078), vec2( 0.152, -0.102)) - 0.007;
    float ironD = min(rackD, min(legL, legR));
    float ironM = invSmooth(-0.002, 0.003, ironD);
    if (ironM > 0.001) {
      albedo = mix(albedo, vec3(0.012, 0.012, 0.014), ironM);
      normalXY = mix(normalXY, vec2(0.45, 0.25), ironM);
      rough = mix(rough, 0.46, ironM);
      gloss = mix(gloss, 0.24, ironM);
      exposure = mix(exposure, 0.55, ironM);
      logMask = max(logMask, ironM);
    }
  }

  // 7 organically varied rustic logs (back-to-front, subtle inward perspective, irregular bark & split flats)
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 c;
    vec2 rad;
    float tilt;
    float splitCut; // >0 flattens one side like a hand-split half-log
    if (i == 0)      { c = vec2(-0.092, -0.044); rad = vec2(0.044, 0.038); tilt =  0.14; splitCut = 0.0; }
    else if (i == 1) { c = vec2(-0.004, -0.048); rad = vec2(0.048, 0.040); tilt = -0.08; splitCut = 1.0; }
    else if (i == 2) { c = vec2( 0.088, -0.042); rad = vec2(0.043, 0.039); tilt =  0.22; splitCut = 0.0; }
    else if (i == 3) { c = vec2(-0.056,  0.016); rad = vec2(0.042, 0.036); tilt = -0.18; splitCut = 1.0; }
    else if (i == 4) { c = vec2( 0.036,  0.018); rad = vec2(0.045, 0.037); tilt =  0.12; splitCut = 0.0; }
    else if (i == 5) { c = vec2( 0.104,  0.014); rad = vec2(0.032, 0.029); tilt = -0.25; splitCut = 0.0; }
    else             { c = vec2(-0.008,  0.072); rad = vec2(0.040, 0.034); tilt =  0.09; splitCut = 1.0; }

    float toneVar = 0.74 + 0.42 * hash21(vec2(fi, 2.31));
    float rowAO = i < 3 ? 0.72 : (i < 6 ? 0.88 : 1.0);

    // Subtle dark bark rim receding gently into depth (natural straight-on 1-point perspective!)
    vec2 lp = p - c;
    float cs = cos(tilt), sn = sin(tilt);
    vec2 rlp = vec2(cs * lp.x - sn * lp.y, sn * lp.x + cs * lp.y);

    // Subtle recessed bark depth slightly up-right (converging naturally toward hearth center)
    vec2 backOff = vec2(0.016, 0.014);
    vec2 blp = rlp - backOff;
    float barkJitter = (tNoise(vec2(atan(rlp.y, rlp.x) * 3.5 + fi * 2.7, fi * 1.9)) - 0.5) * 0.007;

    float dBack = length(blp / rad) - 1.02 + barkJitter * 8.0;
    if (splitCut > 0.5) dBack = max(dBack, -(blp.y / rad.y + 0.62));
    if (dBack < 0.08) {
      float m = invSmooth(-0.04, 0.08, dBack);
      float bark = fbm3(p * vec2(26.0, 48.0) + fi * 4.1);
      vec3 barkCol = mix(vec3(0.028, 0.019, 0.014), vec3(0.092, 0.058, 0.038), bark) * toneVar * rowAO;
      if (snowAmount > 0.01) {
        float topCap = smoothstep(0.006, 0.036, lp.y) * snowAmount;
        barkCol = mix(barkCol, vec3(0.38, 0.48, 0.58), topCap * 0.82);
      }
      vec2 bNorm = normalize(vec2(0.35 + (bark - 0.5) * 0.35, lp.y / max(rad.y, 0.02) * 0.7));
      albedo = mix(albedo, barkCol, m);
      normalXY = mix(normalXY, bNorm * 0.65, m);
      rough = mix(rough, 0.90, m);
      gloss = mix(gloss, 0.06, m);
      exposure = mix(exposure, 0.52, m);
      logMask = max(logMask, m);
    }

    // Irregular weathered cut end-grain face (natural muted oak taupe, NOT shiny orange bullseyes!)
    float dFace = length(rlp / rad) - 1.0 + barkJitter * 8.0;
    if (splitCut > 0.5) dFace = max(dFace, -(rlp.y / rad.y + 0.62));
    if (dFace < 0.07) {
      float m = invSmooth(-0.04, 0.07, dFace);
      float nd = length(rlp / rad);
      float ang = atan(rlp.y, rlp.x);
      // Subtle muted growth rings + weathered radial drying checks
      float ring = sin(nd * 18.0 + tNoise(rlp * 26.0 + fi) * 2.8) * 0.5 + 0.5;
      float grain = fbm3(rlp * 34.0 + fi * 3.7);
      float crack = smoothstep(0.91, 0.99, sin(ang * 3.0 + fi * 2.4)) * smoothstep(0.12, 0.85, nd);
      vec3 heartA = vec3(0.115, 0.078, 0.052);
      vec3 heartB = vec3(0.225, 0.158, 0.104);
      vec3 woodCol = mix(heartA, heartB, ring * 0.45 + grain * 0.55) * toneVar;
      woodCol *= (1.0 - 0.52 * crack);

      // Thick rough dark outer bark collar around the cut face
      float barkCollar = smoothstep(0.74, 0.94, nd);
      vec3 darkBark = vec3(0.036, 0.024, 0.017) * (0.75 + 0.5 * grain);
      woodCol = mix(woodCol, darkBark, barkCollar);

      // Natural inter-log crevice occlusion (darker at bottom-left, warmer facing fire on right)
      float sideShade = 0.56 + 0.44 * smoothstep(-rad.x * 0.9, rad.x * 0.7, lp.x);
      float vertShade = 0.62 + 0.38 * smoothstep(-rad.y * 0.8, rad.y * 0.6, lp.y);
      woodCol *= sideShade * vertShade * rowAO;

      if (snowAmount > 0.01 && i >= 3) {
        float topDust = smoothstep(rad.y * 0.42, rad.y * 0.92, lp.y) * snowAmount;
        woodCol = mix(woodCol, vec3(0.32, 0.42, 0.52), topDust * 0.55);
      }

      vec2 faceNorm = normalize(rlp / rad + vec2(0.0001)) * (0.28 + 0.40 * barkCollar) + vec2(0.22, 0.05);
      albedo = mix(albedo, woodCol, m);
      normalXY = mix(normalXY, faceNorm, m);
      rough = mix(rough, 0.84, m);
      gloss = mix(gloss, 0.08, m);
      exposure = mix(exposure, mix(0.45, 0.76, sideShade), m);
      logMask = max(logMask, m);
    }
  }
  return logMask;
}

// =========================================================================
// THEME 0: Alpine Stone & Brick Hearth (35mm Pulled-Back Medium-Wide, Baked PBR)
// =========================================================================
void bakeAlpineFireplace(vec2 uv, float aspect) {
  vec2 hp = vec2((uv.x - 0.50) * aspect, uv.y - 0.20);

  // 1. Weathered Century-Old Alpine Brick Wall (512x512 mipmapped PBR Albedo + Sobel Normal + AO)
  vec2 brickUv = vec2(uv.x * aspect * 1.55, uv.y * 1.65);
  vec4 bAlbR = texture(uBrickAlb, brickUv);
  vec4 bNorA = texture(uBrickNor, brickUv);
  vec3 albedo = bAlbR.rgb * (0.55 + 0.45 * bNorA.a);
  vec2 normalXY = (bNorA.rg * 2.0 - 1.0) * 0.85;
  float rough = bAlbR.a;
  float gloss = clamp(1.0 - rough, 0.04, 0.35);
  float exposure = 0.66;

  // Far left & right hand-hewn dark walnut Alpine timber framing columns
  float beamEdge = smoothstep(0.74, 0.77, abs(hp.x));
  if (beamEdge > 0.001) {
    vec2 bmUv = vec2(uv.y * 1.4, hp.x * 3.2);
    vec4 wAlb = texture(uWoodAlb, bmUv);
    vec4 wNor = texture(uWoodNor, bmUv);
    vec3 beamCol = wAlb.rgb * 0.72 * wNor.a;
    float innerEdgeN = -sign(hp.x) * invSmooth(0.74, 0.80, abs(hp.x)) * 0.65;
    vec2 wN = (wNor.rg * 2.0 - 1.0) * 0.45;
    albedo = mix(albedo, beamCol, beamEdge);
    normalXY = mix(normalXY, vec2(innerEdgeN + wN.x, wN.y), beamEdge);
    rough = mix(rough, wAlb.a, beamEdge);
    gloss = mix(gloss, 0.22, beamEdge);
    exposure = mix(exposure, 0.48, beamEdge);
  }

  // 2. Hearth opening & Nero Marquina Dark Veined Marble Arch Surround
  float halfW = 0.295;
  float archCurve = 0.036 * cos(clamp(hp.x / halfW, -1.0, 1.0) * 1.5707);
  float archTop = 0.305 + archCurve;
  float inHearthX = invSmooth(halfW - 0.008, halfW + 0.005, abs(hp.x));
  float inHearthY = smoothstep(-0.018, -0.006, hp.y) * invSmooth(archTop - 0.010, archTop + 0.004, hp.y);
  float hearthMask = inHearthX * inHearthY;

  float frameOuterX = invSmooth(0.402, 0.414, abs(hp.x));
  float frameOuterY = smoothstep(-0.022, -0.010, hp.y) * invSmooth(archTop + 0.068, archTop + 0.080, hp.y);
  float frameMask = clamp(frameOuterX * frameOuterY - hearthMask, 0.0, 1.0);
  // Subtle architectural drop shadow where the protruding marble surround meets the charcoal brick wall
  float marbleDropX = smoothstep(0.400, 0.410, abs(hp.x)) * invSmooth(0.414, 0.452, abs(hp.x));
  float marbleDropY = smoothstep(-0.020, 0.010, hp.y) * invSmooth(archTop + 0.072, archTop + 0.092, hp.y);
  albedo *= (1.0 - 0.44 * marbleDropX * marbleDropY);
  if (frameMask > 0.001) {
    vec2 mUv = hp * 1.35 + vec2(0.5, 0.22);
    vec4 mbAlb = texture(uMarbleAlb, mUv);
    vec4 mbNor = texture(uMarbleNor, mUv);

    // Subtle architectural chamfer along outer and inner surround molding
    float innerRim = invSmooth(halfW, halfW + 0.026, abs(hp.x)) * invSmooth(archTop, archTop + 0.024, hp.y);
    float outerRim = smoothstep(0.382, 0.406, abs(hp.x)) + smoothstep(archTop + 0.052, archTop + 0.074, hp.y);
    float archSoot = smoothstep(0.24, 0.36, hp.y) * invSmooth(0.0, 0.24, abs(hp.x));

    vec3 mbCol = mbAlb.rgb * (0.72 + 0.28 * mbNor.a) * (1.0 - 0.32 * archSoot);
    // Understated antique-bronze hairline inlay right along inner firebox lip
    float brassTrim = invSmooth(halfW, halfW + 0.0045, abs(hp.x)) * invSmooth(archTop, archTop + 0.0045, hp.y);
    mbCol = mix(mbCol, vec3(0.11, 0.082, 0.042), brassTrim * 0.55);

    vec2 rimN = vec2(-sign(hp.x) * 0.52, -0.32) * innerRim
              + vec2(sign(hp.x) * 0.24, 0.20) * clamp(outerRim, 0.0, 1.0)
              + (mbNor.rg * 2.0 - 1.0) * 0.42;

    albedo = mix(albedo, mbCol, frameMask);
    normalXY = mix(normalXY, rimN, frameMask);
    rough = mix(rough, mix(mbAlb.a, 0.28, brassTrim), frameMask);
    gloss = mix(gloss, clamp(1.0 - mbAlb.a, 0.28, 0.54), frameMask);
    exposure = mix(exposure, mix(0.62, 0.82, innerRim), frameMask);
  }

  // 3. One-point perspective inner firebox (soot-weathered firebricks on angled sidewalls)
  if (hearthMask > 0.001) {
    float backHalfW = 0.205;
    float sideBlend = smoothstep(backHalfW - 0.012, backHalfW + 0.012, abs(hp.x));
    float perspDepth = clamp((abs(hp.x) - backHalfW) / max(halfW - backHalfW, 0.01), 0.0, 1.0);

    vec2 fbUv = mix(
      vec2(hp.x * 3.4, hp.y * 2.8),
      vec2(perspDepth * 1.45, (hp.y - 0.02 * (1.0 - perspDepth)) * 2.8),
      sideBlend
    );
    vec4 fbAlb = texture(uBrickAlb, fbUv);
    vec4 fbNor = texture(uBrickNor, fbUv);

    float soot = smoothstep(0.02, 0.28, hp.y) * (0.86 - 0.16 * sideBlend);
    float cavityAO = mix(0.30, 0.72, perspDepth) * smoothstep(-0.02, 0.08, hp.y);
    vec3 fbCol = fbAlb.rgb * vec3(0.55, 0.48, 0.45) * (0.5 + 0.5 * fbNor.a);
    fbCol *= (1.0 - 0.78 * soot) * (0.42 + 0.58 * cavityAO);

    vec2 bN = (fbNor.rg * 2.0 - 1.0) * 0.45;
    vec2 fbNorm = mix(
      vec2(0.0, -0.08) + bN,
      vec2(-sign(hp.x) * 0.76, -0.06) + bN * 0.65,
      sideBlend
    );

    albedo = mix(albedo, fbCol, hearthMask);
    normalXY = mix(normalXY, fbNorm, hearthMask);
    rough = mix(rough, 0.88, hearthMask);
    gloss = mix(gloss, 0.09, hearthMask);
    exposure = mix(exposure, mix(0.68, 0.94, sideBlend), hearthMask);
  }

  // 4. Heavy Hand-Hewn Dark Walnut Timber Mantle (512x512 PBR Wood + Sobel Grain Normal)
  float mantleD = sdRoundBox(vec2(hp.x, hp.y - 0.402), vec2(0.54, 0.030), 0.006);
  float mantleMask = invSmooth(-0.003, 0.005, mantleD);
  if (mantleMask > 0.001) {
    vec2 mUv = vec2(hp.x * 1.15 + 0.5, hp.y * 3.8);
    vec4 wAlb = texture(uWoodAlb, mUv);
    vec4 wNor = texture(uWoodNor, mUv);
    vec3 mCol = wAlb.rgb * (0.65 + 0.35 * wNor.a);
    float underBevel = invSmooth(0.372, 0.388, hp.y);
    float topBevel = smoothstep(0.418, 0.432, hp.y);
    vec2 wN = (wNor.rg * 2.0 - 1.0) * 0.38;
    vec2 mNorm = vec2(wN.x, -0.82 * underBevel + 0.45 * topBevel + wN.y * 0.4);
    albedo = mix(albedo, mCol, mantleMask);
    normalXY = mix(normalXY, mNorm, mantleMask);
    rough = mix(rough, wAlb.a, mantleMask);
    gloss = mix(gloss, 0.32, mantleMask);
    exposure = mix(exposure, mix(0.62, 1.0, underBevel), mantleMask);
  }

  // Soft cast shadow directly beneath mantle onto brick/stone
  float mantleCastShadow = smoothstep(0.31, 0.372, hp.y) * invSmooth(0.372, 0.380, hp.y) * invSmooth(0.52, 0.56, abs(hp.x));
  albedo *= (1.0 - 0.55 * mantleCastShadow);

  // 5. Mantle Decor (clean open charcoal-brick chimney breast framed by candle & smoked-glass hurricane)
  // 5a) Left brass candlestick + cream pillar candle (flame rendered dynamically!)
  vec2 cP = vec2(hp.x + 0.345, hp.y - 0.432);
  float candleBody = sdRoundBox(cP - vec2(0.0, 0.048), vec2(0.016, 0.036), 0.004);
  float candleBase = sdRoundBox(cP - vec2(0.0, 0.008), vec2(0.026, 0.008), 0.003);
  float candleM = invSmooth(-0.002, 0.003, candleBody);
  float brassM = invSmooth(-0.002, 0.003, candleBase);
  if (brassM > 0.001) {
    albedo = mix(albedo, vec3(0.24, 0.17, 0.065), brassM);
    normalXY = mix(normalXY, vec2(cP.x * 18.0, 0.25), brassM);
    rough = mix(rough, 0.24, brassM);
    gloss = mix(gloss, 0.76, brassM);
    exposure = mix(exposure, 0.74, brassM);
  }
  if (candleM > 0.001) {
    albedo = mix(albedo, vec3(0.46, 0.41, 0.33), candleM);
    normalXY = mix(normalXY, vec2(cP.x * 36.0, 0.15), candleM);
    rough = mix(rough, 0.62, candleM);
    gloss = mix(gloss, 0.22, candleM);
    exposure = mix(exposure, 0.85, candleM);
  }

  // 5c) Right smoked-glass hurricane vase / brass base (replaces flat dark cup!)
  vec2 lP = vec2(hp.x - 0.345, hp.y - 0.432);
  float glassBody = sdRoundBox(lP - vec2(0.0, 0.048), vec2(0.020, 0.038), 0.004);
  float glassBase = sdRoundBox(lP - vec2(0.0, 0.007), vec2(0.024, 0.007), 0.003);
  float glassM = invSmooth(-0.002, 0.003, glassBody);
  float gBaseM = invSmooth(-0.002, 0.003, glassBase);
  if (glassM > 0.001) {
    // Smoked translucent glass cylinder with bright left fire-facing specular glass rim
    float rimGlass = smoothstep(0.011, 0.019, abs(lP.x));
    vec3 gCol = mix(albedo * 0.58 + vec3(0.015), vec3(0.14, 0.12, 0.11), rimGlass * 0.75);
    albedo = mix(albedo, gCol, glassM * 0.85);
    normalXY = mix(normalXY, vec2(lP.x * 38.0, 0.08), glassM);
    rough = mix(rough, 0.12, glassM);
    gloss = mix(gloss, 0.86, glassM);
    exposure = mix(exposure, 0.85, glassM);
  }
  if (gBaseM > 0.001) {
    albedo = mix(albedo, vec3(0.22, 0.16, 0.065), gBaseM);
    normalXY = mix(normalXY, vec2(lP.x * 20.0, 0.22), gBaseM);
    rough = mix(rough, 0.24, gBaseM);
    gloss = mix(gloss, 0.76, gBaseM);
    exposure = mix(exposure, 0.75, gBaseM);
  }

  // 6. Hanging Cast-Iron Kettle inside right side of hearth (steams when fire is hot!)
  vec2 kP = vec2(hp.x - 0.155, hp.y - 0.095);
  float kHook = sdSegment(hp, vec2(0.155, 0.135), vec2(0.185, 0.305)) - 0.004;
  float kBody = length(kP * vec2(1.0, 1.18)) - 0.042;
  float kSpout = sdSegment(kP, vec2(-0.032, 0.002), vec2(-0.062, 0.024)) - 0.007;
  float kHandle = abs(length(kP - vec2(0.0, 0.022)) - 0.040) - 0.0045;
  kHandle = max(kHandle, -kP.y + 0.012);
  float kettleD = min(min(kBody, kSpout), min(kHandle, kHook));
  float kettleM = invSmooth(-0.002, 0.004, kettleD) * hearthMask;
  if (kettleM > 0.001) {
    vec2 kNorm = normalize(kP + vec2(0.0001)) * 0.75;
    albedo = mix(albedo, vec3(0.028, 0.026, 0.028), kettleM);
    normalXY = mix(normalXY, kNorm, kettleM);
    rough = mix(rough, 0.32, kettleM);
    gloss = mix(gloss, 0.65, kettleM);
    exposure = mix(exposure, 1.0, kettleM);
  }

  // 7. Perspective Natural Split-Slate Flagstone Hearth Floor (PBR Stone + Sobel Normal)
  float floorMask = invSmooth(0.182, 0.194, uv.y);
  if (floorMask > 0.001) {
    float perspZ = 0.24 / max(0.22 - uv.y, 0.024);
    vec2 slabUv = vec2((uv.x - 0.5) * aspect * perspZ * 0.36, perspZ * 0.24);
    vec4 stAlb = texture(uStoneAlb, slabUv);
    vec4 stNor = texture(uStoneNor, slabUv);
    vec3 slabCol = stAlb.rgb * vec3(0.62, 0.60, 0.58) * (0.45 + 0.55 * stNor.a);

    // Subtle dark burgundy-charcoal woven cabin rug edge at very bottom center
    float rugMask = invSmooth(0.036, 0.046, uv.y) * invSmooth(0.44, 0.48, abs((uv.x - 0.5) * aspect));
    if (rugMask > 0.001) {
      float weave = sin(uv.x * 260.0) * sin(uv.y * 260.0) * 0.5 + 0.5;
      float stripe = smoothstep(0.025, 0.030, uv.y) * invSmooth(0.033, 0.038, uv.y);
      vec3 rugCol = mix(vec3(0.032, 0.013, 0.012), vec3(0.062, 0.034, 0.022), stripe) * (0.82 + 0.28 * weave);
      slabCol = mix(slabCol, rugCol, rugMask);
    }

    vec2 sN = (stNor.rg * 2.0 - 1.0) * 0.48;
    vec2 fNorm = vec2(sN.x, 0.72 + sN.y * 0.35);
    albedo = mix(albedo, slabCol, floorMask);
    normalXY = mix(normalXY, fNorm, floorMask);
    rough = mix(rough, mix(stAlb.a * 0.68, 0.92, rugMask), floorMask);
    gloss = mix(gloss, mix(0.44, 0.03, rugMask), floorMask);
    exposure = mix(exposure, mix(0.88, 0.42, rugMask), floorMask);
  }

  // Soft architectural corner AO seam where hearth flagstone meets charcoal brick wall & marble surround
  float wallFloorAO = exp(-pow((uv.y - 0.188) * 38.0, 2.0)) * (1.0 - hearthMask * 0.65);
  albedo *= (1.0 - 0.48 * wallFloorAO);
  exposure *= (1.0 - 0.28 * wallFloorAO);

  // 8. Right Cast-Iron Fireplace Tool Stand (deep charcoal wrought iron + grounding contact shadow)
  vec2 tP = vec2((uv.x - 0.79) * aspect, uv.y - 0.12);
  if (abs(tP.x) < 0.13 && tP.y > -0.05 && tP.y < 0.30) {
    // Directional grounding shadow under iron base extending right (away from fire)
    float toolBaseSh = invSmooth(0.018, 0.068, length(vec2((tP.x - 0.012) * 0.85, (tP.y + 0.008) * 3.8)));
    albedo *= (1.0 - 0.54 * toolBaseSh);
    exposure *= (1.0 - 0.32 * toolBaseSh);

    float baseD = sdRoundBox(tP - vec2(0.0, 0.0), vec2(0.042, 0.009), 0.004);
    float poleD = sdSegment(tP, vec2(0.0, 0.005), vec2(0.0, 0.245)) - 0.0045;
    float pokerD = sdSegment(tP, vec2(-0.020, 0.018), vec2(-0.016, 0.225)) - 0.0032;
    float shovelD = sdSegment(tP, vec2(0.020, 0.018), vec2(0.016, 0.225)) - 0.0032;
    float topBar = sdSegment(tP, vec2(-0.024, 0.232), vec2(0.024, 0.232)) - 0.0035;
    float toolD = min(min(baseD, poleD), min(min(pokerD, shovelD), topBar));
    float toolM = invSmooth(-0.002, 0.003, toolD);
    if (toolM > 0.001) {
      albedo = mix(albedo, vec3(0.009, 0.009, 0.011), toolM);
      normalXY = mix(normalXY, vec2(-0.68, 0.12), toolM);
      rough = mix(rough, 0.42, toolM);
      gloss = mix(gloss, 0.26, toolM);
      exposure = mix(exposure, 0.35, toolM);
    }
  }

  // 9. Left Indoor Stacked Woodpile in matte wrought-iron log cradle
  blendWoodpile(uv, aspect, vec2(0.165, 0.138), 0.84, 0.0, true, albedo, normalXY, rough, gloss, exposure);

  outAlbedo = vec4(albedo, gloss);
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}

// =========================================================================
// THEME 1: Lofoten / Tromso Arctic Fjord (24mm Wide-Angle)
// =========================================================================
// Fractal multi-tiered snow-laden spruce silhouette (replaces sawtooth triangles)
vec2 evalSpruceTree(vec2 p, float h, float w, float seed) {
  // Returns (treeMask, snowOnBough)
  if (p.y < -0.01 || p.y > h * 1.06 || abs(p.x) > w * 1.25) return vec2(0.0);
  float t = clamp(p.y / max(h, 0.01), 0.0, 1.0);
  // Trunk near bottom
  float trunk = invSmooth(w * 0.12, w * 0.17, abs(p.x)) * invSmooth(0.16, 0.24, t);

  // 5 drooping bough tiers
  float tiers = 5.0 + floor(fract(seed * 3.1) * 2.0);
  float tierPhase = fract(t * tiers);
  float droop = (1.0 - tierPhase) * 0.55;
  float boughW = w * (1.0 - pow(t, 0.82)) * (0.48 + 0.62 * droop);
  // Organic needle irregularity
  float needle = (tNoise(vec2(p.x * 58.0 + seed * 17.0, p.y * 42.0)) - 0.5) * w * 0.28;
  float crown = invSmooth(boughW + needle - 0.003, boughW + needle + 0.004, abs(p.x)) * smoothstep(0.06, 0.14, t);

  float mask = max(trunk, crown);
  // Snow settles on the upper half of each drooping bough tier
  float snow = crown * smoothstep(0.42, 0.85, tierPhase) * smoothstep(0.18, 0.85, t);
  return vec2(mask, snow);
}

void bakeLofotenAurora(vec2 uv, float aspect) {
  float mx = uv.x * aspect;

  // 1. Deep Arctic night sky + subtle Milky Way + crisp 2-layer stars (64% of frame)
  vec3 skyTop = vec3(0.005, 0.012, 0.032);
  vec3 skyMid = vec3(0.012, 0.032, 0.066);
  vec3 skyHor = vec3(0.026, 0.072, 0.112);
  vec3 albedo = mix(skyHor, skyMid, smoothstep(0.25, 0.58, uv.y));
  albedo = mix(albedo, skyTop, smoothstep(0.54, 1.0, uv.y));
  vec2 normalXY = vec2(0.0);
  float rough = 1.0;
  float gloss = 0.0;
  float exposure = 0.0; // Sky receives zero campfire light

  if (uv.y > 0.24) {
    // Delicate diagonal Milky Way band
    float mwDist = abs((uv.x - 0.62) * 0.68 + (uv.y - 0.72) * 0.72);
    float mw = exp(-mwDist * 5.4) * fbm3(vec2(mx * 3.4, uv.y * 3.4)) * 0.075;
    albedo += vec3(0.36, 0.52, 0.78) * mw * smoothstep(0.28, 0.62, uv.y);

    // Crisp 2-layer starfield + sparse 1st-magnitude Arctic anchor stars with micro-glint
    vec2 starUv = vec2(mx, uv.y);
    for (int s = 0; s < 2; s++) {
      float fs = float(s);
      float grid = mix(92.0, 164.0, fs);
      vec2 g = starUv * grid;
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      vec2 rnd = hash22(id + fs * 91.7);
      if (rnd.x > mix(0.958, 0.976, fs)) {
        vec2 off = (rnd - 0.5) * 0.52;
        float d = length(f - off);
        float star = invSmooth(0.0, 0.11, d);
        vec3 sCol = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.92, 0.76), rnd.y);
        albedo += sCol * star * smoothstep(0.26, 0.50, uv.y) * mix(0.88, 0.52, fs);
      }
    }
    // 3rd layer: sparse 1st-magnitude Arctic anchor stars with delicate optical cross-glint
    {
      vec2 g = starUv * 36.0;
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      vec2 rnd = hash22(id + 213.4);
      if (rnd.x > 0.982) {
        vec2 off = (rnd - 0.5) * 0.44;
        vec2 df = f - off;
        float d = length(df);
        float core = invSmooth(0.0, 0.068, d);
        float halo = exp(-d * 14.0) * 0.24;
        float glint = (exp(-abs(df.x) * 38.0) * exp(-abs(df.y) * 9.0)
                     + exp(-abs(df.y) * 38.0) * exp(-abs(df.x) * 9.0)) * 0.17;
        vec3 aCol = mix(vec3(0.78, 0.90, 1.0), vec3(1.0, 0.94, 0.80), rnd.y);
        albedo += aCol * (core * 1.08 + halo + glint) * smoothstep(0.32, 0.58, uv.y);
      }
    }
  }

  // 2. Iconic Lofoten dramatic jagged granite snow peaks (framing central fjord valley)
  float valleyDip = 1.0 - 0.38 * exp(-pow((uv.x - 0.48) * 3.1, 2.0));
  float farPeak = 0.280 + (0.145 * ridgedFbm(vec2(mx * 1.25 + 0.8, 0.5)) + 0.024 * sin(mx * 1.7)) * valleyDip;
  float nearPeak = 0.258 + (0.135 * ridgedFbm(vec2(mx * 1.85 - 2.3, 1.9)) + 0.020 * cos(mx * 2.5)) * (0.72 + 0.45 * abs(uv.x - 0.48));

  // Far snow mountains with Arctic atmospheric aerial haze
  float farMask = invSmooth(farPeak - 0.0025, farPeak + 0.0025, uv.y);
  if (farMask > 0.001) {
    float farSnow = smoothstep(farPeak - 0.065, farPeak - 0.005, uv.y)
                  * smoothstep(0.32, 0.68, fbm3(vec2(mx * 16.0, uv.y * 22.0)));
    vec3 farCol = mix(vec3(0.018, 0.044, 0.078), vec3(0.095, 0.205, 0.275), farSnow);
    albedo = mix(albedo, farCol, farMask);
  }

  // Near jagged Lofoten granite peaks + delicate Nordic shoreline mist for aerial depth
  float nearMask = invSmooth(nearPeak - 0.0025, nearPeak + 0.0025, uv.y);
  if (nearMask > 0.001) {
    float ridgeRim = smoothstep(nearPeak - 0.032, nearPeak, uv.y);
    float chute = smoothstep(0.38, 0.74, fbm3(vec2(mx * 24.0, uv.y * 30.0)));
    vec3 nearCol = mix(vec3(0.010, 0.022, 0.042), vec3(0.085, 0.195, 0.255), chute * (0.45 + 0.95 * ridgeRim));
    nearCol += vec3(0.035, 0.18, 0.19) * ridgeRim * 0.42;
    // Soft glacial mist hugging base of distant mountains right above fjord waterline
    float baseMist = invSmooth(0.270, 0.325, uv.y) * (0.55 + 0.45 * fbm3(vec2(mx * 4.5, uv.y * 12.0)));
    nearCol = mix(nearCol, vec3(0.055, 0.115, 0.165), baseMist * 0.45);
    albedo = mix(albedo, nearCol, nearMask);
  }

  // 3. Calm Arctic Fjord Lake (uv.y: shoreH .. lakeTop)
  float lakeTop = 0.278;
  float shoreH = 0.194 + 0.011 * sin(mx * 2.6 + 0.4) + 0.006 * tNoise(vec2(mx * 6.5, 2.1));
  float lakeMask = invSmooth(lakeTop - 0.0025, lakeTop + 0.0025, uv.y)
                 * smoothstep(shoreH - 0.003, shoreH + 0.003, uv.y);
  if (lakeMask > 0.001) {
    vec3 waterBase = mix(vec3(0.008, 0.024, 0.048), vec3(0.014, 0.036, 0.064), smoothstep(shoreH, lakeTop, uv.y));
    albedo = mix(albedo, waterBase, lakeMask);
    normalXY = mix(normalXY, vec2(0.0), lakeMask);
    rough = mix(rough, 0.12, lakeMask);
    gloss = mix(gloss, 0.92, lakeMask);
    exposure = mix(exposure, 0.08, lakeMask);
  }

  // 4. Distant Norwegian Red Rorbuer fishing cabins on far shoreline (scale anchor!)
  // Two tiny cabins near uv.x = 0.745 and 0.772 right along lakeTop
  for (int c = 0; c < 2; c++) {
    vec2 cabPos = c == 0 ? vec2(0.742, lakeTop + 0.004) : vec2(0.768, lakeTop + 0.002);
    vec2 cp = vec2((uv.x - cabPos.x) * aspect, uv.y - cabPos.y);
    float cabW = c == 0 ? 0.012 : 0.0095;
    float cabH = c == 0 ? 0.008 : 0.0068;
    float body = sdRoundBox(cp - vec2(0.0, cabH), vec2(cabW, cabH), 0.001);
    float roof = max(abs(cp.x) * 0.72 + (cp.y - cabH * 2.0) - cabW * 0.55, -(cp.y - cabH * 1.8));
    float cabM = invSmooth(-0.001, 0.0015, min(body, roof));
    if (cabM > 0.001) {
      vec3 redCabin = vec3(0.14, 0.026, 0.022);
      vec3 snowRoof = vec3(0.16, 0.25, 0.32);
      vec3 col = mix(redCabin, snowRoof, smoothstep(cabH * 1.75, cabH * 2.05, cp.y));
      albedo = mix(albedo, col, cabM);
      gloss = mix(gloss, 0.05, cabM);
    }
  }

  // 5. Organic Clustered Snow-Laden Spruce Stands on left & right shores (3 irregular depth layers)
  float treeZone = smoothstep(0.16, 0.35, abs(uv.x - 0.53));
  if (treeZone > 0.01 && uv.y > shoreH - 0.01 && uv.y < shoreH + 0.18) {
    for (int row = 0; row < 3; row++) {
      float fRow = float(row);
      float spacing = row == 0 ? 0.056 : (row == 1 ? 0.078 : 0.104);
      float offset = row == 0 ? 0.014 : (row == 1 ? 0.047 : 0.083);
      float id = floor((mx + offset) / spacing);
      float seed = hash21(vec2(id, fRow * 7.3 + 1.9));
      float hRnd = hash21(vec2(id, 4.7 + fRow * 2.3));
      // Organic clumping so trees form natural Nordic spruce groves with scenic clearings
      float clump = smoothstep(0.24, 0.72, tNoise(vec2(id * 0.42 + fRow * 3.7, 1.8)));
      if (clump > 0.15) {
        float centerX = (id + 0.5 + (seed - 0.5) * 0.58) * spacing - offset;
        float baseShift = (row == 0 ? 0.002 : (row == 1 ? -0.002 : -0.006)) + (seed - 0.5) * 0.004;
        float h = (0.032 + 0.078 * hRnd * clump) * treeZone * (row == 0 ? 0.76 : (row == 1 ? 0.96 : 1.12));
        float w = h * (0.31 + 0.12 * seed);
        vec2 res = evalSpruceTree(vec2(mx - centerX, uv.y - (shoreH + baseShift)), h, w, seed);
        if (res.x > 0.001) {
          vec3 pineCol = mix(vec3(0.012, 0.026, 0.042), vec3(0.006, 0.015, 0.023), fRow * 0.5);
          vec3 snowTip = mix(vec3(0.075, 0.16, 0.22), vec3(0.105, 0.21, 0.27), fRow * 0.5);
          vec3 col = mix(pineCol, snowTip, res.y * (0.64 + 0.12 * fRow));
          // Subtle shoreline aerial mist on the back conifer layer for depth separation
          if (row == 0) {
            col = mix(col, vec3(0.032, 0.072, 0.108), 0.26);
          }
          albedo = mix(albedo, col, res.x * 0.96);
          normalXY = mix(normalXY, vec2(sign(mx - centerX) * 0.3, 0.4), res.x);
          rough = mix(rough, 0.90, res.x);
          gloss = mix(gloss, 0.06, res.x);
          exposure = mix(exposure, mix(0.14, 0.30, fRow * 0.5), res.x);
        }
      }
    }
  }

  // 6. Foreground Arctic Snowy Shore + Sculpted Snowdrifts + Melted-Snow Campfire Pit
  vec2 fireUv = vec2(0.54, 0.132);
  float groundMask = invSmooth(shoreH - 0.003, shoreH + 0.003, uv.y);
  if (groundMask > 0.001) {
    // Snowdrift height field & analytical gradient for crisp snow normals
    vec2 driftCoord = vec2(mx * 8.5, uv.y * 28.0);
    float hC = fbm3(driftCoord);
    float hX = fbm3(driftCoord + vec2(0.08, 0.0));
    float hY = fbm3(driftCoord + vec2(0.0, 0.08));
    vec2 snowNorm = vec2((hC - hX) * 2.4, 0.55 + (hC - hY) * 1.8);

    // Arctic Blue Hour deep twilight snow base (rich contrast against golden campfire!)
    vec3 coldSnow = mix(vec3(0.016, 0.042, 0.076), vec3(0.054, 0.118, 0.168), hC);
    float sparkle = smoothstep(0.90, 0.98, texture(uNoiseTex, vec2(mx * 4.2, uv.y * 6.5)).a);
    coldSnow += vec3(0.10, 0.26, 0.34) * sparkle * 0.22;

    // Melted-snow wet-earth/gravel ring directly beneath campfire (grounding!)
    vec2 cf = vec2((uv.x - fireUv.x) * aspect, (uv.y - (fireUv.y - 0.008)) * 2.55);
    float meltNoise = (fbm3(cf * 5.0) - 0.5) * 0.055;
    float meltRing = invSmooth(0.155, 0.265, length(cf) + meltNoise);
    vec3 wetEarth = mix(vec3(0.010, 0.010, 0.012), vec3(0.032, 0.025, 0.021), fbm3(cf * 14.0));
    vec3 groundCol = mix(coldSnow, wetEarth, meltRing * 0.95);

    albedo = mix(albedo, groundCol, groundMask);
    normalXY = mix(normalXY, mix(snowNorm, vec2(0.0, 0.8), meltRing), groundMask);
    rough = mix(rough, mix(0.65, 0.45, meltRing), groundMask);
    gloss = mix(gloss, mix(0.22 + sparkle * 0.45, 0.35, meltRing), groundMask);
    exposure = mix(exposure, 0.95, groundMask);
  }

  // 7. Back Half of Sculpted Campfire Stone Ring (behind the logs; front stones render OVER logs in scene.glsl.js!)
  float campScale = 0.62;
  vec2 fp = vec2((uv.x - fireUv.x) * aspect, uv.y - fireUv.y) / campScale;
  if (length(fp) < 0.38) {
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float ang = 0.18 + fi * 0.465; // Upper/back semicircle (behind fire logs)
      vec2 sc = vec2(cos(ang) * 0.235, sin(ang) * 0.058 - 0.018);
      vec2 sp = fp - sc;
      float rJit = 0.034 + 0.010 * hash21(vec2(fi, 5.1));
      float rockBump = (tNoise(sp * 22.0 + fi * 3.7) - 0.5) * 0.009;
      float rdStone = length(sp * vec2(0.82, 1.32)) - rJit + rockBump;
      if (rdStone < 0.006) {
        float sm = invSmooth(-0.004, 0.006, rdStone);
        float rTex = fbm3(sp * 22.0 + fi * 3.1);
        vec3 rockCol = mix(vec3(0.020, 0.028, 0.040), vec3(0.058, 0.068, 0.082), rTex);
        rockCol *= smoothstep(-rJit * 0.85, rJit * 0.45, sp.y);
        vec2 stNorm = normalize(vec2(sp.x * 0.8, sp.y - 0.015) + vec2(0.0001)) * 0.82;
        albedo = mix(albedo, rockCol, sm);
        normalXY = mix(normalXY, stNorm, sm);
        rough = mix(rough, 0.76, sm);
        gloss = mix(gloss, 0.20, sm);
        exposure = mix(exposure, 1.0, sm);
      }
    }
  }

  // 8. Left-front snow-dusted firewood pile (nestled naturally into the Arctic snowbank)
  vec3 snowBase = albedo;
  vec3 pileAlb = albedo;
  float isPile = blendWoodpile(uv, aspect, vec2(0.22, 0.112), 0.56, 0.78, false, pileAlb, normalXY, rough, gloss, exposure);
  // Keep contact shadow on surrounding snow, tint only log surfaces to cold Arctic twilight + snow-drift lap
  float snowLap = invSmooth(0.052, 0.082, uv.y + (tNoise(vec2(mx * 8.0, 1.5)) - 0.5) * 0.014);
  albedo = mix(pileAlb, mix(pileAlb * vec3(0.32, 0.42, 0.54), snowBase, snowLap * 0.82), isPile);

  outAlbedo = vec4(albedo, gloss);
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}

void main() {
  // 3% overscan mapping: vUv [0,1] -> world uv [-0.03, 1.03]
  vec2 uv = vUv * 1.06 - 0.03;
  float aspect = uRes.x / max(uRes.y, 1.0);
  if (uTheme == 0) {
    bakeAlpineFireplace(uv, aspect);
  } else {
    bakeLofotenAurora(uv, aspect);
  }
}
`;
