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
uniform int uTheme; // 0 = Alpine Fireplace, 1 = Lofoten Aurora Fjord, 2 = Starry Night Beach

${COMMON_GLSL}

// ---------- Astronomical Star & Real Constellation Catalog Helpers ----------
// Crisp sub-pixel Gaussian + Airy PSF star (razor-sharp optical pinpoint, silky window -> ZERO clipped halo circles!)
vec3 evalAstroStar(vec2 uv, float aspect, vec2 pos, float mag, vec3 tint) {
  vec2 d = vec2((uv.x - pos.x) * aspect, uv.y - pos.y);
  float rSq = dot(d, d);
  if (rSq > 0.00095) return vec3(0.0);
  float r = sqrt(rSq);
  // Smooth radial window guarantees exact 0.0 before bounding cutoff (eliminates any circular halo seam!)
  float win = invSmooth(0.012, 0.029, r);
  float sigma = mix(0.00072, 0.00124, clamp(mag * 0.72, 0.0, 1.0));
  float core = exp(-rSq / (2.0 * sigma * sigma));
  float halo = exp(-r * 210.0) * 0.085 * smoothstep(0.68, 1.35, mag) * win;
  // Whisper-subtle natural optical diffraction only on 1st-magnitude supergiants
  float diff = (exp(-abs(d.x) * 520.0) * exp(-abs(d.y) * 140.0)
              + exp(-abs(d.y) * 520.0) * exp(-abs(d.x) * 140.0)) * 0.085 * smoothstep(0.95, 1.35, mag) * win;
  return tint * (core * (0.62 + 0.68 * mag) + halo + diff);
}

