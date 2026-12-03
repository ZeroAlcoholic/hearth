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
  if (abs(p.x) > 0.70 || abs(p.y) > 0.34) return 0.0;

  // Grounding contact AO + soft directional cast shadow extending left (away from fire)
  float contactSh = invSmooth(0.030, 0.25, length(vec2((p.x + 0.015) * 0.78, (p.y + 0.102) * 3.2)));
  float castSh = invSmooth(0.06, 0.36, length(vec2((p.x + 0.125) * 0.72, (p.y + 0.088) * 2.6)));
  float shadowAmt = clamp(contactSh * 0.68 + castSh * 0.28, 0.0, 0.78);
  albedo *= (1.0 - shadowAmt);
  exposure *= (1.0 - contactSh * 0.44);

  float logMask = 0.0;

  // Optional generous matte wrought-iron U-cradle back bar (indoor fireplace, sized for 11-log stack!)
  if (withIronRack) {
    float rackBack = sdRoundBox(p - vec2(0.0, 0.022), vec2(0.214, 0.118), 0.012);
    float rackHollow = sdRoundBox(p - vec2(0.0, 0.042), vec2(0.198, 0.122), 0.008);
    float rackD = max(rackBack, -rackHollow);
    float legL = sdSegment(p, vec2(-0.198, -0.094), vec2(-0.210, -0.122)) - 0.0075;
    float legR = sdSegment(p, vec2( 0.198, -0.094), vec2( 0.210, -0.122)) - 0.0075;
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

  // Grounding shadow + wrought-iron cradle baked in MRT; all 11 rustic logs (5 base + 0..6 dynamic upper)
  // are rendered natively in scene.glsl.js with identical FBM bark, end-grain & live dual-point firelight!
  return logMask;
}