// Authentic Northern/Coastal Sky Constellations (true relative geometry & spectral B/A/F/K/M star colors!)
// Includes: Ursa Major (Big Dipper), Cassiopeia W, Cygnus Cross + Vega/Altair, Orion + Belt, Pleiades M45
vec3 evalRealConstellations(vec2 uv, float aspect, float skyFade, float moonOccl) {
  if (uv.y < 0.48 || skyFade < 0.01) return vec3(0.0);
  vec3 cBlue  = vec3(0.74, 0.87, 1.00); // O/B supergiant (Rigel, Alnilam, Alkaid, Pleiades)
  vec3 cWhite = vec3(0.94, 0.96, 1.00); // A-type diamond white (Vega, Deneb, Alioth)
  vec3 cCream = vec3(1.00, 0.95, 0.86); // F/G warm ivory (Altair, Sadr, Caph)
  vec3 cAmber = vec3(1.00, 0.80, 0.56); // K-type golden giant (Dubhe, Schedar, Albireo)
  vec3 cRedG  = vec3(1.00, 0.68, 0.44); // M-type red supergiant (Betelgeuse!)

  vec3 s = vec3(0.0);

  // 1) Big Dipper / Ursa Major (upper-left sky)
  if (uv.x < 0.34 && uv.y > 0.73) {
    s += evalAstroStar(uv, aspect, vec2(0.266, 0.856), 1.02, cAmber); // Dubhe
    s += evalAstroStar(uv, aspect, vec2(0.268, 0.806), 0.78, cWhite); // Merak
    s += evalAstroStar(uv, aspect, vec2(0.218, 0.793), 0.74, cWhite); // Phecda
    s += evalAstroStar(uv, aspect, vec2(0.210, 0.831), 0.52, cWhite); // Megrez
    s += evalAstroStar(uv, aspect, vec2(0.172, 0.842), 0.98, cWhite); // Alioth
    s += evalAstroStar(uv, aspect, vec2(0.138, 0.848), 0.82, cWhite); // Mizar
    s += evalAstroStar(uv, aspect, vec2(0.134, 0.853), 0.32, cCream); // Alcor
    s += evalAstroStar(uv, aspect, vec2(0.098, 0.818), 0.94, cBlue);  // Alkaid
  }

  // 2) Cassiopeia W-asterism (riding along the upper Milky Way)
  if (uv.x > 0.39 && uv.x < 0.60 && uv.y > 0.78) {
    s += evalAstroStar(uv, aspect, vec2(0.428, 0.866), 0.76, cCream); // Caph
    s += evalAstroStar(uv, aspect, vec2(0.456, 0.834), 0.92, cAmber); // Schedar
    s += evalAstroStar(uv, aspect, vec2(0.488, 0.859), 0.94, cBlue);  // Gamma Cas
    s += evalAstroStar(uv, aspect, vec2(0.521, 0.830), 0.72, cWhite); // Ruchbah
    s += evalAstroStar(uv, aspect, vec2(0.555, 0.870), 0.58, cBlue);  // Segin
  }

  // 3) Summer Triangle & Cygnus Northern Cross (embedded cleanly along the Milky Way!)
  if (uv.x > 0.29 && uv.x < 0.56 && uv.y > 0.52 && uv.y < 0.81) {
    s += evalAstroStar(uv, aspect, vec2(0.335, 0.760), 1.30, cWhite); // Vega
    s += evalAstroStar(uv, aspect, vec2(0.446, 0.740), 1.14, cWhite); // Deneb
    s += evalAstroStar(uv, aspect, vec2(0.414, 0.688), 0.84, cCream); // Sadr
    s += evalAstroStar(uv, aspect, vec2(0.458, 0.668), 0.68, cAmber); // Gienah
    s += evalAstroStar(uv, aspect, vec2(0.372, 0.708), 0.62, cBlue);  // Fawaris
    s += evalAstroStar(uv, aspect, vec2(0.370, 0.616), 0.60, cAmber); // Albireo
    s += evalAstroStar(uv, aspect, vec2(0.496, 0.578), 1.06, cCream); // Altair
    s += evalAstroStar(uv, aspect, vec2(0.488, 0.592), 0.48, cAmber); // Tarazed
    s += evalAstroStar(uv, aspect, vec2(0.503, 0.564), 0.42, cCream); // Alshain
  }

  // 4) Pleiades Open Cluster M45 (exquisite 7-sister sapphire micro-cluster!)
  if (uv.x > 0.57 && uv.x < 0.66 && uv.y > 0.67 && uv.y < 0.77) {
    vec2 pC = vec2((uv.x - 0.614) * aspect, uv.y - 0.722);
    // Faint sapphire reflection nebulosity wrapping the Seven Sisters
    s += vec3(0.18, 0.34, 0.68) * exp(-dot(pC, pC) * 3200.0) * 0.045;
    s += evalAstroStar(uv, aspect, vec2(0.614, 0.722), 0.78, cBlue); // Alcyone
    s += evalAstroStar(uv, aspect, vec2(0.607, 0.728), 0.56, cBlue); // Maia
    s += evalAstroStar(uv, aspect, vec2(0.604, 0.718), 0.58, cBlue); // Electra
    s += evalAstroStar(uv, aspect, vec2(0.610, 0.713), 0.50, cBlue); // Merope
    s += evalAstroStar(uv, aspect, vec2(0.621, 0.720), 0.60, cBlue); // Atlas
    s += evalAstroStar(uv, aspect, vec2(0.623, 0.725), 0.42, cBlue); // Pleione
    s += evalAstroStar(uv, aspect, vec2(0.606, 0.733), 0.44, cBlue); // Taygeta
  }

  // 5) Orion Rising over the Eastern Sea (right sky — Betelgeuse, 3-star Belt, M42 Sword, Rigel!)
  if (uv.x > 0.75 && uv.x < 0.94 && uv.y > 0.52 && uv.y < 0.80) {
    s += evalAstroStar(uv, aspect, vec2(0.806, 0.736), 1.24, cRedG);  // Betelgeuse (warm orange-amber!)
    s += evalAstroStar(uv, aspect, vec2(0.866, 0.722), 0.88, cBlue);  // Bellatrix
    s += evalAstroStar(uv, aspect, vec2(0.838, 0.754), 0.48, cBlue);  // Meissa (head)
    // Iconic 3-star diagonal Belt
    s += evalAstroStar(uv, aspect, vec2(0.822, 0.654), 0.92, cBlue);  // Alnitak
    s += evalAstroStar(uv, aspect, vec2(0.836, 0.660), 1.00, cBlue);  // Alnilam
    s += evalAstroStar(uv, aspect, vec2(0.850, 0.666), 0.84, cBlue);  // Mintaka
    // Orion's Sword + delicate M42 nebula glow
    vec2 m42 = vec2((uv.x - 0.833) * aspect, uv.y - 0.628);
    s += vec3(0.45, 0.34, 0.56) * exp(-dot(m42, m42) * 9500.0) * 0.055;
    s += evalAstroStar(uv, aspect, vec2(0.833, 0.628), 0.46, cWhite); // Theta Ori
    s += evalAstroStar(uv, aspect, vec2(0.835, 0.619), 0.40, cBlue);  // Iota Ori
    s += evalAstroStar(uv, aspect, vec2(0.806, 0.586), 0.80, cBlue);  // Saiph
    s += evalAstroStar(uv, aspect, vec2(0.875, 0.576), 1.32, cBlue);  // Rigel (sapphire supergiant!)
  }

  return s * skyFade * moonOccl;
}

// Organic Non-Lattice Background Starfield (4 prime-rotated layers + FBM stellar clusters + Pogson magnitude law!)
// Completely breaks square-grid regularity and swarms naturally along the Milky Way plane.
vec3 evalOrganicStarfield(vec2 uv, float aspect, float mwDensity, float skyFade, float moonOccl) {
  vec2 p = vec2(uv.x * aspect, uv.y);
  // Subtle organic star-cloud clustering density (open clusters & dark rifts!)
  float cluster = fbm3(p * 6.8 + vec2(3.7, 1.9));
  float clBoost = smoothstep(0.32, 0.78, cluster) * 0.55 + mwDensity * 0.85;
  vec3 acc = vec3(0.0);

  for (int layer = 0; layer < 4; layer++) {
    float fl = float(layer);
    // Prime non-aligned rotation per layer -> ZERO horizontal/vertical lattice artifacts!
    float ang = fl * 0.741 + 0.19;
    vec2 rp = rot2(ang) * p;
    float grid = layer == 0 ? 78.0 : (layer == 1 ? 134.0 : (layer == 2 ? 218.0 : 320.0));
    vec2 g = rp * grid;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    vec2 rnd = hash22(id + fl * 97.31 + 11.7);
    float rnd3 = hash21(id + fl * 53.17);

    // Threshold modulated by galactic plane + natural stellar clusters
    float baseT = layer == 0 ? 0.962 : (layer == 1 ? 0.950 : (layer == 2 ? 0.935 : 0.910));
    float thresh = baseT - clBoost * (layer >= 2 ? 0.072 : 0.028);
    if (rnd.x > thresh) {
      vec2 off = (rnd - 0.5) * 0.76;
      vec2 df = f - off;
      float dSq = dot(df, df);
      // True Pogson power-law magnitude: many crisp faint pinpricks, very few brighter stars!
      float mag = pow(rnd3, layer == 0 ? 3.2 : 4.8);
      float sharp = layer >= 2 ? 520.0 : 340.0;
      float psf = exp(-dSq * sharp);
      // Realistic Planck stellar blackbody colors (O/B blue -> A white -> G ivory -> K/M amber)
      vec3 sCol = rnd.y < 0.35
        ? mix(vec3(0.68, 0.83, 1.00), vec3(0.92, 0.95, 1.00), rnd.y / 0.35)
        : mix(vec3(0.92, 0.95, 1.00), vec3(1.00, 0.82, 0.58), (rnd.y - 0.35) / 0.65);
      float amp = (layer == 0 ? 0.88 : (layer == 1 ? 0.62 : (layer == 2 ? 0.42 : 0.28))) * (0.20 + 0.95 * mag);
      acc += sCol * psf * amp;
    }
  }
  return acc * skyFade * moonOccl;
}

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

  // Grounding shadow + wrought-iron cradle baked in MRT; all 7 rustic logs (3 base + 0..4 dynamic upper)
  // are rendered natively in scene.glsl.js with identical FBM bark, end-grain & live dual-point firelight!
  return logMask;
}