// =========================================================================
// THEME 0: Alpine Stone & Brick Hearth (Pulled-Back 28mm Cozy Lodge Framing,
//          1024px Heritage Brick Masonry, Framed Alpine Oil Painting & Warm Sconces!)
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 0
void bakeAlpineFireplace(vec2 uv, float aspect) {
  vec2 hp = vec2((uv.x - 0.50) * aspect, uv.y - 0.172);

  // 1. Full-Width 1024x1024 Weathered Heritage Masonry Brick Wall (fine human-scale European courses!)
  // Protruding central chimney breast (|hp.x| < 0.515) with recessed brick side alcoves for architectural depth!
  float alcoveMask = smoothstep(0.510, 0.530, abs(hp.x));
  float brickScaleX = mix(1.24, 1.38, alcoveMask);
  float brickScaleY = mix(1.30, 1.44, alcoveMask);
  vec2 brickUv = vec2(uv.x * aspect * brickScaleX, uv.y * brickScaleY);
  vec4 bAlbR = texture(uBrickAlb, brickUv);
  vec4 bNorA = texture(uBrickNor, brickUv);

  // Architectural chimney-breast step shadow where central masonry pier meets recessed brick alcoves
  float pierShadow = smoothstep(0.508, 0.522, abs(hp.x)) * invSmooth(0.528, 0.595, abs(hp.x));
  float pierBevel  = invSmooth(0.498, 0.518, abs(hp.x)) * smoothstep(0.484, 0.508, abs(hp.x));
  float upperPatina = 1.0 - 0.26 * smoothstep(0.62, 1.0, uv.y) - 0.15 * alcoveMask - 0.20 * smoothstep(0.74, 0.98, abs(hp.x));
  vec3 albedo = bAlbR.rgb * (0.48 + 0.52 * bNorA.a) * upperPatina * (1.0 - 0.52 * pierShadow);
  vec2 normalXY = (bNorA.rg * 2.0 - 1.0) * 0.72 + vec2(sign(hp.x) * 0.34 * pierBevel, 0.0);
  float rough = clamp(bAlbR.a, 0.84, 0.98);
  float gloss = clamp((1.0 - rough) * 0.55, 0.02, 0.10);
  float exposure = mix(0.68, 0.46, alcoveMask) * (1.0 - 0.36 * pierShadow);

  // 2. Pulled-Back Hearth Opening & Dressed Dark Alpine Stone Arch Surround with Recessed Molding & Keystone
  float halfW = 0.256;
  float archCurve = 0.032 * cos(clamp(hp.x / halfW, -1.0, 1.0) * 1.5707);
  float archTop = 0.268 + archCurve;
  float inHearthX = invSmooth(halfW - 0.007, halfW + 0.004, abs(hp.x));
  float inHearthY = smoothstep(-0.016, -0.005, hp.y) * invSmooth(archTop - 0.008, archTop + 0.004, hp.y);
  float hearthMask = inHearthX * inHearthY;

  float frameOuterX = invSmooth(0.348, 0.360, abs(hp.x));
  float frameOuterY = smoothstep(-0.020, -0.008, hp.y) * invSmooth(archTop + 0.058, archTop + 0.070, hp.y);
  float frameMask = clamp(frameOuterX * frameOuterY - hearthMask, 0.0, 1.0);
  // Crisp architectural drop shadow where protruding dressed-stone surround meets brick masonry
  float marbleDropX = smoothstep(0.346, 0.356, abs(hp.x)) * invSmooth(0.360, 0.398, abs(hp.x));
  float marbleDropY = smoothstep(-0.018, 0.010, hp.y) * invSmooth(archTop + 0.062, archTop + 0.082, hp.y);
  albedo *= (1.0 - 0.50 * marbleDropX * marbleDropY);
  if (frameMask > 0.001) {
    vec2 mUv = hp * 1.60 + vec2(0.5, 0.22);
    vec4 mbAlb = texture(uMarbleAlb, mUv);
    vec4 mbNor = texture(uMarbleNor, mUv);

    float innerRim = invSmooth(halfW, halfW + 0.022, abs(hp.x)) * invSmooth(archTop, archTop + 0.020, hp.y);
    float midGrooveX = exp(-sq((abs(hp.x) - 0.305) * 200.0)) * invSmooth(archTop + 0.024, archTop + 0.036, hp.y);
    float midGrooveY = exp(-sq((hp.y - (archTop + 0.031)) * 200.0)) * invSmooth(0.298, 0.312, abs(hp.x));
    float groove = clamp(midGrooveX + midGrooveY, 0.0, 1.0);
    float archSoot = smoothstep(0.20, 0.32, hp.y) * invSmooth(0.0, 0.21, abs(hp.x));

    float keystone = invSmooth(0.031, 0.038, abs(hp.x) - (hp.y - archTop) * 0.14) * smoothstep(archTop - 0.003, archTop + 0.004, hp.y);
    float stoneJoint = exp(-sq((fract(hp.y * 7.5) - 0.5) * 95.0)) * smoothstep(0.245, 0.270, abs(hp.x));

    vec3 mbCol = mbAlb.rgb * (0.68 + 0.32 * mbNor.a) * (1.0 - 0.34 * archSoot);
    mbCol *= (1.0 - 0.38 * groove - 0.26 * stoneJoint);
    mbCol *= mix(1.0, 1.14, keystone);
    float brassTrim = invSmooth(halfW, halfW + 0.0040, abs(hp.x)) * invSmooth(archTop, archTop + 0.0040, hp.y);
    mbCol = mix(mbCol, vec3(0.10, 0.074, 0.038), brassTrim * 0.55);

    // Clean bevel normals (avoid harsh outward specular edge halo)
    vec2 rimN = vec2(-sign(hp.x) * 0.38, -0.24) * innerRim
              + vec2(0.0, 0.16) * keystone
              + (mbNor.rg * 2.0 - 1.0) * 0.26;

    albedo = mix(albedo, mbCol, frameMask);
    normalXY = mix(normalXY, rimN, frameMask);
    rough = mix(rough, mix(mbAlb.a, 0.36, brassTrim), frameMask);
    gloss = mix(gloss, clamp((1.0 - mbAlb.a) * 0.44, 0.10, 0.22), frameMask);
    exposure = mix(exposure, mix(0.52, 0.70, innerRim), frameMask);
  }

  // 3. One-point perspective inner firebox (soot-weathered firebricks on angled sidewalls)
  if (hearthMask > 0.001) {
    float backHalfW = 0.178;
    float sideBlend = smoothstep(backHalfW - 0.010, backHalfW + 0.010, abs(hp.x));
    float perspDepth = clamp((abs(hp.x) - backHalfW) / max(halfW - backHalfW, 0.01), 0.0, 1.0);

    vec2 fbUv = mix(
      vec2(hp.x * 3.8, hp.y * 3.1),
      vec2(perspDepth * 1.55, (hp.y - 0.018 * (1.0 - perspDepth)) * 3.1),
      sideBlend
    );
    vec4 fbAlb = texture(uBrickAlb, fbUv);
    vec4 fbNor = texture(uBrickNor, fbUv);

    float soot = smoothstep(0.02, 0.24, hp.y) * (0.86 - 0.16 * sideBlend);
    float cavityAO = mix(0.30, 0.72, perspDepth) * smoothstep(-0.02, 0.07, hp.y);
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
  float mantleY = 0.352;
  float mantleD = sdRoundBox(vec2(hp.x, hp.y - mantleY), vec2(0.485, 0.026), 0.005);
  float mantleMask = invSmooth(-0.0025, 0.0045, mantleD);
  if (mantleMask > 0.001) {
    vec2 mUv = vec2(hp.x * 1.25 + 0.5, hp.y * 4.2);
    vec4 wAlb = texture(uWoodAlb, mUv);
    vec4 wNor = texture(uWoodNor, mUv);
    vec3 mCol = wAlb.rgb * (0.65 + 0.35 * wNor.a);
    float underBevel = invSmooth(mantleY - 0.026, mantleY - 0.012, hp.y);
    float topBevel = smoothstep(mantleY + 0.014, mantleY + 0.026, hp.y);
    vec2 wN = (wNor.rg * 2.0 - 1.0) * 0.38;
    vec2 mNorm = vec2(wN.x, -0.82 * underBevel + 0.45 * topBevel + wN.y * 0.4);
    albedo = mix(albedo, mCol, mantleMask);
    normalXY = mix(normalXY, mNorm, mantleMask);
    rough = mix(rough, wAlb.a, mantleMask);
    gloss = mix(gloss, 0.30, mantleMask);
    exposure = mix(exposure, mix(0.62, 1.0, underBevel), mantleMask);
  }

  // Soft cast shadow directly beneath mantle onto brick/stone
  float mantleCastShadow = smoothstep(mantleY - 0.080, mantleY - 0.026, hp.y) * invSmooth(mantleY - 0.026, mantleY - 0.018, hp.y) * invSmooth(0.468, 0.505, abs(hp.x));
  albedo *= (1.0 - 0.56 * mantleCastShadow);

  // 5. Atmospheric Wall Decor Above Mantle & In Flanking Brick Alcoves!
  // 5a) Centerpiece: Antique Walnut & Gilded-Brass Framed Alpine Twilight Oil Painting (catches live firelight!)
  vec2 artP = vec2(hp.x, hp.y - 0.585);
  vec2 artHalf = vec2(PAINTING_HALF_W, 0.144);
  float artOuterD = sdRoundBox(artP, artHalf, 0.004);
  // Realistic wall drop shadow cast below and around the deep wooden picture frame
  float artShadow = invSmooth(-0.005, 0.026, sdRoundBox(artP - vec2(0.0, -0.010), artHalf + vec2(0.004, 0.006), 0.008));
  albedo *= (1.0 - 0.52 * artShadow * smoothstep(-0.002, 0.012, artOuterD));

  float artMask = invSmooth(-0.002, 0.003, artOuterD);
  if (artMask > 0.001) {
    vec2 canvasHalf = artHalf - vec2(0.024, 0.022);
    float innerD = sdRoundBox(artP, canvasHalf, 0.002);
    float filletD = sdRoundBox(artP, canvasHalf + vec2(0.0055, 0.0055), 0.002);
    float inCanvas = invSmooth(-0.0015, 0.002, innerD);
    float inFillet = clamp(invSmooth(-0.0015, 0.002, filletD) - inCanvas, 0.0, 1.0);

    // Sculpted mitered dark espresso walnut picture frame
    vec4 fWood = texture(uWoodAlb, artP * 2.8 + vec2(0.4, 0.2));
    vec3 frameCol = fWood.rgb * 0.58;
    float edgeBevel = clamp(abs(artP.x) / artHalf.x - abs(artP.y) / artHalf.y, -1.0, 1.0);
    vec2 frameNorm = abs(artP.x) / artHalf.x > abs(artP.y) / artHalf.y
      ? vec2(sign(artP.x) * 0.35, 0.05)
      : vec2(0.05, sign(artP.y) * 0.35);

    // Subtle antique-gold gilded inner liner
    vec3 goldCol = vec3(0.24, 0.175, 0.068) * (0.85 + 0.15 * sin(artP.x * 90.0 + artP.y * 90.0));

    // Painterly Alpine Twilight Mountain & Pine Valley Oil Canvas (rich gallery brushwork, zero sandy noise!)
    vec2 cuv = artP / canvasHalf * 0.5 + 0.5; // 0..1 inside painting
    float brush = fbm3(cuv * vec2(18.0, 12.0) + vec2(1.4, 3.2));
    float linen = (tNoise(cuv * vec2(110.0, 110.0)) - 0.5) * 0.008;
    // Dusk sky: deep Prussian-slate zenith melting into glowing amber-gold & rose twilight behind peaks
    vec3 pSkyTop = vec3(0.014, 0.024, 0.050);
    vec3 pSkyMid = vec3(0.068, 0.054, 0.072);
    vec3 pSkyHor = vec3(0.245, 0.125, 0.056);
    vec3 oilCol = mix(pSkyHor, pSkyMid, smoothstep(0.28, 0.62, cuv.y + (brush - 0.5) * 0.06));
    oilCol = mix(oilCol, pSkyTop, smoothstep(0.56, 0.96, cuv.y));
    // Soft glowing twilight clouds catching alpine sunset
    float pCloud = smoothstep(0.45, 0.76, fbm3(cuv * vec2(5.5, 9.5) + vec2(2.2, 0.5))) * smoothstep(0.40, 0.66, cuv.y) * invSmooth(0.76, 0.95, cuv.y);
    oilCol = mix(oilCol, vec3(0.25, 0.145, 0.088), pCloud * 0.48);
    // Distant dramatic snow-capped alpine range with warm alpenglow highlights
    float mFar = 0.40 + 0.25 * ridgedFbm(vec2(cuv.x * 2.8 + 1.1, 0.6)) * (0.65 + 0.55 * sin(cuv.x * 3.14159));
    float mFarM = invSmooth(mFar - 0.008, mFar + 0.008, cuv.y);
    float mSnow = smoothstep(mFar - 0.11, mFar - 0.01, cuv.y) * smoothstep(0.32, 0.72, brush);
    vec3 mFarCol = mix(vec3(0.026, 0.036, 0.058), vec3(0.210, 0.175, 0.150), mSnow * 0.82);
    oilCol = mix(oilCol, mFarCol, mFarM);
    // Mid-distance deep evergreen alpine shoulder
    float mMid = 0.28 + 0.15 * ridgedFbm(vec2(cuv.x * 4.0 + 4.7, 1.8));
    float mMidM = invSmooth(mMid - 0.007, mMid + 0.007, cuv.y);
    oilCol = mix(oilCol, mix(vec3(0.014, 0.022, 0.030), vec3(0.044, 0.052, 0.054), brush * 0.65), mMidM);
    // Still alpine mirror lake reflecting warm golden twilight sky
    float pLake = invSmooth(0.24, 0.27, cuv.y) * smoothstep(0.09, 0.13, cuv.y);
    vec3 lakeRefl = mix(vec3(0.022, 0.032, 0.048), vec3(0.185, 0.105, 0.054), exp(-sq((cuv.x - 0.50) * 2.6)) * 0.72);
    oilCol = mix(oilCol, lakeRefl, pLake * 0.88);
    // Dark foreground pine silhouettes framing left & right edges of painting
    float pTrees = 0.12 + (0.20 * smoothstep(0.16, 0.48, abs(cuv.x - 0.50))) * (0.45 + 0.55 * fract(sin(floor(cuv.x * 42.0) * 43.1) * 91.7)) * (0.65 + 0.35 * fbm3(cuv * 20.0));
    float pTreeM = invSmooth(pTrees - 0.007, pTrees + 0.007, cuv.y);
    oilCol = mix(oilCol, vec3(0.010, 0.016, 0.015), pTreeM);
    // Subtle aged museum varnish vignette & fine brushwork
    float artVig = 1.0 - 0.28 * dot((cuv - 0.5) * 1.42, (cuv - 0.5) * 1.42);
    oilCol = max(oilCol + linen, vec3(0.0)) * clamp(artVig, 0.58, 1.0);

    vec3 finalArt = mix(frameCol, goldCol, inFillet);
    finalArt = mix(finalArt, oilCol, inCanvas);
    vec2 artNorm = mix(frameNorm, vec2((brush - 0.5) * 0.18, (linen) * 1.2), inCanvas);
    float artRough = mix(0.46, mix(0.26, 0.58, inCanvas), max(inFillet, inCanvas));
    float artGloss = mix(0.28, mix(0.72, 0.18, inCanvas), max(inFillet, inCanvas));

    albedo = mix(albedo, finalArt, artMask);
    normalXY = mix(normalXY, artNorm, artMask);
    rough = mix(rough, artRough, artMask);
    gloss = mix(gloss, artGloss, artMask);
    exposure = mix(exposure, mix(0.68, 0.78, inCanvas), artMask);
  }

  // 5b) Left Mantle: Staggered Duo of Beeswax Pillar Candles on Hammered Brass Saucers
  for (int ci = 0; ci < 2; ci++) {
    vec2 cOff = ci == 0 ? vec2(-0.345, mantleY + 0.026) : vec2(-0.292, mantleY + 0.026);
    float cH  = ci == 0 ? 0.036 : 0.024;
    float cW  = ci == 0 ? 0.0145 : 0.013;
    vec2 cP = hp - cOff;
    float candleBody = sdRoundBox(cP - vec2(0.0, cH + 0.009), vec2(cW, cH), 0.0035);
    float candleBase = sdRoundBox(cP - vec2(0.0, 0.006), vec2(cW + 0.009, 0.006), 0.0025);
    float candleM = invSmooth(-0.0018, 0.0025, candleBody);
    float brassM  = invSmooth(-0.0018, 0.0025, candleBase);
    if (brassM > 0.001) {
      albedo = mix(albedo, vec3(0.24, 0.17, 0.065), brassM);
      normalXY = mix(normalXY, vec2(cP.x * 20.0, 0.25), brassM);
      rough = mix(rough, 0.24, brassM);
      gloss = mix(gloss, 0.76, brassM);
      exposure = mix(exposure, 0.74, brassM);
    }
    if (candleM > 0.001) {
      albedo = mix(albedo, vec3(0.48, 0.42, 0.33), candleM);
      normalXY = mix(normalXY, vec2(cP.x * 40.0, 0.14), candleM);
      rough = mix(rough, 0.62, candleM);
      gloss = mix(gloss, 0.22, candleM);
      exposure = mix(exposure, 0.86, candleM);
    }
  }

  // 5b2. Round wall clock on the chimney breast, right of the painting. Its centre is the shared moon
  //      position, so the tap that switches scenes lands on the clock here. Drawn after the painting
  //      so the painting's wall shadow does not darken it.
  float clkFit = fireplaceClockFit(aspect);
  float clkR = fireplaceClockRadius(aspect);
  vec2 wq = hp - vec2((MOON_POS.x - 0.50) * aspect, MOON_POS.y - 0.172);
  float wcD = length(wq);
  if (clkFit > 0.001 && wcD < clkR + 0.05) {
    // Wall shadow thrown up and away from the fire below
    float wcSh = invSmooth(clkR - 0.006, clkR + 0.020, length(wq - vec2(0.006, 0.011)));
    albedo *= (1.0 - 0.50 * wcSh * clkFit * smoothstep(clkR - 0.002, clkR + 0.003, wcD));
    float wcMask = invSmooth(clkR - 0.0015, clkR + 0.0015, wcD) * clkFit;
    if (wcMask > 0.001) {
      // Walnut case, thin brass bezel, aged parchment dial
      float bezelR = clkR * 0.84;
      float dialR = clkR * 0.76;
      float inBezel = invSmooth(bezelR - 0.0012, bezelR + 0.0012, wcD);
      float inDial = invSmooth(dialR - 0.0010, dialR + 0.0010, wcD);
      vec2 rn = wq / max(wcD, 1e-4);

      float caseT = clamp((wcD - bezelR) / (clkR - bezelR), 0.0, 1.0);
      vec4 cWood = texture(uWoodAlb, wq * 3.2 + vec2(0.7, 0.3));
      vec3 caseCol = cWood.rgb * 0.52 * (1.0 - 0.45 * sq(caseT * 2.0 - 1.0));
      vec3 brass = vec3(0.36, 0.25, 0.09) * (0.70 + 0.30 * smoothstep(-0.8, 0.8, -rn.y));

      vec3 face = vec3(0.40, 0.355, 0.28) * (0.80 + 0.20 * invSmooth(0.0, dialR, wcD));
      // Only on the dial ring and away from the centre: atan(0, 0) is undefined.
      float ang = wcD > 1e-4 ? atan(wq.y, wq.x) : 0.0;
      float ringBand = smoothstep(dialR * 0.80, dialR * 0.84, wcD) * invSmooth(dialR * 0.92, dialR * 0.95, wcD);
      float hourTick = smoothstep(0.965, 0.990, cos(ang * 12.0)) * ringBand;
      float minTick = smoothstep(0.90, 0.99, cos(ang * 60.0)) * smoothstep(dialR * 0.88, dialR * 0.90, wcD) * invSmooth(dialR * 0.92, dialR * 0.95, wcD) * 0.45;
      // 10:10, the classic clock-face pose
      float handH = invSmooth(0.0017, 0.0029, sdSegment(wq, vec2(0.0), vec2(-0.47, 0.27) * dialR * 0.95));
      float handM = invSmooth(0.0011, 0.0021, sdSegment(wq, vec2(0.0), vec2(0.62, 0.50) * dialR * 0.95));
      float pin = invSmooth(0.0020, 0.0032, wcD);
      face = mix(face, vec3(0.030, 0.022, 0.018), clamp(max(hourTick, minTick) * 0.85 + max(max(handH, handM), pin), 0.0, 1.0));

      vec3 clkCol = mix(caseCol, mix(brass, face, inDial), inBezel);
      albedo = mix(albedo, clkCol, wcMask);
      normalXY = mix(normalXY, mix(rn * (caseT * 2.0 - 1.0) * 0.60, mix(rn * 0.50, wq * 2.0, inDial), inBezel), wcMask);
      rough = mix(rough, mix(cWood.a, mix(0.30, 0.42, inDial), inBezel), wcMask);
      gloss = mix(gloss, mix(0.34, mix(0.72, 0.30, inDial), inBezel), wcMask);
      exposure = mix(exposure, mix(0.80, 0.84, inBezel), wcMask);
    }
  }

  // 5c) Right Mantle: petite smoked-glass hurricane lamp (the clock hangs on the wall above, see 5b2)
  vec2 lP = hp - vec2(0.330, mantleY + 0.026);
  float glassBody = sdRoundBox(lP - vec2(0.0, 0.038), vec2(0.016, 0.030), 0.0035);
  float glassBase = sdRoundBox(lP - vec2(0.0, 0.0055), vec2(0.020, 0.0055), 0.0025);
  float glassM = invSmooth(-0.0018, 0.0025, glassBody);
  float gBaseM = invSmooth(-0.0018, 0.0025, glassBase);
  if (glassM > 0.001) {
    float rimGlass = smoothstep(0.009, 0.015, abs(lP.x));
    vec3 gCol = mix(albedo * 0.60 + vec3(0.014), vec3(0.14, 0.12, 0.11), rimGlass * 0.75);
    albedo = mix(albedo, gCol, glassM * 0.85);
    normalXY = mix(normalXY, vec2(lP.x * 42.0, 0.08), glassM);
    rough = mix(rough, 0.12, glassM);
    gloss = mix(gloss, 0.86, glassM);
    exposure = mix(exposure, 0.84, glassM);
  }
  if (gBaseM > 0.001) {
    albedo = mix(albedo, vec3(0.22, 0.16, 0.065), gBaseM);
    normalXY = mix(normalXY, vec2(lP.x * 22.0, 0.22), gBaseM);
    rough = mix(rough, 0.24, gBaseM);
    gloss = mix(gloss, 0.76, gBaseM);
    exposure = mix(exposure, 0.75, gBaseM);
  }

  // 5d) Flanking Recessed Brick Alcoves: Pair of Warm Antique Wrought-Iron & Frosted-Amber Wall Sconces!
  for (int si = 0; si < 2; si++) {
    float sx = si == 0 ? -0.695 : 0.695;
    vec2 sP = hp - vec2(sx, 0.510);
    if (abs(sP.x) < 0.08 && abs(sP.y) < 0.12) {
      float sBack = sdRoundBox(sP - vec2(0.0, -0.022), vec2(0.018, 0.044), 0.008);
      float sStem = sdSegment(sP, vec2(0.0, -0.040), vec2(0.0, 0.004)) - 0.005;
      float ironS = invSmooth(-0.0018, 0.0025, min(sBack, sStem));
      // Tapered frosted linen/amber glass sconce shade
      float shadeW = mix(0.028, 0.018, clamp((sP.y + 0.004) / 0.064, 0.0, 1.0));
      float sShade = sdRoundBox(sP - vec2(0.0, 0.028), vec2(shadeW, 0.032), 0.004);
      float shadeM = invSmooth(-0.0018, 0.0025, sShade);
      if (ironS > 0.001) {
        albedo = mix(albedo, vec3(0.020, 0.018, 0.019), ironS);
        normalXY = mix(normalXY, vec2(sP.x * 22.0, 0.15), ironS);
        rough = mix(rough, 0.42, ironS);
        gloss = mix(gloss, 0.35, ironS);
        exposure = mix(exposure, 0.55, ironS);
      }
      if (shadeM > 0.001) {
        // Warm cream-amber parchment glass shade (lit dynamically from within in scene.glsl.js!)
        float centerWarm = invSmooth(0.0, 0.032, length(sP - vec2(0.0, 0.022)));
        vec3 shCol = mix(vec3(0.24, 0.15, 0.065), vec3(0.46, 0.32, 0.14), centerWarm);
        albedo = mix(albedo, shCol, shadeM);
        normalXY = mix(normalXY, vec2(sP.x * 28.0, 0.12), shadeM);
        rough = mix(rough, 0.55, shadeM);
        gloss = mix(gloss, 0.18, shadeM);
        exposure = mix(exposure, 0.90, shadeM);
      }
    }
  }

  // 6. Hanging Cast-Iron Kettle inside right side of hearth (scaled to match pulled-back firebox!)
  vec2 kP = vec2(hp.x - 0.136, hp.y - 0.084);
  float kHook = sdSegment(hp, vec2(0.136, 0.118), vec2(0.162, 0.268)) - 0.0036;
  float kBody = length(kP * vec2(1.0, 1.18)) - 0.037;
  float kSpout = sdSegment(kP, vec2(-0.028, 0.002), vec2(-0.055, 0.021)) - 0.0062;
  float kHandle = abs(length(kP - vec2(0.0, 0.019)) - 0.035) - 0.0040;
  kHandle = max(kHandle, -kP.y + 0.010);
  float kettleD = min(min(kBody, kSpout), min(kHandle, kHook));
  float kettleM = invSmooth(-0.002, 0.0035, kettleD) * hearthMask;
  if (kettleM > 0.001) {
    vec2 kNorm = normalize(kP + vec2(0.0001)) * 0.75;
    albedo = mix(albedo, vec3(0.028, 0.026, 0.028), kettleM);
    normalXY = mix(normalXY, kNorm, kettleM);
    rough = mix(rough, 0.32, kettleM);
    gloss = mix(gloss, 0.65, kettleM);
    exposure = mix(exposure, 1.0, kettleM);
  }

  // 7. Perspective Natural Split-Slate Flagstone Hearth Floor (wider pulled-back slate apron!)
  float floorMask = invSmooth(0.158, 0.170, uv.y);
  if (floorMask > 0.001) {
    float perspZ = 0.24 / max(0.198 - uv.y, 0.024);
    vec2 slabUv = vec2((uv.x - 0.5) * aspect * perspZ * 0.38, perspZ * 0.26);
    vec4 stAlb = texture(uStoneAlb, slabUv);
    vec4 stNor = texture(uStoneNor, slabUv);
    float fgFalloff = smoothstep(0.0, 0.12, uv.y) * 0.35 + 0.65;
    vec3 slabCol = stAlb.rgb * vec3(0.58, 0.56, 0.54) * (0.48 + 0.52 * stNor.a) * fgFalloff;

    vec2 sN = (stNor.rg * 2.0 - 1.0) * 0.36;
    vec2 fNorm = vec2(sN.x, 0.72 + sN.y * 0.30);
    albedo = mix(albedo, slabCol, floorMask);
    normalXY = mix(normalXY, fNorm, floorMask);
    rough = mix(rough, clamp(stAlb.a * 0.78, 0.42, 0.88), floorMask);
    gloss = mix(gloss, 0.24, floorMask);
    exposure = mix(exposure, 0.84, floorMask);
  }

  // Soft architectural corner AO seam where hearth flagstone meets brick wall & stone surround
  float wallFloorAO = exp(-sq((uv.y - 0.164) * 40.0)) * (1.0 - hearthMask * 0.65);
  albedo *= (1.0 - 0.48 * wallFloorAO);
  exposure *= (1.0 - 0.28 * wallFloorAO);

  // 8. Right Cast-Iron Fireplace Tool Stand (pulled-back proportion)
  vec2 tP = vec2((uv.x - 0.805) * aspect, uv.y - 0.106);
  if (abs(tP.x) < 0.12 && tP.y > -0.05 && tP.y < 0.27) {
    float toolBaseSh = invSmooth(0.016, 0.064, length(vec2((tP.x - 0.012) * 0.82, (tP.y + 0.008) * 3.6)));
    albedo *= (1.0 - 0.58 * toolBaseSh);
    exposure *= (1.0 - 0.36 * toolBaseSh);

    float baseD = sdRoundBox(tP - vec2(0.0, 0.002), vec2(0.039, 0.010), 0.0035);
    float poleD = sdSegment(tP, vec2(0.0, 0.005), vec2(0.0, 0.218)) - 0.0055;
    float finialD = length(tP - vec2(0.0, 0.225)) - 0.0085;
    float pokerD = sdSegment(tP, vec2(-0.019, 0.020), vec2(-0.016, 0.200)) - 0.0042;
    float shovelHead = sdRoundBox(tP - vec2(0.019, 0.032), vec2(0.0115, 0.016), 0.0035);
    float shovelD = min(sdSegment(tP, vec2(0.019, 0.043), vec2(0.016, 0.200)) - 0.0040, shovelHead);
    float topBar = sdSegment(tP, vec2(-0.023, 0.206), vec2(0.023, 0.206)) - 0.0044;
    float toolD = min(min(min(baseD, poleD), finialD), min(min(pokerD, shovelD), topBar));
    float toolM = invSmooth(-0.0018, 0.0022, toolD);
    if (toolM > 0.001) {
      float ironShade = 0.65 + 0.35 * invSmooth(-0.03, 0.03, tP.x);
      albedo = mix(albedo, vec3(0.014, 0.013, 0.015) * ironShade, toolM);
      normalXY = mix(normalXY, vec2(-0.36, 0.14), toolM);
      rough = mix(rough, 0.62, toolM);
      gloss = mix(gloss, 0.14, toolM);
      exposure = mix(exposure, 0.26, toolM);
    }
  }

  // 9. Left Indoor Abundant 11-Log Stacked Woodpile in wider matte wrought-iron log cradle
  blendWoodpile(uv, aspect, vec2(0.158, 0.128), 0.78, 0.0, true, albedo, normalXY, rough, gloss, exposure);

  outAlbedo = vec4(albedo, gloss);
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}
#endif

// =========================================================================
// THEME 1: Lofoten / Tromso Arctic Fjord (24mm Wide-Angle)
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 1
// Where the shore spruces grow (by screen x), and the gap kept clear around the far cabins. The
// woodland loop and the moon shadows on the snow both read these, so the shadows fall under trees.
float auroraSpruceZone(float x) {
  return smoothstep(0.20, 0.35, abs(x - 0.52));
}
float auroraCabinClear(float x) {
  return 1.0 - 0.85 * exp(-sq((x - 0.755) / 0.068));
}

// Moonlit rock and snow on one mountain range (layer 0 far, 1 near). peak = skyline height at this x,
// slope = skyline gradient. Faces turned toward the moon are lit, wherever the moon is; a fixed light
// side would light the wrong flank on one of the two massifs. Snow follows the fall line in couloirs
// and lies on ledges between rock steps, with crisp edges: soft edges read as mist, not snow.
vec3 lofotenRockSnow(vec2 uv, float mx, float peak, float slope, float layer) {
  float rel = clamp((peak - uv.y) / 0.20, 0.0, 1.0);
  float side = MOON_POS.x > uv.x ? 1.0 : -1.0;
  float sl = clamp(slope, -1.6, 1.6);
  float warp = (fbm3(vec2(mx * 2.6 + layer * 7.1, uv.y * 3.0)) - 0.5);
  // Shear along the flank so couloirs run down and outward, not straight down the screen
  float fx = mx * (13.0 + 6.0 * layer) - sl * (peak - uv.y) * 9.0 + warp * 0.9;
  float fy = uv.y * 5.0 + layer * 4.0;
  float fall = ridgedFbm(vec2(fx, fy));
  float fallSide = ridgedFbm(vec2(fx + side * 0.30, fy));
  float fine = ridgedFbm(vec2(fx * 2.6 + 3.1, fy * 2.2));
  float grain = fbm3(vec2(mx * 48.0, uv.y * 60.0));
  // Fine rock detail. Interpolated value noise alone gives soft blobs that read as brush strokes;
  // a ridged fine layer gives the crisp cracks and broken snow edges a photograph shows.
  float crack = ridgedFbm(vec2(mx * 120.0 + layer * 9.0, uv.y * 150.0));
  // The same fine relief lit from the moon side: small facets catch light or fall into shade
  float crackSide = ridgedFbm(vec2(mx * 120.0 + layer * 9.0 + side * 0.9, uv.y * 150.0 + 0.6));
  float facetLight = clamp(0.5 + (crackSide - crack) * 2.2, 0.0, 1.0);

  float lit = clamp(0.5 - sl * side * 0.62 + (fallSide - fall) * 2.4 + (grain - 0.5) * 0.20, 0.0, 1.0);
  float snowRaw = fall * 0.95 + (fine - 0.5) * 0.30 + (1.0 - rel) * 0.30 + (grain - 0.5) * 0.20 + (crack - 0.45) * 0.28 - 0.74;
  float snow = smoothstep(0.0, 0.05, snowRaw);
  // Summit cap, broken by rock
  snow = max(snow, invSmooth(0.0, 0.030, peak - uv.y) * smoothstep(0.40, 0.65, fall + grain * 0.3));

  vec3 rock = mix(vec3(0.005, 0.008, 0.013), vec3(0.030, 0.036, 0.048), lit * 0.45 + facetLight * 0.35 + crack * 0.20);
  // Rock darkens in the gullies between buttresses
  rock *= 0.65 + 0.55 * fine;
  vec3 snowCol = mix(vec3(0.026, 0.040, 0.068), vec3(0.128, 0.166, 0.214), smoothstep(0.12, 0.88, lit));
  // Wind-scoured snow: the crust shows fine texture too, slightly darker in the cracks
  snowCol *= 0.80 + 0.30 * facetLight;
  vec3 col = mix(rock, snowCol, snow);
  // Thin moonlit edge on the skyline, only where the crest faces the moon
  col += vec3(0.040, 0.060, 0.076) * smoothstep(peak - 0.005, peak, uv.y) * smoothstep(0.45, 0.85, lit);
  return col;
}

void bakeLofotenAurora(vec2 uv, float aspect) {
  float mx = uv.x * aspect;

  // 1. Deep Velvet Arctic Night Sky + Subtle Milky Way + Crisp Constellations (high contrast behind silk aurora!)
  vec3 skyTop = vec3(0.003, 0.008, 0.024);
  vec3 skyMid = vec3(0.009, 0.024, 0.052);
  vec3 skyHor = vec3(0.020, 0.058, 0.094);
  vec3 albedo = mix(skyHor, skyMid, smoothstep(0.25, 0.58, uv.y));
  albedo = mix(albedo, skyTop, smoothstep(0.54, 1.0, uv.y));
  vec2 normalXY = vec2(0.0);
  float rough = 1.0;
  float gloss = 0.0;
  float exposure = 0.0; // Sky receives zero campfire light

  if (uv.y > 0.24) {
    float skyFade = smoothstep(0.26, 0.54, uv.y);
    float mwDist = abs((uv.x - 0.62) * 0.68 + (uv.y - 0.72) * 0.72);
    float mwCore = exp(-mwDist * 5.2);
    float mw = mwCore * fbm3(vec2(mx * 3.4, uv.y * 3.4)) * 0.055;
    albedo += vec3(0.32, 0.48, 0.74) * mw * skyFade;
    vec2 moonMp = vec2((uv.x - MOON_POS.x) * aspect, uv.y - MOON_POS.y);
    float moonStarOccl = 1.0 - moonDiscMask(moonMp, MOON_REF_R);
    albedo += evalOrganicStarfield(uv, aspect, mwCore * 0.85, skyFade, moonStarOccl);
    albedo += evalRealConstellations(uv, aspect, skyFade * 0.78, moonStarOccl);
    albedo = applyCrescentMoon(albedo, moonMp, MOON_REF_R);
  }

  // 2. Photographic Nocturnal Lofoten / Reinefjord Granite Massif
  //    Moody dark Nordic obsidian-granite walls etched with fine branching glacial snow veins & polar mist!
  vec2 peaks = evalLofotenPeaks(uv.x, mx);
  float farPeak = peaks.x;
  float nearPeak = peaks.y;
  float epsM = 0.010;

  // Far range: hazier and bluer than the near range (air between them), same rock and snow logic.
  float farMask = invSmooth(farPeak - 0.0015, farPeak + 0.0015, uv.y);
  if (farMask > 0.001) {
    float fL = evalLofotenPeaks(uv.x - epsM, (uv.x - epsM) * aspect).x;
    float fR = evalLofotenPeaks(uv.x + epsM, (uv.x + epsM) * aspect).x;
    vec3 farCol = lofotenRockSnow(uv, mx, farPeak, (fR - fL) / (2.0 * epsM), 0.0);
    float farRel = clamp((farPeak - uv.y) / 0.21, 0.0, 1.0);
    farCol = mix(farCol, vec3(0.030, 0.050, 0.080), 0.30 + 0.34 * smoothstep(0.15, 0.95, farRel));
    albedo = mix(albedo, farCol, farMask);
  }

  float nearMask = invSmooth(nearPeak - 0.0015, nearPeak + 0.0015, uv.y);
  if (nearMask > 0.001) {
    float nL = evalLofotenPeaks(uv.x - epsM, (uv.x - epsM) * aspect).y;
    float nR = evalLofotenPeaks(uv.x + epsM, (uv.x + epsM) * aspect).y;
    vec3 nearCol = lofotenRockSnow(uv, mx, nearPeak, (nR - nL) / (2.0 * epsM), 1.0);
    float nearRel = clamp((nearPeak - uv.y) / 0.19, 0.0, 1.0);
    nearCol = mix(nearCol, vec3(0.024, 0.040, 0.066), 0.16 * nearRel);

    // Dark boreal timberline foothills carpeting the lowest mountain skirt above the far fjord bank
    float foothillLine = 0.284 + 0.038 * fbm3(vec2(mx * 9.5 + 1.4, 2.2)) * smoothstep(0.05, 0.26, abs(uv.x - 0.50));
    float foothillM = invSmooth(foothillLine - 0.010, foothillLine + 0.007, uv.y);
    float pineTex = fbm3(vec2(mx * 54.0, uv.y * 62.0));
    nearCol = mix(nearCol, mix(vec3(0.0035, 0.010, 0.018), vec3(0.014, 0.032, 0.046), pineTex * 0.55), foothillM * 0.84);

    // Delicate luminous polar mist hovering just above the far fjord waterline
    float baseMist = invSmooth(0.272, 0.332, uv.y) * (0.48 + 0.52 * fbm3(vec2(mx * 4.5, uv.y * 12.0)));
    nearCol = mix(nearCol, vec3(0.024, 0.066, 0.102), baseMist * 0.45);
    albedo = mix(albedo, nearCol, nearMask);
  }

  // 3. Calm Arctic Fjord Lake (uv.y: shoreH .. lakeTop, organic sweeping cove contour!)
  float lakeTop = 0.278;
  float shoreH = evalAuroraShore(uv.x, mx);
  float lakeMask = invSmooth(lakeTop - 0.0022, lakeTop + 0.0022, uv.y)
                 * smoothstep(shoreH - 0.0028, shoreH + 0.0028, uv.y);
  if (lakeMask > 0.001) {
    vec3 waterBase = mix(vec3(0.005, 0.016, 0.034), vec3(0.010, 0.028, 0.052), smoothstep(shoreH, lakeTop, uv.y));
    // Calm water mirrors the mountains: a distant point at height H above the far shore appears H
    // below it. The mirrored range is darker than the real one (water reflects only part of the light).
    vec2 ruv = vec2(uv.x, 2.0 * lakeTop - uv.y);
    vec2 rPeaks = evalLofotenPeaks(ruv.x, mx);
    float rNear = invSmooth(rPeaks.y - 0.004, rPeaks.y + 0.004, ruv.y);
    float rFar = invSmooth(rPeaks.x - 0.004, rPeaks.x + 0.004, ruv.y);
    float mtnRefl = max(rNear, rFar);
    if (mtnRefl > 0.001) {
      float rLayer = rNear > 0.5 ? 1.0 : 0.0;
      float rPeak = rNear > 0.5 ? rPeaks.y : rPeaks.x;
      vec2 rL = evalLofotenPeaks(ruv.x - epsM, (ruv.x - epsM) * aspect);
      vec2 rR = evalLofotenPeaks(ruv.x + epsM, (ruv.x + epsM) * aspect);
      float rSlope = rNear > 0.5 ? (rR.y - rL.y) : (rR.x - rL.x);
      vec3 rCol = lofotenRockSnow(ruv, mx, rPeak, rSlope / (2.0 * epsM), rLayer);
      rCol = mix(rCol, vec3(0.020, 0.048, 0.080), 0.40 - 0.18 * rLayer);
      // The timbered foot of the range mirrors as a dark band along the far shore
      rCol *= 1.0 - 0.70 * invSmooth(0.284, 0.300, ruv.y);
      waterBase = mix(waterBase, rCol * 0.50 + waterBase * 0.30, mtnRefl);
    }
    albedo = mix(albedo, waterBase, lakeMask);
    normalXY = mix(normalXY, vec2(0.0), lakeMask);
    // Roughness carries the mirrored-mountain coverage to the scene pass, which hides the aurora
    // reflection there. Kept below the scene pass's onTree roughness threshold, or the lake would be
    // lit as spruce boughs.
    rough = mix(rough, 0.12 + 0.60 * mtnRefl, lakeMask);
    gloss = mix(gloss, 0.92, lakeMask);
    exposure = mix(exposure, 0.08, lakeMask);
  }

  // 3b. Distant Mist-Veiled Boreal Conifer Treeline along the Far Fjord Shoreline
  if (uv.y > lakeTop - 0.004 && uv.y < lakeTop + 0.048) {
    float farBayGap = smoothstep(0.08, 0.24, abs(uv.x - 0.50));
    float spireWave = pow(0.5 + 0.5 * sin(mx * 105.0 + fbm3(vec2(mx * 16.0, 2.5)) * 6.5), 2.8);
    float farForest = (0.005 + 0.018 * fbm3(vec2(mx * 18.0 + 3.1, 1.2)) + 0.013 * spireWave) * farBayGap;
    float ffMask = invSmooth(lakeTop + farForest - 0.0018, lakeTop + farForest + 0.0018, uv.y)
                 * smoothstep(lakeTop - 0.002, lakeTop + 0.002, uv.y) * smoothstep(0.003, 0.008, farForest);
    if (ffMask > 0.001) {
      vec3 farPine = mix(vec3(0.005, 0.014, 0.026), vec3(0.022, 0.052, 0.078), 0.34);
      albedo = mix(albedo, farPine, ffMask * 0.94);
      gloss = mix(gloss, 0.04, ffMask);
    }
  }

  // 4. Distant Norwegian Red Rorbuer fishing cabins on far shoreline (scale anchor!)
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
      vec3 snowRoof = vec3(0.12, 0.20, 0.26);
      vec3 col = mix(redCabin, snowRoof, smoothstep(cabH * 1.75, cabH * 2.05, cp.y));
      albedo = mix(albedo, col, cabM);
      gloss = mix(gloss, 0.05, cabM);
    }
  }

  // 5. Dense Interlocking Nocturnal Boreal Spruce Woodland Framing Left & Right Fjord Shores!
  //    5a) Smoothly tapered shadowed woodland understory mass (zero hard vertical cliff cutoff!)
  //    5b) 3 dense overlapping rows of wild irregular spruce crowns rising cleanly above the dark woods!
  float woodsEdgeJit = (fbm3(vec2(mx * 4.5, 1.9)) - 0.5) * 0.045;
  float woodsZone = smoothstep(0.24, 0.41, abs(uv.x - 0.52) + woodsEdgeJit);
  float woodsCabinClear = 1.0 - 0.88 * exp(-sq((uv.x - 0.755) / 0.065));
  if (woodsZone > 0.01 && uv.y > shoreH - 0.018 && uv.y < shoreH + 0.42) {
    float underH = woodsZone * woodsZone * (0.042 + 0.072 * fbm3(vec2(mx * 11.0 + 1.7, 2.1))) * woodsCabinClear;
    float jaggedTop = 0.014 * woodsZone * fbm3(vec2(mx * 46.0, uv.y * 38.0));
    float underMask = invSmooth(shoreH + underH + jaggedTop - 0.0028, shoreH + underH + jaggedTop + 0.0028, uv.y)
                    * smoothstep(shoreH - 0.008, shoreH + 0.003, uv.y)
                    // Where the woods thin out the understory is only a sliver; fade it so it has no edge
                    * smoothstep(0.01, 0.04, woodsZone);
    if (underMask > 0.001) {
      float uTex = fbm3(vec2(mx * 68.0, uv.y * 62.0));
      vec3 uCol = mix(vec3(0.004, 0.011, 0.018), vec3(0.012, 0.030, 0.040), uTex * 0.52);
      albedo = mix(albedo, uCol, underMask * 0.94);
      normalXY = mix(normalXY, vec2((uTex - 0.5) * 0.4, 0.3), underMask);
      rough = mix(rough, 0.90, underMask);
      gloss = mix(gloss, 0.04, underMask);
      exposure = mix(exposure, 0.14, underMask);
    }

    for (int row = 0; row < 3; row++) {
      float fRow = float(row);
      float spacing = row == 0 ? 0.030 : (row == 1 ? 0.048 : 0.078);
      float offset  = row == 0 ? 0.011 : (row == 1 ? 0.037 : 0.071);
      float baseId  = floor((mx + offset) / spacing);
      for (int nb = -1; nb <= 1; nb++) {
        float id = baseId + float(nb);
        float seed = hash21(vec2(id, fRow * 9.7 + 2.3));
        float hRnd = hash21(vec2(id, 5.1 + fRow * 3.1));
        float wRnd = hash21(vec2(id, 12.7 + fRow * 1.7));
        float clump = smoothstep(0.10, 0.62, tNoise(vec2(id * 0.34 + fRow * 3.1, 2.4)));
        if (clump < 0.12) continue;

        float centerX = (id + 0.5 + (seed - 0.5) * 0.72) * spacing - offset;
        float treeUvX = centerX / max(aspect, 0.5);
        float localZone = auroraSpruceZone(treeUvX);
        float cabinClear = auroraCabinClear(treeUvX);
        if (localZone < 0.14) continue;

        float treeShore = evalAuroraShore(treeUvX, centerX);
        float baseShift = (row == 0 ? 0.002 : (row == 1 ? -0.005 : -0.012)) + (seed - 0.5) * 0.005;
        float edgeWing = 1.0 + 0.42 * smoothstep(0.30, 0.48, abs(treeUvX - 0.52));
        float h = (0.074 + 0.165 * hRnd * (0.45 + 0.55 * clump)) * localZone * cabinClear * edgeWing * (row == 0 ? 0.68 : (row == 1 ? 0.96 : 1.24));
        if (h < 0.052) continue;
        float w = h * (0.21 + 0.08 * wRnd);
        vec2 lp = vec2(mx - centerX, uv.y - (treeShore + baseShift));
        if (lp.y < -0.008 || lp.y > h * 1.05 || abs(lp.x) > w * 1.42) continue;

        float tH = clamp(lp.y / max(h, 0.01), 0.0, 1.0);
        float sway = (seed - 0.5) * 0.024 * tH * tH;
        float dx = lp.x - sway;
        float adx = abs(dx);
        float sideSign = dx >= 0.0 ? 1.0 : -1.0;

        // Spruce: a narrow spire of drooping branch tiers. Outer bough tips hang lower than the inner
        // part, so the tiers read as chevrons; ragged needle tips break every edge.
        float frond = fbm4(vec2(lp.x * 165.0 - seed * 15.0, lp.y * 135.0 + lp.x * 42.0));
        float clumpNoise = fbm3(vec2(lp.x * 58.0 + seed * 23.0, lp.y * 54.0 + fRow * 11.0));
        float nTier = 8.0 + floor(seed * 5.0);
        float droop = 0.40 + 0.40 * wRnd;
        float tierCoord = (lp.y + adx * droop) / max(h, 0.01) * nTier + seed * 3.0
                        + (fbm3(vec2(lp.x * 70.0 + seed * 9.0, lp.y * 22.0)) - 0.5) * 0.9;
        float tierS = fract(tierCoord);            // 0 at a tier's lower edge, 1 at its top
        float tierRnd = hash21(vec2(id * 7.3 + floor(tierCoord), fRow + 4.0 * sideSign));
        float cone = pow(max(1.0 - tH, 0.0), 0.95) * smoothstep(0.0, 0.10, tH);
        float tierFlare = mix(1.0, 0.60, pow(tierS, 0.75)) * (0.66 + 0.68 * tierRnd);
        float halfW = w * cone * tierFlare * (0.92 + 0.16 * clumpNoise);
        // Needle-scale raggedness on top of the bough-scale one: a smooth edge reads as painted
        float needle = fbm3(vec2(lp.x * 520.0 + seed * 31.0, lp.y * 380.0 - lp.x * 90.0));
        float edgeDist = adx - halfW + (frond - 0.5) * w * 0.30 + (needle - 0.5) * w * 0.16;
        float foliageMask = invSmooth(-0.0016, 0.0016, edgeDist) * smoothstep(0.03, 0.08, tH) * invSmooth(0.97, 1.02, tH);

        float trunkW = w * 0.072 * (1.0 - tH * 0.78);
        float trunkMask = invSmooth(trunkW - 0.0014, trunkW + 0.0014, adx) * smoothstep(-0.004, 0.004, lp.y) * invSmooth(0.14, 0.24, tH);
        float treeMask = clamp(max(foliageMask, trunkMask), 0.0, 1.0);

        if (treeMask > 0.005) {
          // Snow rests on the upper face of each tier; the underside of a tier is in its own shadow.
          float snowField = fbm3(vec2(lp.x * 52.0 + seed * 17.0, lp.y * 62.0 - 2.1));
          float snowFrost = smoothstep(0.42, 0.80, tierS) * (1.0 - smoothstep(0.90, 1.0, tierS))
                          * smoothstep(0.50, 0.60, snowField * 0.45 + frond * 0.30 + needle * 0.25) * smoothstep(0.10, 0.50, tH) * foliageMask;
          float underShade = 0.68 + 0.32 * smoothstep(0.0, 0.40, tierS);

          // Night-adapted colours, not black: under a moon and an aurora a spruce shows its boughs.
          // Far row is hazier and bluer, near row darker and richer (depth without outlines).
          // Spruce green under moonlight is nearly grey; a saturated teal reads as paint.
          vec3 deepPine = row == 0 ? vec3(0.028, 0.038, 0.048) : (row == 1 ? vec3(0.018, 0.026, 0.028) : vec3(0.013, 0.020, 0.021));
          vec3 midPine  = row == 0 ? vec3(0.048, 0.062, 0.072) : vec3(0.040, 0.056, 0.054);
          vec3 snowTint = row == 0 ? vec3(0.070, 0.100, 0.135) : (row == 1 ? vec3(0.100, 0.138, 0.180) : vec3(0.122, 0.162, 0.208));

          vec3 col = mix(deepPine, midPine, smoothstep(0.36, 0.84, frond) * 0.62);
          // Bough clusters shade the gaps between them; needle texture breaks up the clusters
          col *= (0.70 + 0.40 * clumpNoise) * (0.72 + 0.56 * needle) * underShade;
          col = mix(col, snowTint, snowFrost * (0.62 + 0.12 * fRow));
          // Moon key: a cool edge on the side of each crown that faces the moon
          float moonSide = MOON_POS.x > treeUvX ? 1.0 : -1.0;
          float moonEdge = smoothstep(0.25, 1.0, adx / max(halfW, 1e-4)) * step(0.0, sideSign * moonSide);
          col += vec3(0.020, 0.032, 0.050) * moonEdge * smoothstep(0.12, 0.70, tH) * (0.45 + 0.55 * clumpNoise) * foliageMask;
          // Delicate nocturnal aurora top-bough sheen strictly inside upper needles (ZERO bright sticker halo outline!)
          float topSheen = smoothstep(0.46, 0.96, tH) * smoothstep(0.55, 0.88, frond) * foliageMask;
          col += vec3(0.006, 0.028, 0.030) * topSheen * (0.28 + 0.25 * fRow);

          if (trunkMask > foliageMask) {
            col = vec3(0.016, 0.013, 0.012);
          }
          if (row == 0) {
            col = mix(col, vec3(0.018, 0.048, 0.074), 0.32 * (1.0 - tH * 0.30));
          }

          float fireSide = invSmooth(0.18, 0.46, abs(treeUvX - 0.52));
          albedo = mix(albedo, col, treeMask * 0.98);
          normalXY = mix(normalXY, vec2(sideSign * 0.36 + (clumpNoise - 0.5) * 0.24, 0.34), treeMask);
          rough = mix(rough, 0.90, treeMask);
          gloss = mix(gloss, 0.04, treeMask);
          exposure = mix(exposure, (row == 0 ? 0.10 : (row == 1 ? 0.22 : 0.36)) * (0.35 + 0.65 * fireSide), treeMask);
        }
      }
    }
  }

  // 6. Photorealistic Perspective-Projected Sculpted Arctic Snowfield (3D Sastrugi Drifts + Woodland Grounding Shadows!)
  vec2 fireUv = FIRE_POS_1;
  float groundMask = invSmooth(shoreH - 0.0028, shoreH + 0.0028, uv.y);
  if (groundMask > 0.001) {
    // True perspective-foreshortened ground plane with bounded horizon compression (zero radial stretching!)
    float viewDist = max(shoreH + 0.055 - uv.y, 0.042);
    float perspZ = min(0.16 / viewDist, 3.6);
    float perspX = (uv.x - 0.50) * aspect * (0.58 + 0.42 * perspZ * 0.34);

    // Multi-scale sculpted wind-carved snowbanks + crisp powdery snow micro-relief (zero radial streaks!)
    vec2 bankUv = vec2(perspX * 1.10 + perspZ * 0.12, perspZ * 0.40);
    vec2 sastrugiUv = vec2(perspX * 4.8 + perspZ * 0.45, perspZ * 1.45);
    vec2 powderUv = vec2(mx * 16.0, uv.y * 42.0);
    float eH = 0.032;
    // Wind ripples: long parallel crests across the ground plane, bent by the drifts
    float ripW = fbm3(bankUv * 1.7 + 4.2) * 9.0;
    // Ripples come in patches, not as one even field
    float ripA = 0.034 * smoothstep(0.38, 0.72, fbm3(bankUv * 0.9 + 7.3));
    vec2 ripD = vec2(1.15, 0.85) * 30.0;
    float h0 = fbm4(bankUv) * 0.46 + fbm3(sastrugiUv) * 0.12 + fbm3(powderUv) * 0.12 + sin(dot(vec2(perspX, perspZ), ripD) + ripW) * ripA;
    float hX = fbm4(bankUv + vec2(eH, 0.0)) * 0.46 + fbm3(sastrugiUv + vec2(eH * 2.2, 0.0)) * 0.12 + fbm3(powderUv + vec2(0.16, 0.0)) * 0.12 + sin(dot(vec2(perspX + 0.02, perspZ), ripD) + ripW) * ripA;
    float hY = fbm4(bankUv + vec2(0.0, eH)) * 0.46 + fbm3(sastrugiUv + vec2(0.0, eH * 2.2)) * 0.12 + fbm3(powderUv + vec2(0.0, 0.16)) * 0.12 + sin(dot(vec2(perspX, perspZ + 0.02), ripD) + ripW) * ripA;
    vec2 snowNorm = clamp(vec2((h0 - hX) * 5.2, 0.54 + (h0 - hY) * 4.4), vec2(-0.88), vec2(0.88));

    // Authentic nocturnal snow albedo: deep cobalt-indigo drift hollows vs velvety aurora-silver snow crests!
    float crest = smoothstep(0.24, 0.80, h0);
    float depthFade = smoothstep(0.0, shoreH, uv.y);
    // Moonlight on the drifts: the moon is ahead and high, so faces turned away from the viewer are
    // lit and the near faces of ripples and drifts fall into soft blue shade. Shading comes from the
    // relief, not from blotchy tone noise, which reads as mist.
    float moonLit = clamp(0.58 + dot(snowNorm - vec2(0.0, 0.54), vec2(0.30, 0.95)) * 1.25, 0.0, 1.0);
    vec3 troughCol = vec3(0.012, 0.030, 0.064);
    vec3 crestCol  = vec3(0.074, 0.146, 0.200);
    vec3 coldSnow = mix(troughCol, crestCol, moonLit * 0.78 + crest * 0.22) * (0.82 + 0.22 * depthFade);
    // The moon is ahead of the viewer, so snow toward it shows a broad forward-scatter sheen
    float sheenCol = exp(-sq((uv.x - MOON_POS.x) * aspect * 2.4)) * smoothstep(0.02, shoreH, uv.y);
    coldSnow += vec3(0.020, 0.032, 0.044) * sheenCol * (0.4 + 0.6 * crest);
    // Wind-packed crust: fine tonal grain that follows the ground plane, so the snow is not a smooth gradient
    coldSnow *= 0.92 + 0.16 * fbm3(vec2(perspX * 34.0 + 2.7, perspZ * 19.0));
    // Snow grain laid on the ground plane: coarse near the viewer, fine toward the shore. Without it
    // the snow is a smooth gradient and reads as painted. Ridged noise gives crisp crust edges.
    float snowGrain = ridgedFbm(vec2(perspX * 90.0, perspZ * 52.0));
    coldSnow *= 0.84 + 0.30 * snowGrain;

    // Grounding shadow cast onto the snowbank beneath the left & right spruce woods!
    float treeGroundAO = woodsZone * woodsCabinClear * smoothstep(shoreH - 0.068, shoreH - 0.002, uv.y);
    coldSnow *= (1.0 - 0.58 * treeGroundAO);

    // Moon shadows of the shore woods. The moon is ahead, so the shadows run toward the viewer and
    // fan out from the point on the horizon below the moon; each pixel traces back along that line
    // to the shore and asks whether a tree stands there.
    vec2 shV = vec2(MOON_POS.x, lakeTop + 0.012);
    float shK = (shV.y - shoreH) / max(shV.y - uv.y, 1e-3);
    float shX = shV.x + (uv.x - shV.x) * shK;
    float shWoods = auroraSpruceZone(shX) * auroraCabinClear(shX);
    float shDepth = shoreH - uv.y;
    float shLen = 0.050 + 0.150 * shWoods;
    float shSoft = clamp(shDepth / 0.16, 0.0, 1.0);
    float shTrees = smoothstep(0.38 - 0.12 * shSoft, 0.58 + 0.12 * shSoft, fbm3(vec2(shX * aspect * 13.0, 3.3)));
    float moonShadow = shWoods * shTrees * invSmooth(shLen * 0.45, shLen, shDepth) * smoothstep(-0.002, 0.006, shDepth);
    coldSnow *= 1.0 - 0.62 * moonShadow;

    // Crisp irregular icy dark-pebble shoreline lip right where curved snowbank meets fjord water
    // Snow lip: the bank edge catches the moon just before it drops to the water
    float lipLit = smoothstep(shoreH - 0.017, shoreH - 0.011, uv.y) * invSmooth(shoreH - 0.010, shoreH - 0.006, uv.y);
    coldSnow = mix(coldSnow, coldSnow * 1.25 + vec3(0.012, 0.020, 0.028), lipLit * (1.0 - treeGroundAO));
    float shoreLip = smoothstep(shoreH - 0.008, shoreH - 0.001, uv.y);
    float shorePebble = fbm3(vec2(mx * 42.0, uv.y * 65.0));
    coldSnow = mix(coldSnow, vec3(0.006, 0.016, 0.028) * (0.65 + 0.7 * shorePebble), shoreLip * 0.76);

    // Organic irregular melted-snow gravel & slush basin directly under firepit (zero circular brown pancake!)
    vec2 cf = vec2((uv.x - fireUv.x) * aspect, (uv.y - (fireUv.y - 0.008)) * 2.55);
    float meltNoise = (fbm3(cf * 5.2 + vec2(1.3, 2.7)) - 0.5) * 0.085 + (fbm3(cf * 13.0) - 0.5) * 0.032;
    float meltInner = invSmooth(0.115, 0.205, length(cf) + meltNoise);
    float slushHalo = invSmooth(0.170, 0.285, length(cf) + meltNoise * 1.25) * 0.36;
    vec3 wetGravel = mix(vec3(0.006, 0.007, 0.009), vec3(0.022, 0.019, 0.018), fbm3(cf * 18.0));
    vec3 slushSnow = mix(coldSnow * 0.62, vec3(0.024, 0.038, 0.052), 0.50);
    vec3 groundCol = mix(coldSnow, slushSnow, slushHalo);
    groundCol = mix(groundCol, wetGravel, meltInner * 0.94);

    albedo = mix(albedo, groundCol, groundMask);
    normalXY = mix(normalXY, mix(snowNorm, vec2(0.0, 0.8), meltInner), groundMask);
    rough = mix(rough, mix(0.62, 0.48, meltInner), groundMask);
    gloss = mix(gloss, mix(0.24 + crest * 0.20, 0.30, meltInner), groundMask);
    exposure = mix(exposure, 0.96 * (1.0 - 0.40 * treeGroundAO), groundMask);
  }

  // 7. Back Half of Sculpted Angular Granite Campfire Boulders (behind logs; front boulders render OVER logs in scene.glsl.js!)
  float campScale = 0.62;
  vec2 fp = vec2((uv.x - fireUv.x) * aspect, uv.y - fireUv.y) / campScale;
  if (length(fp) < 0.44) {
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float jitA = (hash21(vec2(fi, 17.3)) - 0.5) * 0.24;
      float ang = 0.14 + fi * 0.405 + jitA;
      float radX = 0.228 + (hash21(vec2(fi, 5.1)) - 0.5) * 0.044;
      float radY = 0.056 + (hash21(vec2(fi, 9.7)) - 0.5) * 0.018;
      vec2 sc = vec2(cos(ang) * radX, sin(ang) * radY - 0.016);
      vec2 sp = fp - sc;
      float tilt = (hash21(vec2(fi, 11.2)) - 0.5) * 0.72;
      vec2 rsp = rot2(tilt) * sp;
      float rW = 0.034 + 0.022 * hash21(vec2(fi, 3.3));
      float rH = 0.024 + 0.015 * hash21(vec2(fi, 7.9));
      if (abs(rsp.x) > rW * 1.9 || abs(rsp.y) > rH * 1.9) continue;
      // Angular chiseled granite facet silhouette (NOT smooth oval!)
      float facet = (ridgedFbm(rsp * 18.0 + fi * 4.3) - 0.45) * 0.28 + (fbm3(rsp * 32.0 + fi * 2.1) - 0.5) * 0.14;
      float dBox = length(pow(abs(rsp / vec2(rW, rH)), vec2(1.45))) - 1.0 + facet;
      // Soft ground contact shadow behind boulder
      float shD = length((sp - vec2(cos(ang) * 0.018, -0.014)) / vec2(rW * 1.25, rH * 0.85)) - 1.0;
      albedo *= (1.0 - 0.48 * invSmooth(-0.1, 0.35, shD));
      if (dBox < 0.12) {
        float sm = invSmooth(-0.08, 0.12, dBox);
        float h0 = ridgedFbm(rsp * 26.0 + fi * 3.1) * 0.65 + fbm3(rsp * 54.0 + fi) * 0.35;
        float hX = ridgedFbm((rsp + vec2(0.004, 0.0)) * 26.0 + fi * 3.1) * 0.65 + fbm3((rsp + vec2(0.004, 0.0)) * 54.0 + fi) * 0.35;
        float hY = ridgedFbm((rsp + vec2(0.0, 0.004)) * 26.0 + fi * 3.1) * 0.65 + fbm3((rsp + vec2(0.0, 0.004)) * 54.0 + fi) * 0.35;
        vec2 domeN = clamp(rsp / vec2(rW, rH) * 0.68, vec2(-0.8), vec2(0.8));
        vec2 bumpN = vec2((h0 - hX), (h0 - hY)) * 3.2;
        vec2 stNorm = clamp(domeN + bumpN, vec2(-0.92), vec2(0.92));
        // Scorched soot on inner fire-facing base + cool frosted Nordic granite on upper outer rock!
        float soot = invSmooth(-rH * 0.7, rH * 0.4, sp.y) * 0.45;
        vec3 rockCol = mix(vec3(0.014, 0.020, 0.030), vec3(0.056, 0.066, 0.080), h0) * (1.0 - soot);
        float frostCap = smoothstep(rH * 0.35, rH * 0.85, rsp.y) * smoothstep(0.45, 0.78, h0);
        rockCol = mix(rockCol, vec3(0.085, 0.145, 0.195), frostCap * 0.42);
        albedo = mix(albedo, rockCol, sm);
        normalXY = mix(normalXY, stNorm, sm);
        rough = mix(rough, 0.78, sm);
        gloss = mix(gloss, 0.18, sm);
        exposure = mix(exposure, 1.0, sm);
      }
    }
  }

  // 7b. Right-front group of snow-capped boulders. Balances the woodpile on the left so the
  //     foreground is not empty on one side; static, so it lives in the bake.
  for (int i = 0; i < 3; i++) {
    vec2 bc = i == 0 ? vec2(0.846, 0.096) : (i == 1 ? vec2(0.892, 0.078) : vec2(0.806, 0.070));
    vec2 br = i == 0 ? vec2(0.072, 0.056) : (i == 1 ? vec2(0.050, 0.038) : vec2(0.036, 0.026));
    vec2 bp = vec2((uv.x - bc.x) * aspect, uv.y - bc.y);
    if (abs(bp.x) > br.x * 1.8 || abs(bp.y + br.y * 0.4) > br.y * 1.9) continue;
    // Contact shadow on the snow, pushed toward the viewer (the moon is ahead)
    float cs = length((bp - vec2(-0.004, -br.y * 0.70)) / vec2(br.x * 1.20, br.y * 0.55)) - 1.0;
    albedo *= 1.0 - 0.55 * invSmooth(-0.25, 0.30, cs);
    vec2 q = bp / br;
    float facet = (ridgedFbm(bp * 55.0 + float(i) * 5.3) - 0.45) * 0.22;
    float d = length(q * vec2(1.0, 1.08)) - 1.0 + facet;
    // The lower part is buried: a drift laps against the rock with an uneven line
    float drift = fbm3(vec2(bp.x * 70.0 + float(i) * 3.0, 1.7));
    float m = invSmooth(-0.03, 0.03, d) * smoothstep(-0.50, -0.36, q.y - (drift - 0.5) * 0.35);
    if (m > 0.001) {
      float g = fbm3(bp * 110.0 + float(i));
      vec2 n = clamp(q * 0.80 + vec2(facet * 1.8, facet), vec2(-0.92), vec2(0.92));
      // Granite, lit from above and from the moon side (right, behind)
      float lit = smoothstep(-0.7, 0.9, n.y * 0.8 + n.x * 0.4);
      vec3 rock = mix(vec3(0.006, 0.008, 0.012), vec3(0.030, 0.036, 0.046), lit * 0.75 + g * 0.25);
      float cap = smoothstep(0.10, 0.30, q.y + (g - 0.5) * 0.45 - abs(q.x) * 0.25 - facet);
      vec3 capCol = vec3(0.082, 0.152, 0.206) * (0.78 + 0.22 * lit);
      rock = mix(rock, capCol, cap);
      albedo = mix(albedo, rock, m);
      normalXY = mix(normalXY, mix(n, vec2(n.x * 0.4, 0.75), cap), m);
      rough = mix(rough, mix(0.80, 0.62, cap), m);
      gloss = mix(gloss, mix(0.14, 0.26, cap), m);
      // Far from the fire: only a little of its light reaches here
      exposure = mix(exposure, 0.40, m);
    }
  }

  // 8. Left-front abundant 11-log snow-dusted firewood pile (nestled deeply into Arctic snowbank)
  vec3 snowBase = albedo;
  vec3 pileAlb = albedo;
  float isPile = blendWoodpile(uv, aspect, vec2(0.215, 0.112), 0.56, 0.78, false, pileAlb, normalXY, rough, gloss, exposure);
  float snowLap = invSmooth(0.052, 0.082, uv.y + (tNoise(vec2(mx * 8.0, 1.5)) - 0.5) * 0.014);
  albedo = mix(pileAlb, mix(pileAlb * vec3(0.32, 0.42, 0.54), snowBase, snowLap * 0.82), isPile);

  outAlbedo = vec4(albedo, gloss);
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}
#endif