// =========================================================================
// THEME 0: Alpine Stone & Brick Hearth (35mm Pulled-Back Medium-Wide, Baked PBR)
// =========================================================================
void bakeAlpineFireplace(vec2 uv, float aspect) {
  vec2 hp = vec2((uv.x - 0.50) * aspect, uv.y - 0.20);

  // 1. Weathered Century-Old Alpine Brick Wall (matte soot-patinated masonry, zero plastic shine!)
  vec2 brickUv = vec2(uv.x * aspect * 1.55, uv.y * 1.65);
  vec4 bAlbR = texture(uBrickAlb, brickUv);
  vec4 bNorA = texture(uBrickNor, brickUv);
  float upperPatina = 1.0 - 0.34 * smoothstep(0.58, 1.0, uv.y) - 0.24 * smoothstep(0.42, 0.78, abs(hp.x));
  vec3 albedo = bAlbR.rgb * (0.50 + 0.50 * bNorA.a) * upperPatina;
  vec2 normalXY = (bNorA.rg * 2.0 - 1.0) * 0.62;
  float rough = clamp(bAlbR.a, 0.82, 0.98);
  float gloss = clamp((1.0 - rough) * 0.65, 0.02, 0.11);
  float exposure = 0.62;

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

    vec2 rimN = vec2(-sign(hp.x) * 0.38, -0.24) * innerRim
              + vec2(sign(hp.x) * 0.18, 0.14) * clamp(outerRim, 0.0, 1.0)
              + (mbNor.rg * 2.0 - 1.0) * 0.26;

    albedo = mix(albedo, mbCol, frameMask);
    normalXY = mix(normalXY, rimN, frameMask);
    rough = mix(rough, mix(mbAlb.a, 0.36, brassTrim), frameMask);
    gloss = mix(gloss, clamp((1.0 - mbAlb.a) * 0.55, 0.12, 0.26), frameMask);
    exposure = mix(exposure, mix(0.56, 0.72, innerRim), frameMask);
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

  // 7. Perspective Natural Split-Slate Flagstone Hearth Floor (clean slate apron, zero blurry rug smudge!)
  float floorMask = invSmooth(0.182, 0.194, uv.y);
  if (floorMask > 0.001) {
    float perspZ = 0.24 / max(0.22 - uv.y, 0.024);
    vec2 slabUv = vec2((uv.x - 0.5) * aspect * perspZ * 0.36, perspZ * 0.24);
    vec4 stAlb = texture(uStoneAlb, slabUv);
    vec4 stNor = texture(uStoneNor, slabUv);
    float fgFalloff = smoothstep(0.0, 0.14, uv.y) * 0.35 + 0.65;
    vec3 slabCol = stAlb.rgb * vec3(0.58, 0.56, 0.54) * (0.48 + 0.52 * stNor.a) * fgFalloff;

    vec2 sN = (stNor.rg * 2.0 - 1.0) * 0.36;
    vec2 fNorm = vec2(sN.x, 0.72 + sN.y * 0.30);
    albedo = mix(albedo, slabCol, floorMask);
    normalXY = mix(normalXY, fNorm, floorMask);
    rough = mix(rough, clamp(stAlb.a * 0.78, 0.42, 0.88), floorMask);
    gloss = mix(gloss, 0.24, floorMask);
    exposure = mix(exposure, 0.84, floorMask);
  }

  // Soft architectural corner AO seam where hearth flagstone meets charcoal brick wall & marble surround
  float wallFloorAO = exp(-pow((uv.y - 0.188) * 38.0, 2.0)) * (1.0 - hearthMask * 0.65);
  albedo *= (1.0 - 0.48 * wallFloorAO);
  exposure *= (1.0 - 0.28 * wallFloorAO);

  // 8. Right Cast-Iron Fireplace Tool Stand (solid sculpted matte blackened iron — zero wireframe halo!)
  vec2 tP = vec2((uv.x - 0.79) * aspect, uv.y - 0.12);
  if (abs(tP.x) < 0.13 && tP.y > -0.05 && tP.y < 0.30) {
    float toolBaseSh = invSmooth(0.018, 0.072, length(vec2((tP.x - 0.014) * 0.82, (tP.y + 0.008) * 3.6)));
    albedo *= (1.0 - 0.58 * toolBaseSh);
    exposure *= (1.0 - 0.36 * toolBaseSh);

    float baseD = sdRoundBox(tP - vec2(0.0, 0.002), vec2(0.044, 0.011), 0.004);
    float poleD = sdSegment(tP, vec2(0.0, 0.006), vec2(0.0, 0.246)) - 0.0062;
    float finialD = length(tP - vec2(0.0, 0.254)) - 0.0095;
    float pokerD = sdSegment(tP, vec2(-0.022, 0.022), vec2(-0.018, 0.226)) - 0.0046;
    float shovelHead = sdRoundBox(tP - vec2(0.022, 0.036), vec2(0.013, 0.018), 0.004);
    float shovelD = min(sdSegment(tP, vec2(0.022, 0.048), vec2(0.018, 0.226)) - 0.0044, shovelHead);
    float topBar = sdSegment(tP, vec2(-0.026, 0.232), vec2(0.026, 0.232)) - 0.0048;
    float toolD = min(min(min(baseD, poleD), finialD), min(min(pokerD, shovelD), topBar));
    float toolM = invSmooth(-0.0018, 0.0022, toolD);
    if (toolM > 0.001) {
      float ironShade = 0.65 + 0.35 * smoothstep(0.03, -0.03, tP.x);
      albedo = mix(albedo, vec3(0.014, 0.013, 0.015) * ironShade, toolM);
      normalXY = mix(normalXY, vec2(-0.36, 0.14), toolM);
      rough = mix(rough, 0.62, toolM);
      gloss = mix(gloss, 0.14, toolM);
      exposure = mix(exposure, 0.26, toolM);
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
    // Delicate diagonal Milky Way band + authentic non-lattice astronomical starfield
    float skyFade = smoothstep(0.26, 0.54, uv.y);
    float mwDist = abs((uv.x - 0.62) * 0.68 + (uv.y - 0.72) * 0.72);
    float mwCore = exp(-mwDist * 5.2);
    float mw = mwCore * fbm3(vec2(mx * 3.4, uv.y * 3.4)) * 0.068;
    albedo += vec3(0.36, 0.52, 0.78) * mw * skyFade;
    albedo += evalOrganicStarfield(uv, aspect, mwCore * 0.85, skyFade, 1.0);
    albedo += evalRealConstellations(uv, aspect, skyFade * 0.78, 1.0);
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

  // 5. Photorealistic Multi-Layer Boreal Conifer Treeline Silhouette (replaces geometric triangle sprites!)
  float shoreSide = smoothstep(0.16, 0.38, abs(uv.x - 0.52));
  if (shoreSide > 0.01 && uv.y > shoreH - 0.012 && uv.y < shoreH + 0.16) {
    // Two organic depth-layered irregular boreal forest ridges (distant misty ridge + near gnarled spruce treeline)
    for (int layer = 0; layer < 2; layer++) {
      float fl = float(layer);
      float freq = layer == 0 ? 11.5 : 7.8;
      float seedOff = layer == 0 ? 3.1 : 17.4;
      // Continuous irregular jagged conifer canopy using ridged spire harmonics + multi-scale FBM
      float macroCanopy = fbm3(vec2(mx * (2.6 + fl * 0.9) + seedOff, 1.4));
      // Fine jagged boreal spruce spire tips tapering smoothly to zero into the open fjord bay
      float spireFine = pow(0.5 + 0.5 * sin(mx * (46.0 + fl * 19.0) + fbm3(vec2(mx * 9.0 + seedOff, 2.2)) * 6.5), 2.1);
      float spireMed  = pow(0.5 + 0.5 * sin(mx * (22.0 + fl * 7.0) + seedOff), 1.6);
      float needleJit = (fbm3(vec2(mx * freq * 5.2 + seedOff, uv.y * 52.0)) - 0.5) * 0.014 * shoreSide;
      float groveEnv = smoothstep(0.16, 0.72, macroCanopy);
      float treeH = (0.012 + 0.078 * groveEnv * (0.34 + 0.38 * spireMed + 0.28 * spireFine)) * shoreSide * (layer == 0 ? 0.86 : 1.08);
      float baseOff = layer == 0 ? 0.002 : -0.004;
      float topY = shoreH + baseOff + treeH + needleJit;
      float mask = invSmooth(topY - 0.003, topY + 0.003, uv.y) * smoothstep(shoreH + baseOff - 0.006, shoreH + baseOff + 0.004, uv.y) * smoothstep(0.004, 0.014, treeH);
      if (mask > 0.001) {
        float relH = clamp((uv.y - (shoreH + baseOff)) / max(treeH, 0.01), 0.0, 1.0);
        float branchTex = fbm3(vec2(mx * 42.0 + seedOff, uv.y * 55.0));
        // Subtle frost/snow dusted strictly on irregular upper bough clusters (never geometric stripes!)
        float snowClump = smoothstep(0.56, 0.82, branchTex) * smoothstep(0.32, 0.95, relH);
        vec3 deepPine = layer == 0 ? vec3(0.012, 0.028, 0.046) : vec3(0.005, 0.013, 0.022);
        vec3 snowDust = layer == 0 ? vec3(0.062, 0.125, 0.175) : vec3(0.088, 0.172, 0.225);
        vec3 col = mix(deepPine, snowDust, snowClump * (layer == 0 ? 0.42 : 0.58));
        // Atmospheric shoreline mist separates back conifer stand from near foreground trees
        if (layer == 0) {
          col = mix(col, vec3(0.032, 0.070, 0.104), 0.34 * (1.0 - relH * 0.4));
        }
        albedo = mix(albedo, col, mask * 0.95);
        normalXY = mix(normalXY, vec2((branchTex - 0.5) * 0.45, 0.35), mask);
        rough = mix(rough, 0.92, mask);
        gloss = mix(gloss, 0.04, mask);
        exposure = mix(exposure, layer == 0 ? 0.10 : 0.24, mask);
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

// =========================================================================
// THEME 2: Starry Night Beach & Surging Surf Bonfire (24mm Coastal Wide-Angle)
// =========================================================================
void bakeStarryBeach(vec2 uv, float aspect) {
  float mx = uv.x * aspect;
  float horizonY = 0.438;

  // 1. Deep Oceanic Starry Night Sky + Milky Way Galactic Rift + Razor 5-8% Crescent Moon
  vec3 skyTop = vec3(0.0022, 0.0055, 0.0170);
  vec3 skyMid = vec3(0.0068, 0.0160, 0.0400);
  vec3 skyHor = vec3(0.0175, 0.0360, 0.0680);
  vec3 albedo = mix(skyHor, skyMid, smoothstep(horizonY, 0.68, uv.y));
  albedo = mix(albedo, skyTop, smoothstep(0.64, 1.0, uv.y));

  vec2 normalXY = vec2(0.0);
  float rough = 1.0;
  float gloss = 0.0;
  float exposure = 0.0;

  if (uv.y > horizonY - 0.01) {
    float skyFade = smoothstep(horizonY - 0.002, horizonY + 0.14, uv.y);

    // Razor-Thin Astronomical Crescent Moon (24mm wide-angle realistic scale, ZERO dark circular cutout!)
    vec2 moonPos = vec2(0.70, 0.80);
    vec2 mp = vec2((uv.x - moonPos.x) * aspect, uv.y - moonPos.y);
    float moonR = 0.0205;
    float dMoon = length(mp);
    // Sharp lunar silhouette ONLY occludes point stars behind the moon — NEVER punches a hole in sky/Milky Way!
    float moonDisc = invSmooth(moonR - 0.0011, moonR + 0.0011, dMoon);
    float moonStarOccl = 1.0 - moonDisc;

    // Photographic Milky Way Galactic Band + Dark Interstellar Great Rift Dust Filaments
    vec2 mwUv = vec2((uv.x - 0.44) * aspect, uv.y - 0.68);
    vec2 mwRot = rot2(0.50) * mwUv;
    float mwArch = mwRot.x + 0.06 * sin(mwRot.y * 2.5 + 0.4);
    float mwCore = exp(-pow(mwArch * 2.85, 2.0));
    float mwBroad = exp(-pow(mwArch * 1.45, 2.0));
    float mwCloud = 0.42 + 0.58 * fbm4(vec2(mwRot.x * 4.2 + 2.1, mwRot.y * 2.8 - 1.3));
    float mwStarDust = fbm3(vec2(mwRot.x * 16.0 - 1.2, mwRot.y * 11.0 + 2.4));
    // Interstellar Great Rift dark dust lanes threading naturally down the core (never dark circles!)
    float riftWarp = (fbm3(vec2(mwRot.x * 5.8 - 1.7, mwRot.y * 3.8 + 0.9)) - 0.5) * 0.065;
    float riftMain = exp(-pow((mwArch - riftWarp) * 14.5, 2.0)) * 0.56;
    float riftSpur = smoothstep(0.56, 0.84, fbm4(vec2(mwRot.x * 9.5 + 4.0, mwRot.y * 6.5))) * mwCore * 0.34;
    float dustAbsorb = clamp(riftMain + riftSpur, 0.0, 0.74);

    // Subtle warm-pearlescent galactic core transitioning to cool pale sapphire outer star-clouds
    float coreWarmth = mwCore * smoothstep(0.35, 0.85, mwCloud) * (1.0 - dustAbsorb);
    vec3 mwCol = mix(vec3(0.22, 0.34, 0.56), vec3(0.56, 0.56, 0.62), coreWarmth * 0.55);
    float mwGlow = (mwBroad * 0.30 + mwCore * 0.76 * mwCloud) * (1.0 - dustAbsorb * 0.85) * (0.76 + 0.24 * mwStarDust) * skyFade;
    albedo += mwCol * mwGlow * 0.105;

    // Gentle dark-nebula attenuation inside the Great Rift for natural depth without dark trench
    albedo *= (1.0 - dustAbsorb * mwCore * 0.09 * skyFade);

    // Authentic Real Constellations (Big Dipper, Cassiopeia, Cygnus+Vega+Altair, Pleiades, Orion!)
    // + 4-Layer Prime-Rotated Organic Starfield following Pogson magnitude law & galactic density
    albedo += evalOrganicStarfield(uv, aspect, mwCore * (1.0 - dustAbsorb * 0.55), skyFade, moonStarOccl);
    albedo += evalRealConstellations(uv, aspect, skyFade, moonStarOccl);

    // Whisper-subtle atmospheric forward-scatter strictly around the sunlit crescent limb
    vec2 sunlitDir = normalize(vec2(0.88, -0.47));
    vec2 arcCenter = mp - sunlitDir * (moonR * 0.85);
    float dArc = length(arcCenter);
    float moonHalo = exp(-dArc * 28.0) * 0.036 + exp(-dArc * 74.0) * 0.068;
    albedo += vec3(0.68, 0.80, 0.96) * moonHalo;

    // True Astronomical 2-Equal-Circle Razor Crescent (~6% phase, needle-sharp tips, ZERO dark-circle seam!)
    if (moonDisc > 0.001) {
      float shadowDist = length(mp + sunlitDir * (moonR * 0.20));
      float shadowMask = invSmooth(moonR - 0.0011, moonR + 0.0011, shadowDist);
      float crescent = clamp(moonDisc * (1.0 - shadowMask), 0.0, 1.0);
      float limbTerm = smoothstep(0.0, 0.0045, shadowDist - moonR);
      float maria = fbm3(mp * 62.0 + vec2(3.1, 1.7));
      // Ultra-soft feathered Earthshine ONLY slightly illuminating the inner terminator (NEVER a hard disc!)
      float softEarth = invSmooth(0.0, moonR, dMoon) * (0.35 + 0.65 * smoothstep(-0.4, 0.85, dot(normalize(mp + vec2(1e-5)), sunlitDir)));
      vec3 earthshine = albedo + vec3(0.0016, 0.0026, 0.0048) * softEarth * (0.7 + 0.4 * maria);
      vec3 silverArc = vec3(1.12, 1.20, 1.32) * (0.66 + 0.34 * limbTerm) * (0.90 + 0.12 * maria);
      albedo = mix(earthshine, silverArc, crescent);
    }

    // 2. Distant low atmospheric coastal headland silhouettes (organic rolling ridges, ZERO triangles/seams!)
    // Far-left coastal headland tapering smoothly to zero into the open ocean horizon
    float leftEnv = invSmooth(0.02, 0.34, uv.x);
    if (leftEnv > 0.001 && uv.y < horizonY + 0.075) {
      float capeH = (0.006 + 0.036 * fbm3(vec2(mx * 3.2 + 1.4, 0.6)) + 0.010 * fbm3(vec2(mx * 9.0, 2.2))) * leftEnv * leftEnv;
      float capeTop = horizonY + capeH;
      float capeM = invSmooth(capeTop - 0.0025, capeTop + 0.0025, uv.y) * smoothstep(horizonY - 0.002, horizonY + 0.002, uv.y) * smoothstep(0.002, 0.008, capeH);
      if (capeM > 0.001) {
        vec3 capeCol = mix(vec3(0.007, 0.013, 0.024), vec3(0.014, 0.026, 0.044), smoothstep(horizonY, capeTop, uv.y));
        albedo = mix(albedo, capeCol, capeM * 0.92);
      }
    }
    // Ultra-distant faint far-right sea promontory for horizon balance
    float rightEnv = smoothstep(0.76, 0.98, uv.x);
    if (rightEnv > 0.001 && uv.y < horizonY + 0.045) {
      float promH = (0.004 + 0.020 * fbm3(vec2(mx * 4.1 + 7.2, 1.3))) * rightEnv * rightEnv;
      float promTop = horizonY + promH;
      float promM = invSmooth(promTop - 0.002, promTop + 0.002, uv.y) * smoothstep(horizonY - 0.002, horizonY + 0.002, uv.y) * smoothstep(0.0015, 0.006, promH);
      if (promM > 0.001) {
        albedo = mix(albedo, vec3(0.011, 0.022, 0.039), promM * 0.85);
      }
    }
  }

  // 3. Dark Coastal Ocean Base (y: 0.16 .. horizonY; animated waves & Fresnel render in scene.glsl.js)
  if (uv.y <= horizonY + 0.003) {
    float seaGrad = smoothstep(0.16, horizonY, uv.y);
    vec3 seaBase = mix(vec3(0.005, 0.013, 0.026), vec3(0.009, 0.021, 0.042), seaGrad);
    float seaMask = invSmooth(horizonY - 0.002, horizonY + 0.002, uv.y);
    albedo = mix(albedo, seaBase, seaMask);
    rough = mix(rough, 0.14, seaMask);
    gloss = mix(gloss, 0.88, seaMask);
    exposure = mix(exposure, 0.08, seaMask);
  }

  // 4. Foreground Dark Coastal Beach Sand & Wind-Rippled Dunes (y: 0.00 .. 0.245)
  // Baked up to 0.245 so wet-sand mirror strip (wetY..swashY) always has real micro-sand texture underneath!
  vec2 fireUv = vec2(0.53, 0.125);
  float sandTop = 0.245;
  float sandMask = invSmooth(sandTop - 0.006, sandTop + 0.006, uv.y);
  if (sandMask > 0.001) {
    vec2 duneCoord = vec2(mx * 7.8, uv.y * 30.0);
    float hC = fbm3(duneCoord);
    float hX = fbm3(duneCoord + vec2(0.06, 0.0));
    float hY = fbm3(duneCoord + vec2(0.0, 0.06));
    float grain = texture(uNoiseTex, vec2(mx * 5.5, uv.y * 8.5)).a;
    vec2 sandNorm = vec2((hC - hX) * 2.1 + (grain - 0.5) * 0.18, 0.58 + (hC - hY) * 1.7);

    // Rich dark nocturnal coastal basalt-taupe sand (catches warm firelight & cool moon sheen)
    vec3 darkSand = mix(vec3(0.014, 0.016, 0.020), vec3(0.036, 0.033, 0.032), hC * 0.72 + grain * 0.28);
    // Subtle dark ash & charcoal scorch ring right beneath the beach bonfire
    vec2 cf = vec2((uv.x - fireUv.x) * aspect, (uv.y - (fireUv.y - 0.006)) * 2.55);
    float scorch = invSmooth(0.14, 0.26, length(cf) + (fbm3(cf * 5.0) - 0.5) * 0.05);
    darkSand = mix(darkSand, vec3(0.009, 0.008, 0.009), scorch * 0.78);

    albedo = mix(albedo, darkSand, sandMask);
    normalXY = mix(normalXY, sandNorm, sandMask);
    rough = mix(rough, 0.78, sandMask);
    gloss = mix(gloss, 0.16 + grain * 0.10, sandMask);
    exposure = mix(exposure, 0.96, sandMask);
  }

  // 5. Back Half of Irregular Dark Coastal Basalt Cobble Pit (behind logs; front cobbles render OVER logs in scene.glsl.js!)
  float campScale = 0.54;
  vec2 fp = vec2((uv.x - fireUv.x) * aspect, uv.y - fireUv.y) / campScale;
  if (length(fp) < 0.38) {
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float jitA = (hash21(vec2(fi, 11.4)) - 0.5) * 0.16;
      float ang = 0.20 + fi * 0.46 + jitA;
      float radX = 0.232 + (hash21(vec2(fi, 3.3)) - 0.5) * 0.030;
      float radY = 0.058 + (hash21(vec2(fi, 7.9)) - 0.5) * 0.014;
      vec2 sc = vec2(cos(ang) * radX, sin(ang) * radY - 0.018);
      vec2 sp = fp - sc;
      float rJit = 0.033 + 0.013 * hash21(vec2(fi, 5.7));
      float rockFacet = (fbm3(sp * 24.0 + fi * 3.9) - 0.5) * 0.014;
      float rdStone = length(sp * vec2(0.80, 1.36)) - rJit + rockFacet;
      if (rdStone < 0.006) {
        float sm = invSmooth(-0.0035, 0.006, rdStone);
        float rTex = fbm3(sp * 26.0 + fi * 2.9);
        vec3 rockCol = mix(vec3(0.014, 0.017, 0.022), vec3(0.044, 0.046, 0.052), rTex);
        rockCol *= smoothstep(-rJit * 0.85, rJit * 0.45, sp.y);
        vec2 stNorm = normalize(vec2(sp.x * 0.8, sp.y - 0.015) + vec2(0.0001)) * 0.82;
        albedo = mix(albedo, rockCol, sm);
        normalXY = mix(normalXY, stNorm, sm);
        rough = mix(rough, 0.72, sm);
        gloss = mix(gloss, 0.24, sm);
        exposure = mix(exposure, 1.0, sm);
      }
    }
  }

  // 6. Grounding shadow for left sun-bleached driftwood woodpile nestled in beach sand
  blendWoodpile(uv, aspect, vec2(0.205, 0.110), 0.54, 0.0, false, albedo, normalXY, rough, gloss, exposure);

  outAlbedo = vec4(max(albedo, 0.0), clamp(gloss, 0.0, 1.0));
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}

void main() {
  // 3% overscan mapping: vUv [0,1] -> world uv [-0.03, 1.03]
  vec2 uv = vUv * 1.06 - 0.03;
  float aspect = uRes.x / max(uRes.y, 1.0);
  if (uTheme == 0) {
    bakeAlpineFireplace(uv, aspect);
  } else if (uTheme == 1) {
    bakeLofotenAurora(uv, aspect);
  } else {
    bakeStarryBeach(uv, aspect);
  }
}
`;