// =========================================================================
// THEME 2: Starry Night Beach & Surging Surf Bonfire (24mm Coastal Wide-Angle)
// =========================================================================
#if !defined(THEME_ID) || THEME_ID == 2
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
    vec2 mp = vec2((uv.x - MOON_POS.x) * aspect, uv.y - MOON_POS.y);
    float moonR = MOON_REF_R;
    // Sharp lunar silhouette ONLY occludes point stars behind the moon — NEVER punches a hole in sky/Milky Way!
    float moonStarOccl = 1.0 - moonDiscMask(mp, moonR);

    // Photographic Milky Way Galactic Band + Dark Interstellar Great Rift Dust Filaments
    vec2 mwUv = vec2((uv.x - 0.44) * aspect, uv.y - 0.68);
    vec2 mwRot = rot2(0.50) * mwUv;
    float mwArch = mwRot.x + 0.06 * sin(mwRot.y * 2.5 + 0.4);
    float mwCore = exp(-sq(mwArch * 2.85));
    float mwBroad = exp(-sq(mwArch * 1.45));
    float mwCloud = 0.42 + 0.58 * fbm4(vec2(mwRot.x * 4.2 + 2.1, mwRot.y * 2.8 - 1.3));
    float mwStarDust = fbm3(vec2(mwRot.x * 16.0 - 1.2, mwRot.y * 11.0 + 2.4));
    // Interstellar Great Rift dark dust lanes threading naturally down the core (never dark circles!)
    float riftWarp = (fbm3(vec2(mwRot.x * 5.8 - 1.7, mwRot.y * 3.8 + 0.9)) - 0.5) * 0.065;
    float riftMain = exp(-sq((mwArch - riftWarp) * 14.5)) * 0.56;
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

    // Halo around the sunlit limb + razor crescent (shared with the other scenes, see common.glsl.js)
    albedo = applyCrescentMoon(albedo, mp, moonR);

    // 2. Sculpted Multi-Layer Distant Coastal Headlands & Sea Stacks (organic atmospheric silhouettes!)
    // Far-left coastal headland & jagged sea-cliff tapering gracefully into the open horizon
    float leftEnv = invSmooth(0.01, 0.36, uv.x);
    if (leftEnv > 0.001 && uv.y < horizonY + 0.105) {
      float capeRidge = 0.010 + 0.052 * ridgedFbm(vec2(mx * 2.4 + 1.4, 0.6)) + 0.018 * fbm3(vec2(mx * 7.5, 2.2));
      float capeH = capeRidge * leftEnv * leftEnv;
      float capeTop = horizonY + capeH;
      float capeM = invSmooth(capeTop - 0.0022, capeTop + 0.0022, uv.y) * smoothstep(horizonY - 0.002, horizonY + 0.002, uv.y) * smoothstep(0.002, 0.008, capeH);
      if (capeM > 0.001) {
        float cliffTex = fbm3(vec2(mx * 26.0, uv.y * 36.0));
        vec3 capeCol = mix(vec3(0.006, 0.012, 0.022), vec3(0.018, 0.032, 0.054), smoothstep(horizonY, capeTop, uv.y) * (0.65 + 0.35 * cliffTex));
        // Soft coastal marine mist hugging base of the headland
        capeCol = mix(capeCol, vec3(0.016, 0.034, 0.062), invSmooth(horizonY, horizonY + 0.026, uv.y) * 0.45);
        albedo = mix(albedo, capeCol, capeM * 0.96);
      }
    }
    // Far-right distant rocky cape & low sea stack framing the eastern horizon
    float rightEnv = smoothstep(0.72, 0.99, uv.x);
    if (rightEnv > 0.001 && uv.y < horizonY + 0.075) {
      float promH = (0.006 + 0.034 * ridgedFbm(vec2(mx * 3.1 + 7.2, 1.3)) + 0.010 * fbm3(vec2(mx * 8.5, 3.1))) * rightEnv * rightEnv;
      float promTop = horizonY + promH;
      float promM = invSmooth(promTop - 0.002, promTop + 0.002, uv.y) * smoothstep(horizonY - 0.002, horizonY + 0.002, uv.y) * smoothstep(0.0015, 0.006, promH);
      if (promM > 0.001) {
        vec3 promCol = mix(vec3(0.008, 0.016, 0.030), vec3(0.017, 0.032, 0.056), smoothstep(horizonY, promTop, uv.y));
        albedo = mix(albedo, promCol, promM * 0.90);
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

  // 4. Foreground Dark Coastal Beach Sand, Wind-Rippled Micro-Dunes & Scattered Shore Pebbles (y: 0.00 .. 0.252)
  vec2 fireUv = FIRE_POS_2;
  float sandTop = 0.252;
  float sandMask = invSmooth(sandTop - 0.006, sandTop + 0.006, uv.y);
  if (sandMask > 0.001) {
    vec2 duneCoord = vec2(mx * 7.2, uv.y * 28.0);
    float hC = fbm3(duneCoord);
    float hX = fbm3(duneCoord + vec2(0.055, 0.0));
    float hY = fbm3(duneCoord + vec2(0.0, 0.055));
    // Subtle wind-swept coastal sand ripples + fine mineral sand grain
    float windRip = sin(uv.y * 175.0 + hC * 8.5 + mx * 5.0) * 0.5 + 0.5;
    float grain = texture(uNoiseTex, vec2(mx * 8.5, uv.y * 12.5)).a;
    vec2 sandNorm = vec2((hC - hX) * 2.6 + (grain - 0.5) * 0.26, 0.56 + (hC - hY) * 2.1 + (windRip - 0.5) * 0.20);

    // Rich dark nocturnal coastal basalt-taupe sand with delicate mineral variation
    vec3 darkSand = mix(vec3(0.013, 0.015, 0.019), vec3(0.037, 0.034, 0.032), hC * 0.62 + windRip * 0.16 + grain * 0.22);

    // Sparse natural coastal pebbles nestled along the dry foreground sand (adds tactile scale!)
    vec2 pebG = vec2(mx * 34.0, uv.y * 62.0);
    vec2 pebId = floor(pebG);
    vec2 pebF = fract(pebG) - 0.5;
    vec2 pebRnd = hash22(pebId + 71.3);
    if (pebRnd.x > 0.90 && uv.y < 0.155) {
      vec2 pp = pebF - (pebRnd - 0.5) * 0.45;
      float pr = 0.12 + 0.12 * pebRnd.y;
      float pm = invSmooth(pr - 0.04, pr + 0.04, length(pp * vec2(0.75, 1.35)));
      darkSand = mix(darkSand, vec3(0.016, 0.018, 0.022) * (0.7 + 0.8 * pebRnd.y), pm * 0.85);
      sandNorm = mix(sandNorm, normalize(pp + vec2(0.001)) * 0.72, pm * 0.75);
    }

    // Subtle dark ash & charcoal scorch ring right beneath the beach bonfire
    vec2 cf = vec2((uv.x - fireUv.x) * aspect, (uv.y - (fireUv.y - 0.006)) * 2.55);
    float scorch = invSmooth(0.14, 0.26, length(cf) + (fbm3(cf * 5.0) - 0.5) * 0.05);
    darkSand = mix(darkSand, vec3(0.009, 0.008, 0.009), scorch * 0.78);

    albedo = mix(albedo, darkSand, sandMask);
    normalXY = mix(normalXY, sandNorm, sandMask);
    rough = mix(rough, 0.78, sandMask);
    gloss = mix(gloss, 0.15 + grain * 0.12, sandMask);
    exposure = mix(exposure, 0.96, sandMask);
  }

  // 5. Back Half of Irregular Faceted Coastal Basalt Campfire Boulders (embedded naturally into beach sand!)
  float campScale = 0.54;
  vec2 fp = vec2((uv.x - fireUv.x) * aspect, uv.y - fireUv.y) / campScale;
  if (length(fp) < 0.44) {
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float jitA = (hash21(vec2(fi, 11.4)) - 0.5) * 0.24;
      float ang = 0.14 + fi * 0.405 + jitA;
      float radX = 0.228 + (hash21(vec2(fi, 3.3)) - 0.5) * 0.042;
      float radY = 0.056 + (hash21(vec2(fi, 7.9)) - 0.5) * 0.018;
      vec2 sc = vec2(cos(ang) * radX, sin(ang) * radY - 0.016);
      vec2 sp = fp - sc;
      float tilt = (hash21(vec2(fi, 19.1)) - 0.5) * 0.68;
      vec2 rsp = rot2(tilt) * sp;
      float rW = 0.033 + 0.022 * hash21(vec2(fi, 5.7));
      float rH = 0.023 + 0.014 * hash21(vec2(fi, 13.2));
      if (abs(rsp.x) > rW * 1.9 || abs(rsp.y) > rH * 1.9) continue;
      float facet = (ridgedFbm(rsp * 18.0 + fi * 3.9) - 0.45) * 0.26 + (fbm3(rsp * 34.0 + fi * 1.7) - 0.5) * 0.14;
      float dBox = length(pow(abs(rsp / vec2(rW, rH)), vec2(1.42))) - 1.0 + facet;
      float shD = length((sp - vec2(cos(ang) * 0.018, -0.014)) / vec2(rW * 1.25, rH * 0.85)) - 1.0;
      albedo *= (1.0 - 0.48 * invSmooth(-0.1, 0.35, shD));
      if (dBox < 0.12) {
        float sm = invSmooth(-0.08, 0.12, dBox);
        float h0 = ridgedFbm(rsp * 26.0 + fi * 2.9) * 0.60 + fbm3(rsp * 52.0 + fi) * 0.40;
        float hX = ridgedFbm((rsp + vec2(0.004, 0.0)) * 26.0 + fi * 2.9) * 0.60 + fbm3((rsp + vec2(0.004, 0.0)) * 52.0 + fi) * 0.40;
        float hY = ridgedFbm((rsp + vec2(0.0, 0.004)) * 26.0 + fi * 2.9) * 0.60 + fbm3((rsp + vec2(0.0, 0.004)) * 52.0 + fi) * 0.40;
        vec2 domeN = clamp(rsp / vec2(rW, rH) * 0.68, vec2(-0.8), vec2(0.8));
        vec2 stNorm = clamp(domeN + vec2(h0 - hX, h0 - hY) * 3.0, vec2(-0.92), vec2(0.92));
        vec3 rockCol = mix(vec3(0.010, 0.013, 0.018), vec3(0.042, 0.045, 0.052), h0);
        albedo = mix(albedo, rockCol, sm);
        normalXY = mix(normalXY, stNorm, sm);
        rough = mix(rough, 0.72, sm);
        gloss = mix(gloss, 0.24, sm);
        exposure = mix(exposure, 1.0, sm);
      }
    }
  }

  // 6. Grounding shadow for left abundant 11-log sun-bleached driftwood woodpile nestled in beach sand
  blendWoodpile(uv, aspect, vec2(0.200, 0.110), 0.54, 0.0, false, albedo, normalXY, rough, gloss, exposure);

  outAlbedo = vec4(max(albedo, 0.0), clamp(gloss, 0.0, 1.0));
  outNormalMat = vec4(clamp(normalXY * 0.5 + 0.5, 0.0, 1.0), clamp(rough, 0.05, 1.0), clamp(exposure, 0.0, 1.0));
}
#endif

void main() {
  // 3% overscan mapping: vUv [0,1] -> world uv [-0.03, 1.03]
  vec2 uv = vUv * 1.06 - 0.03;
  float aspect = uRes.x / max(uRes.y, 1.0);
#if defined(THEME_ID)
  // Per-theme program variant (injected by renderer): only one theme is compiled -> ~1/3 driver
  // compile size, which keeps embedded GLES drivers (Mali / Android) clear of compile timeouts.
#if THEME_ID == 0
  bakeAlpineFireplace(uv, aspect);
#elif THEME_ID == 1
  bakeLofotenAurora(uv, aspect);
#else
  bakeStarryBeach(uv, aspect);
#endif
#else
  if (uTheme == 0) {
    bakeAlpineFireplace(uv, aspect);
  } else if (uTheme == 1) {
    bakeLofotenAurora(uv, aspect);
  } else {
    bakeStarryBeach(uv, aspect);
  }
#endif
}
`;
