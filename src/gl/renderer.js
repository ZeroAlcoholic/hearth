import { createSeamlessNoiseTexture, createBlackbodyLUT } from './noiseTexture.js';
import { createProceduralPBRMaterials } from './pbrMaterials.js';
import { FULLSCREEN_VERT } from '../shaders/common.glsl.js';
import { BACKDROP_FRAG } from '../shaders/backdrop.glsl.js';
import { AURORA_FRAG } from '../shaders/aurora.glsl.js';
import { SCENE_FRAG, FIRE_FRAG } from '../shaders/scene.glsl.js';
import { BLOOM_DOWN_FRAG, BLOOM_UP_FRAG, COMPOSITE_FRAG } from '../shaders/post.glsl.js';
import { anchorDefines } from '../game/sceneAnchors.js';

/**
 * WebGL2 Multi-Pass HDR Renderer (3-Theme Two-Slot Dynamic MRT Architecture):
 * - Layer 0: Two-Slot Dynamic MRT Static Backdrop Cache (Slot A / Slot B) baked on demand
 *            with Mipmapped PBR Materials -> 0 extra resident VRAM across 3 themes!
 * - Layer 0.5: Half-Res (0.5x) Half-Rate (every 2nd frame) Dual-Curtain Volumetric Aurora FBO
 *              (100% skipped on Fireplace & Starry Night Beach!)
 * - Layer 1: Dynamic Dual-Point Firelight, Fjord Reflections & Starry Beach Ocean/Wet-Sand Mirror (RGBA16F HDR)
 * - Layer 2: Half-Res (0.5x / 0.38x) 2-Stage Recursive Domain-Warped Wood Fire & Smoke (RGBA16F HDR)
 * - Layer 3: Dual Kawase Bloom (0.25x -> 0.125x -> 0.25x) + ACES Filmic + IGN Anti-Banding Dither
 * - Per-theme shader variants (THEME_ID define): each program inlines exactly ONE theme, so GLES
 *   drivers compile ~1/3..1/12 of the former monolithic scene/fire/backdrop programs. Theme crossfades
 *   are composited with constant-alpha hardware blending (identical to the former in-shader mix()).
 * - Embedded-GPU profile (Mali / Adreno <= 6xx / PowerVR / software): lower starting quality tier,
 *   staged shader compilation, scissor-banded backdrop bakes (short GPU jobs -> no driver watchdog reset).
 * - KHR_parallel_shader_compile graceful fallback (non-blocking startup when supported)
 * - Automatic WebGL Context Lost/Restored recovery (+ quality step-down after a GPU reset)
 */

// Quality tiers. Tiers 0-2 are unchanged from the original desktop ladder; 3-4 exist for embedded GPUs.
const QUALITY_TIERS = [
  { maxW: 1920, maxH: 1080, fireScale: 0.50, auroraSteps: 28 }, // 0 High
  { maxW: 1920, maxH: 1080, fireScale: 0.38, auroraSteps: 18 }, // 1 Balanced
  { maxW: 1280, maxH: 720,  fireScale: 0.36, auroraSteps: 14 }, // 2 Perf
  { maxW: 960,  maxH: 540,  fireScale: 0.34, auroraSteps: 12 }, // 3 Embedded
  { maxW: 768,  maxH: 432,  fireScale: 0.30, auroraSteps: 10 }  // 4 Embedded safe-mode
];
export const MAX_QUALITY_TIER = QUALITY_TIERS.length - 1;

// GPUs that cannot sustain the desktop pipeline at 1080p (Bifrost/Midgard/Utgard Mali, older Adreno,
// PowerVR, Vivante, VideoCore, Tegra) and software rasterizers.
const WEAK_GPU_RE = /Mali-(?:4\d\d|T\d+|G31|G51|G52|G57|G68|G71|G72|G76)|Mali-[^G]|Adreno\D*(?:[1-5]\d\d|6[0-1]\d)\b|PowerVR|Vivante|VideoCore|\bGC\d{3,4}\b|Tegra|SwiftShader|llvmpipe|softpipe|Software|Microsoft Basic Render/i;

/**
 * Classifies the GPU once per context. URL overrides for field diagnostics:
 *   ?quality=0..4  forces the starting tier, ?lowend=1|0 forces the embedded profile on/off.
 * tierPenalty (from the crash-recovery record) starts that many tiers lighter; a forced tier ignores it,
 * so ?quality= stays an exact diagnostic control.
 */
export function detectDeviceProfile(gl, tierPenalty = 0) {
  let gpu = '';
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
  } catch (_) { /* privacy-restricted browsers */ }

  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 0;
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 0;
  const isAndroid = /Android/i.test(ua);

  let lowEnd = WEAK_GPU_RE.test(gpu) || (isAndroid && ((mem > 0 && mem <= 2) || (cores > 0 && cores <= 4)));

  let forcedTier = -1;
  let shadowLift = -1;
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.has('lowend')) lowEnd = q.get('lowend') !== '0';
    if (q.has('quality')) {
      const t = parseInt(q.get('quality'), 10);
      if (t >= 0 && t <= MAX_QUALITY_TIER) forcedTier = t;
    }
    if (q.has('lift')) {
      const l = parseFloat(q.get('lift'));
      if (l >= 0 && l <= 6) shadowLift = l;
    }
  } catch (_) { /* file:// or sandboxed iframe */ }

  const baseTier = lowEnd ? 3 : 0;
  const tierForced = forcedTier >= 0;
  const initialTier = tierForced ? forcedTier : Math.min(MAX_QUALITY_TIER, baseTier + Math.max(0, tierPenalty | 0));
  // No shadow lift by default: the scenes carry their own shadow detail, and a lift on top of that
  // turns the dark areas milky. A panel that crushes near-black can be corrected on site with ?lift=1.5.
  if (shadowLift < 0) shadowLift = 0.0;
  return { gpu, lowEnd, baseTier, tierForced, initialTier, shadowLift, isAndroid, deviceMemory: mem, cores };
}

function injectDefines(src, defines) {
  if (!defines) return src;
  // Defines must follow the #version line (GLSL ES requires #version first).
  const m = /^\s*#version[^\n]*\n/.exec(src);
  if (!m) return defines + src;
  return src.slice(0, m[0].length) + defines + src.slice(m[0].length);
}

export class WebGL2Renderer {
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.tierPenalty = (opts && opts.tierPenalty) || 0;
    this.gl = null;
    this.vao = null;
    this.useFloatHDR = false;
    this.extParallel = null;
    this.parallelCompileSupported = false;
    this.shadersReady = false;
    this.profile = null;
    this.lowEnd = false;
    this.qualityTier = 0; // 0 = High (1080p) ... 4 = Embedded safe-mode (432p)
    this.fireScale = 0.5;
    this.auroraSteps = 28;
    this.auroraMaxSteps = 28;
    this.maxWidth = 1920;
    this.maxHeight = 1080;
    this.bakeBands = 1;
    this.cssWidth = 1;
    this.cssHeight = 1;

    this.width = 1;
    this.height = 1;
    this.contextLost = false;
    this.contextLossCount = 0;
    this.fatalError = null;
    this.auroraFrameCounter = 0;
    this.auroraNeedsPrime = true;
    this.wasAuroraActive = false;
    this.frameCount = 0;
    this.deferredQueue = [];

    // Two-slot MRT backdrop theme tracking (-1 = unbaked)
    this.slotATheme = -1;
    this.slotBTheme = -1;

    this.programs = {};
    this.textures = {};
    this.pbr = null;
    this.fbos = {};

    this._initContext();
    this._bindContextEvents();
  }

  _applyTierParams(tier) {
    const p = QUALITY_TIERS[tier];
    this.qualityTier = tier;
    this.fireScale = p.fireScale;
    this.maxWidth = p.maxW;
    this.maxHeight = p.maxH;
    this.auroraSteps = Math.min(p.auroraSteps, this.auroraMaxSteps);
  }

  _initContext() {
    const baseAttrs = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    };
    // Some TV / embedded browsers reject non-default powerPreference on the first attempt;
    // retry with the default attributes before giving up.
    let gl = null;
    const attempts = [
      Object.assign({ powerPreference: 'low-power' }, baseAttrs),
      baseAttrs
    ];
    for (const attrs of attempts) {
      try { gl = this.canvas.getContext('webgl2', attrs); } catch (_) { gl = null; }
      if (gl) break;
    }
    if (!gl) {
      let hasWebGL1 = false;
      try {
        const probe = document.createElement('canvas');
        hasWebGL1 = Boolean(probe.getContext('webgl') || probe.getContext('experimental-webgl'));
      } catch (_) { /* ignore */ }
      const err = new Error(hasWebGL1
        ? 'WebGL2 unavailable (WebGL1 only) - browser too old, GPU blocklisted, or WebGL temporarily blocked after a GPU crash.'
        : 'WebGL unavailable - hardware acceleration disabled, GPU blocklisted, or WebGL temporarily blocked after a GPU crash.');
      err.code = hasWebGL1 ? 'WEBGL1_ONLY' : 'NO_WEBGL';
      throw err;
    }
    this.gl = gl;

    if (!this.profile) {
      this.profile = detectDeviceProfile(gl, this.tierPenalty);
      this.lowEnd = this.profile.lowEnd;
      this.auroraMaxSteps = this.lowEnd ? 14 : 28;
      this.bakeBands = this.lowEnd ? 12 : 1;
      this._applyTierParams(Math.min(MAX_QUALITY_TIER, Math.max(0, this.profile.initialTier)));
    }

    const extFloat = gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_half_float_linear');
    this.useFloatHDR = Boolean(extFloat);
    this.extParallel = gl.getExtension('KHR_parallel_shader_compile');
    this.parallelCompileSupported = Boolean(this.extParallel);
    this.shadersReady = false;
    this.slotATheme = -1;
    this.slotBTheme = -1;
    this.frameCount = 0;
    this.auroraNeedsPrime = true;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.textures.noise = createSeamlessNoiseTexture(gl);
    this.textures.blackbody = createBlackbodyLUT(gl);
    this.pbr = createProceduralPBRMaterials(gl, { lowEnd: this.lowEnd });

    const backdropUniforms = [
      'uNoiseTex', 'uBrickAlb', 'uBrickNor', 'uMarbleAlb', 'uMarbleNor',
      'uStoneAlb', 'uStoneNor', 'uWoodAlb', 'uWoodNor', 'uRes', 'uTheme'
    ];
    const sceneUniforms = [
      'uNoiseTex', 'uBackdropAlbedo0', 'uBackdropNormal0', 'uBackdropAlbedo1', 'uBackdropNormal1',
      'uAuroraTex', 'uRes', 'uTime', 'uFire', 'uFlare', 'uEmberBoost', 'uWindGust',
      'uSlotIdx', 'uOceanParams',
      'uParallax', 'uFlameTint', 'uFlameChemMix', 'uAuroraSubstorm',
      'uWoodpileCount', 'uWoodpileAnim', 'uWoodpileHover', 'uUseFloatHDR'
    ];
    const fireUniforms = [
      'uNoiseTex', 'uBlackbodyLUT', 'uRes', 'uTime', 'uFire', 'uFlare', 'uWindGust',
      'uParallax', 'uFlameTint', 'uFlameChemMix', 'uUseFloatHDR'
    ];
    const themeDef = (t) => `#define THEME_ID ${t}\n`;

    // Program descriptors are created lazily (begin = compile+link submitted to the GPU process).
    this.programs = {
      backdrop: [0, 1, 2].map((t) => this._describeProgram(`backdrop${t}`, BACKDROP_FRAG, themeDef(t), backdropUniforms)),
      scene: [0, 1, 2].map((t) => this._describeProgram(`scene${t}`, SCENE_FRAG, themeDef(t), sceneUniforms)),
      fire: [0, 1, 2].map((t) => this._describeProgram(`fire${t}`, FIRE_FRAG, themeDef(t), fireUniforms)),
      aurora: this._describeProgram('aurora', AURORA_FRAG, `#define AURORA_MAX_STEPS ${this.auroraMaxSteps}\n`, [
        'uNoiseTex', 'uRes', 'uTime', 'uParallax', 'uAuroraSubstorm', 'uAuroraSteps', 'uUseFloatHDR'
      ]),
      bloomDown: this._describeProgram('bloomDown', BLOOM_DOWN_FRAG, '', [
        'uSrcTex', 'uFireTex', 'uTexelSize', 'uFirstPass', 'uUseFloatHDR'
      ]),
      bloomUp: this._describeProgram('bloomUp', BLOOM_UP_FRAG, '', [
        'uSrcTex', 'uTexelSize', 'uUseFloatHDR'
      ]),
      composite: this._describeProgram('composite', COMPOSITE_FRAG, '', [
        'uSceneTex', 'uFireTex', 'uBloomTex', 'uTime', 'uOutdoorMix', 'uBloomStrength', 'uUseFloatHDR', 'uShadowLift'
      ])
    };

    // Startup set = everything the initial Fireplace theme needs.
    const p = this.programs;
    const startup = [p.backdrop[0], p.scene[0], p.fire[0], p.bloomDown, p.bloomUp, p.composite];
    const rest = [p.aurora, p.backdrop[1], p.scene[1], p.fire[1], p.backdrop[2], p.scene[2], p.fire[2]];
    for (const e of startup) this._beginProgram(e);

    if (this.lowEnd) {
      // Embedded GPUs: stage the remaining theme programs one at a time after the first frames are on
      // screen, so the GPU process never has to translate+compile ~all shaders in one blocking burst.
      this.deferredQueue = rest.slice();
    } else {
      // Desktop: queue everything up-front exactly as before (parallel compile when available).
      for (const e of rest) this._beginProgram(e);
      this.deferredQueue = [];
    }

    if (!this.extParallel) {
      // Synchronous fallback when KHR_parallel_shader_compile is unavailable: surface link errors early.
      for (const e of startup) this._finalizeProgram(e);
      if (!this.lowEnd) for (const e of rest) this._finalizeProgram(e);
    } else {
      this._pollParallelPrograms();
    }

    this.resize(window.innerWidth, window.innerHeight);
  }

  _bindContextEvents() {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.contextLossCount++;
      this.shadersReady = false;
      this.slotATheme = -1;
      this.slotBTheme = -1;
      this.fbos = {};
      this.width = 0;
      this.height = 0;
    }, false);

    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      // Embedded profile: a GPU reset almost always means overload -> come back one tier lighter.
      // (Desktop keeps its tier: resets there are usually driver updates / sleep, not overload.)
      if (this.lowEnd && this.qualityTier < MAX_QUALITY_TIER) this._applyTierParams(this.qualityTier + 1);
      try {
        this._initContext();
      } catch (err) {
        // Surface to the frame loop instead of dying silently inside the event handler (black screen).
        if (!err.code) err.code = 'CONTEXT_LOST';
        this.fatalError = err;
      }
    }, false);
  }

  _describeProgram(name, fsSrc, defines, uniformNames) {
    return {
      name,
      // Every program gets the scene anchors: the shared GLSL (common.glsl.js) refers to them.
      fsSrc: injectDefines(fsSrc, anchorDefines() + defines),
      uniformNames,
      program: null,
      vs: null,
      fs: null,
      uniforms: {},
      begun: false,
      linked: false
    };
  }

  _beginProgram(entry) {
    if (entry.begun) return entry;
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, FULLSCREEN_VERT);
    gl.compileShader(vs);

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, entry.fsSrc);
    gl.compileShader(fs);

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);

    entry.program = prog;
    entry.vs = vs;
    entry.fs = fs;
    entry.begun = true;
    return entry;
  }

  _finalizeProgram(entry) {
    if (entry.linked) return;
    if (!entry.begun) this._beginProgram(entry);
    const gl = this.gl;
    const { program, vs, fs, uniformNames } = entry;
    const linked = gl.getProgramParameter(program, gl.LINK_STATUS);
    if (!linked) {
      const vsLog = vs && !gl.getShaderParameter(vs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(vs) : '';
      const fsLog = fs && !gl.getShaderParameter(fs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(fs) : '';
      const progLog = gl.getProgramInfoLog(program) || '';
      const lost = gl.isContextLost();
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      gl.deleteProgram(program);
      const err = new Error(`Shader/Program link error [${entry.name}]${lost ? ' (context lost during compile)' : ''}: ${vsLog} ${fsLog} ${progLog}`.trim());
      err.code = lost ? 'CONTEXT_LOST' : 'SHADER_LINK';
      throw err;
    }
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    entry.vs = null;
    entry.fs = null;
    for (const name of uniformNames) {
      entry.uniforms[name] = gl.getUniformLocation(program, name);
    }
    entry.linked = true;
  }

  /** Non-blocking readiness check: begins the program if needed; finalizes once the driver is done. */
  _isProgramReady(entry) {
    if (entry.linked) return true;
    if (!entry.begun) {
      this._beginProgram(entry);
      const idx = this.deferredQueue.indexOf(entry);
      if (idx >= 0) this.deferredQueue.splice(idx, 1);
    }
    if (this.extParallel && !this.gl.getProgramParameter(entry.program, this.extParallel.COMPLETION_STATUS_KHR)) {
      return false;
    }
    this._finalizeProgram(entry);
    return true;
  }

  _allEntries() {
    const p = this.programs;
    return [...p.backdrop, ...p.scene, ...p.fire, p.aurora, p.bloomDown, p.bloomUp, p.composite];
  }

  _pollParallelPrograms() {
    if (this.shadersReady) return true;
    const compEnum = this.extParallel ? this.extParallel.COMPLETION_STATUS_KHR : null;
    let allDone = true;
    for (const entry of this._allEntries()) {
      if (entry.linked) continue;
      if (!entry.begun) { allDone = false; continue; }
      if (compEnum !== null && !this.gl.getProgramParameter(entry.program, compEnum)) {
        allDone = false;
        continue;
      }
      this._finalizeProgram(entry);
    }
    if (allDone) this.shadersReady = true;
    return this.shadersReady;
  }

  _pumpDeferredCompiles() {
    // Embedded profile: after ~2s of stable frames, submit one more theme program every ~1s.
    if (!this.deferredQueue.length) return;
    if (this.frameCount < 60 || (this.frameCount % 30) !== 0) return;
    const entry = this.deferredQueue.shift();
    this._beginProgram(entry);
  }

  _createColorTexture(w, h, hdr) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internalFormat = (hdr && this.useFloatHDR) ? gl.RGBA16F : gl.RGBA8;
    const type = (hdr && this.useFloatHDR) ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  _createSingleFBO(w, h, hdr) {
    const gl = this.gl;
    const tex = this._createColorTexture(w, h, hdr);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      throw new Error(`FBO incomplete: 0x${status.toString(16)} (${w}x${h}, hdr=${hdr})`);
    }
    return { fbo, tex, w, h };
  }

  _createMRTFBO(w, h) {
    const gl = this.gl;
    // Use RGBA16F linear float for Albedo when EXT_color_buffer_float is available!
    // Eliminates 8-bit linear quantization banding in dark night skies (0.002..0.02 linear -> 2048+ smooth steps!)
    const albedoTex = this._createColorTexture(w, h, true);
    const normalTex = this._createColorTexture(w, h, false);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, albedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, normalTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(albedoTex);
      gl.deleteTexture(normalTex);
      throw new Error(`MRT FBO incomplete: 0x${status.toString(16)}`);
    }
    return { fbo, albedoTex, normalTex, w, h };
  }

  _disposeFBOs() {
    const gl = this.gl;
    if (!gl) return;
    for (const key of Object.keys(this.fbos)) {
      const entry = this.fbos[key];
      if (!entry) continue;
      if (entry.fbo) gl.deleteFramebuffer(entry.fbo);
      if (entry.tex) gl.deleteTexture(entry.tex);
      if (entry.albedoTex) gl.deleteTexture(entry.albedoTex);
      if (entry.normalTex) gl.deleteTexture(entry.normalTex);
    }
    this.fbos = {};
  }

  setQualityTier(tierOrBool) {
    const tier = typeof tierOrBool === 'boolean'
      ? (tierOrBool ? 1 : 0)
      : Math.max(0, Math.min(MAX_QUALITY_TIER, tierOrBool | 0));
    if (tier === this.qualityTier) return;

    const p = QUALITY_TIERS[tier];
    const resChanged = (p.maxW !== this.maxWidth || p.maxH !== this.maxHeight);
    const fireChanged = Math.abs(p.fireScale - this.fireScale) > 0.01;
    this._applyTierParams(tier);

    if (this.contextLost || !this.gl) return;
    if (resChanged) {
      this.resize(this.cssWidth || window.innerWidth, this.cssHeight || window.innerHeight);
    } else if (fireChanged) {
      this._rebuildFireFBO();
    }
  }

  _rebuildFireFBO() {
    const gl = this.gl;
    if (this.fbos.fire) {
      gl.deleteFramebuffer(this.fbos.fire.fbo);
      gl.deleteTexture(this.fbos.fire.tex);
    }
    const fw = Math.max(64, Math.round(this.width * this.fireScale));
    const fh = Math.max(64, Math.round(this.height * this.fireScale));
    this.fbos.fire = this._createSingleFBO(fw, fh, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  resize(cssWidth, cssHeight) {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    if (this.contextLost || !this.gl) return;

    const scale = Math.min(1.0, this.maxWidth / Math.max(cssWidth, 1), this.maxHeight / Math.max(cssHeight, 1));
    const w = Math.max(64, Math.round(cssWidth * scale));
    const h = Math.max(64, Math.round(cssHeight * scale));

    if (w === this.width && h === this.height && this.fbos.scene) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.auroraNeedsPrime = true;

    try {
      this._buildFBOs(w, h);
    } catch (err) {
      if (!this.useFloatHDR) throw err;
      // Driver advertises EXT_color_buffer_float but RGBA16F attachments are incomplete
      // (seen on some Mali / TV GPUs) -> fall back to RGBA8 targets (shaders switch to range-compressed HDR).
      console.warn('HDR float FBOs unsupported, falling back to RGBA8:', err);
      this.useFloatHDR = false;
      this._buildFBOs(w, h);
    }
  }

  _buildFBOs(w, h) {
    const gl = this.gl;
    this._disposeFBOs();
    // Backdrop slots are (re)baked lazily by render() for exactly the theme(s) on screen.
    this.slotATheme = -1;
    this.slotBTheme = -1;

    // Layer 0 Two-Slot Dynamic MRT static caches (Slot A / Slot B -> 0 extra resident VRAM across 3 themes!)
    this.fbos.slotA = this._createMRTFBO(w, h);
    this.fbos.slotB = this._createMRTFBO(w, h);

    // Layer 0.5 Half-Res Half-Rate Dual-Curtain Aurora FBO
    const aw = Math.max(64, Math.round(w * 0.5));
    const ah = Math.max(64, Math.round(h * 0.5));
    this.fbos.aurora = this._createSingleFBO(aw, ah, true);

    // Layer 1 Dynamic HDR Scene
    this.fbos.scene = this._createSingleFBO(w, h, true);

    // Layer 2 Half-Res Volumetric Fire & Smoke
    const fw = Math.max(64, Math.round(w * this.fireScale));
    const fh = Math.max(64, Math.round(h * this.fireScale));
    this.fbos.fire = this._createSingleFBO(fw, fh, true);

    // Layer 3 Dual Kawase Bloom chain (0.25x -> 0.125x -> 0.25x)
    const b1w = Math.max(32, Math.round(w * 0.25));
    const b1h = Math.max(32, Math.round(h * 0.25));
    const b2w = Math.max(16, Math.round(w * 0.125));
    const b2h = Math.max(16, Math.round(h * 0.125));
    this.fbos.bloomDown1 = this._createSingleFBO(b1w, b1h, true);
    this.fbos.bloomDown2 = this._createSingleFBO(b2w, b2h, true);
    this.fbos.bloomUp1 = this._createSingleFBO(b1w, b1h, true);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _bakeBackdropSlot(slotName, themeId) {
    const gl = this.gl;
    const targetFbo = slotName === 'A' ? this.fbos.slotA : this.fbos.slotB;
    const entry = this.programs.backdrop[themeId];
    if (!targetFbo || !entry || !entry.linked) return;

    const { program, uniforms } = entry;
    gl.useProgram(program);
    gl.bindVertexArray(this.vao);

    const bindTex = (unit, tex, loc) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, unit);
    };

    bindTex(0, this.textures.noise, uniforms.uNoiseTex);
    bindTex(1, this.pbr.brick.albedoRough, uniforms.uBrickAlb);
    bindTex(2, this.pbr.brick.normalAO, uniforms.uBrickNor);
    bindTex(3, this.pbr.marble.albedoRough, uniforms.uMarbleAlb);
    bindTex(4, this.pbr.marble.normalAO, uniforms.uMarbleNor);
    bindTex(5, this.pbr.stone.albedoRough, uniforms.uStoneAlb);
    bindTex(6, this.pbr.stone.normalAO, uniforms.uStoneNor);
    bindTex(7, this.pbr.wood.albedoRough, uniforms.uWoodAlb);
    bindTex(8, this.pbr.wood.normalAO, uniforms.uWoodNor);
    gl.uniform2f(uniforms.uRes, this.width, this.height);
    gl.uniform1i(uniforms.uTheme, themeId);

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, this.width, this.height);

    const bands = Math.max(1, this.bakeBands | 0);
    if (bands === 1) {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      // Scissor-banded bake: identical pixels, but each band is its own short GPU job (flushed separately),
      // so embedded drivers never see one multi-hundred-millisecond fragment job (job watchdog / GPU reset).
      gl.enable(gl.SCISSOR_TEST);
      for (let b = 0; b < bands; b++) {
        const y0 = Math.floor((this.height * b) / bands);
        const y1 = Math.floor((this.height * (b + 1)) / bands);
        if (y1 <= y0) continue;
        gl.scissor(0, y0, this.width, y1 - y0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.flush();
      }
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (slotName === 'A') {
      this.slotATheme = themeId;
    } else {
      this.slotBTheme = themeId;
    }
  }

  /**
   * Ensures both fromTheme and toTheme are resident in the 2 MRT slots (rebaking only an idle slot).
   * Returns { themeA, themeB, slotMix } where slotMix=0 selects Slot A and slotMix=1 selects Slot B.
   */
  _prepareBackdropSlots(fromTheme, toTheme, themeMix) {
    const ensure = (themeId, protectedTheme) => {
      if (this.slotATheme === themeId) return 'A';
      if (this.slotBTheme === themeId) return 'B';
      // Rebake whichever slot does NOT hold the protected theme
      const slot = (this.slotATheme === protectedTheme) ? 'B' : 'A';
      this._bakeBackdropSlot(slot, themeId);
      return slot;
    };

    if (fromTheme === toTheme || themeMix <= 0.001) {
      const slot = ensure(fromTheme, -1);
      return {
        themeA: this.slotATheme >= 0 ? this.slotATheme : fromTheme,
        themeB: this.slotBTheme >= 0 ? this.slotBTheme : fromTheme,
        slotMix: slot === 'A' ? 0.0 : 1.0
      };
    }

    const fromSlot = ensure(fromTheme, toTheme);
    const toSlot = ensure(toTheme, fromTheme);
    const slotMix = (fromSlot === 'A' && toSlot === 'B') ? themeMix : (1.0 - themeMix);
    return {
      themeA: this.slotATheme,
      themeB: this.slotBTheme,
      slotMix
    };
  }

  _drawThemePasses(passes) {
    // passes: [{ theme, slot, blend }] - blend === null -> opaque write, else constant-alpha crossfade weight
    const gl = this.gl;
    for (const pass of passes) {
      if (pass.blend !== null) {
        gl.enable(gl.BLEND);
        gl.blendColor(pass.blend, pass.blend, pass.blend, pass.blend);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      }
      pass.draw(pass.theme, pass.slot);
      if (pass.blend !== null) gl.disable(gl.BLEND);
    }
  }

  render(params) {
    if (this.contextLost || !this.gl || !this.fbos.scene) return;
    const gl = this.gl;
    if (gl.isContextLost()) return;

    const clampTheme = (t) => Math.max(0, Math.min(2, t | 0));
    const fromTheme = clampTheme(params.fromTheme ?? 0);
    const toTheme = clampTheme(params.toTheme ?? fromTheme);
    const themeMix = params.themeMix ?? 0.0;
    const auroraWeight = params.auroraWeight ?? ((fromTheme === 1 ? (1 - themeMix) : 0) + (toTheme === 1 ? themeMix : 0));
    const outdoorMix = params.outdoorMix ?? (1.0 - ((fromTheme === 0 ? (1 - themeMix) : 0) + (toTheme === 0 ? themeMix : 0)));
    const oc = params.ocean || { swashLine: 0.24, wetLine: 0.42, crestEnergy: 0.0, foamEnergy: 0.22 };

    // Readiness gate (non-blocking with KHR_parallel_shader_compile): keep the last frame until every
    // program for the on-screen theme(s) is linked.
    const P = this.programs;
    const needed = [P.bloomDown, P.bloomUp, P.composite];
    const themesOnScreen = (fromTheme === toTheme || themeMix <= 0.001) ? [fromTheme] : [fromTheme, toTheme];
    for (const t of themesOnScreen) needed.push(P.backdrop[t], P.scene[t], P.fire[t]);
    if (auroraWeight > 0.001) needed.push(P.aurora);
    let ready = true;
    for (const e of needed) {
      if (!this._isProgramReady(e)) ready = false;
    }
    if (!ready) return;
    this.frameCount++;
    if (this.lowEnd) this._pumpDeferredCompiles();
    else if (!this.shadersReady && this.extParallel) this._pollParallelPrograms();

    const hdrFlag = this.useFloatHDR ? 1 : 0;

    // On-demand two-slot MRT backdrop management (rebake on theme change, 0 extra VRAM)
    const { themeA, themeB, slotMix } = this._prepareBackdropSlots(fromTheme, toTheme, themeMix);

    // Equivalent of the former in-shader branch: slotMix<=0.001 -> Slot A, >=0.999 -> Slot B, else
    // mix(A, B, smoothstep(0,1,slotMix)) via hardware constant-alpha blending of a second pass.
    let passes;
    if (slotMix <= 0.001) {
      passes = [{ theme: clampTheme(themeA), slot: 0, blend: null }];
    } else if (slotMix >= 0.999) {
      passes = [{ theme: clampTheme(themeB), slot: 1, blend: null }];
    } else {
      const m = slotMix * slotMix * (3.0 - 2.0 * slotMix);
      passes = [
        { theme: clampTheme(themeA), slot: 0, blend: null },
        { theme: clampTheme(themeB), slot: 1, blend: m }
      ];
    }

    gl.bindVertexArray(this.vao);

    // ---------------------------------------------------------
    // Pass 0.5: Half-Rate Dual-Curtain Aurora FBO (100% SKIPPED on Fireplace & Starry Night Beach!)
    // ---------------------------------------------------------
    if (auroraWeight > 0.001) {
      if (!this.wasAuroraActive) {
        this.auroraNeedsPrime = true;
        this.wasAuroraActive = true;
      }
      this.auroraFrameCounter++;
      if (this.auroraNeedsPrime || (this.auroraFrameCounter & 1) === 1) {
        this.auroraNeedsPrime = false;
        const { program, uniforms } = P.aurora;
        gl.useProgram(program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.aurora.fbo);
        gl.viewport(0, 0, this.fbos.aurora.w, this.fbos.aurora.h);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.textures.noise);
        gl.uniform1i(uniforms.uNoiseTex, 0);
        gl.uniform2f(uniforms.uRes, this.width, this.height);
        gl.uniform1f(uniforms.uTime, params.time);
        gl.uniform2f(uniforms.uParallax, params.parallaxX, params.parallaxY);
        gl.uniform1f(uniforms.uAuroraSubstorm, params.auroraSubstorm);
        gl.uniform1i(uniforms.uAuroraSteps, this.auroraSteps);
        gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    } else {
      this.wasAuroraActive = false;
    }

    // ---------------------------------------------------------
    // Pass 1: Dynamic Dual-Light Scene (Fireplace / Aurora Fjord / Starry Night Beach)
    // ---------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.scene.fbo);
    gl.viewport(0, 0, this.fbos.scene.w, this.fbos.scene.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures.noise);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotA.albedoTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotA.normalTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotB.albedoTex);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotB.normalTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos.aurora.tex);

    const drawScene = (theme, slot) => {
      const { program, uniforms } = P.scene[theme];
      gl.useProgram(program);
      gl.uniform1i(uniforms.uNoiseTex, 0);
      gl.uniform1i(uniforms.uBackdropAlbedo0, 1);
      gl.uniform1i(uniforms.uBackdropNormal0, 2);
      gl.uniform1i(uniforms.uBackdropAlbedo1, 3);
      gl.uniform1i(uniforms.uBackdropNormal1, 4);
      gl.uniform1i(uniforms.uAuroraTex, 5);

      gl.uniform2f(uniforms.uRes, this.width, this.height);
      gl.uniform1f(uniforms.uTime, params.time);
      gl.uniform1f(uniforms.uFire, params.fire);
      gl.uniform1f(uniforms.uFlare, params.flare);
      gl.uniform1f(uniforms.uEmberBoost, params.emberBoost);
      gl.uniform1f(uniforms.uWindGust, params.windGust);
      gl.uniform1i(uniforms.uSlotIdx, slot);
      gl.uniform4f(uniforms.uOceanParams, oc.swashLine, oc.wetLine, oc.crestEnergy, oc.foamEnergy);
      gl.uniform2f(uniforms.uParallax, params.parallaxX, params.parallaxY);
      gl.uniform3f(uniforms.uFlameTint, params.flameTint[0], params.flameTint[1], params.flameTint[2]);
      gl.uniform1f(uniforms.uFlameChemMix, params.flameChemMix);
      gl.uniform1f(uniforms.uAuroraSubstorm, params.auroraSubstorm);
      gl.uniform1i(uniforms.uWoodpileCount, params.woodpileCount ?? 10);
      gl.uniform3f(uniforms.uWoodpileAnim, params.woodpileJostle ?? 0, params.woodpileJostlePhase ?? 0, params.woodpileRestockFade ?? 1);
      gl.uniform1f(uniforms.uWoodpileHover, params.woodpileHover ?? 0);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    this._drawThemePasses(passes.map((p) => ({ theme: p.theme, slot: p.slot, blend: p.blend, draw: drawScene })));

    // ---------------------------------------------------------
    // Pass 2: Half-Res Recursive Domain-Warped Wood Fire & Smoke
    // ---------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.fire.fbo);
    gl.viewport(0, 0, this.fbos.fire.w, this.fbos.fire.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures.noise);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.textures.blackbody);

    const drawFire = (theme) => {
      const { program, uniforms } = P.fire[theme];
      gl.useProgram(program);
      gl.uniform1i(uniforms.uNoiseTex, 0);
      gl.uniform1i(uniforms.uBlackbodyLUT, 1);
      gl.uniform2f(uniforms.uRes, this.width, this.height);
      gl.uniform1f(uniforms.uTime, params.time);
      gl.uniform1f(uniforms.uFire, params.fire);
      gl.uniform1f(uniforms.uFlare, params.flare);
      gl.uniform1f(uniforms.uWindGust, params.windGust);
      gl.uniform2f(uniforms.uParallax, params.parallaxX, params.parallaxY);
      gl.uniform3f(uniforms.uFlameTint, params.flameTint[0], params.flameTint[1], params.flameTint[2]);
      gl.uniform1f(uniforms.uFlameChemMix, params.flameChemMix);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    this._drawThemePasses(passes.map((p) => ({ theme: p.theme, slot: p.slot, blend: p.blend, draw: drawFire })));

    // ---------------------------------------------------------
    // Pass 3a: Dual Kawase Bloom Downsample 1 (0.25x) + Threshold
    // ---------------------------------------------------------
    {
      const { program, uniforms } = P.bloomDown;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.bloomDown1.fbo);
      gl.viewport(0, 0, this.fbos.bloomDown1.w, this.fbos.bloomDown1.h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.scene.tex);
      gl.uniform1i(uniforms.uSrcTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.fire.tex);
      gl.uniform1i(uniforms.uFireTex, 1);

      gl.uniform2f(uniforms.uTexelSize, 1.0 / this.fbos.scene.w, 1.0 / this.fbos.scene.h);
      gl.uniform1i(uniforms.uFirstPass, 1);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---------------------------------------------------------
    // Pass 3b: Dual Kawase Bloom Downsample 2 (0.125x)
    // ---------------------------------------------------------
    {
      const { uniforms } = P.bloomDown;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.bloomDown2.fbo);
      gl.viewport(0, 0, this.fbos.bloomDown2.w, this.fbos.bloomDown2.h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.bloomDown1.tex);
      gl.uniform1i(uniforms.uSrcTex, 0);

      gl.uniform2f(uniforms.uTexelSize, 1.0 / this.fbos.bloomDown1.w, 1.0 / this.fbos.bloomDown1.h);
      gl.uniform1i(uniforms.uFirstPass, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---------------------------------------------------------
    // Pass 3c: Dual Kawase Bloom Upsample (0.125x -> 0.25x)
    // ---------------------------------------------------------
    {
      const { program, uniforms } = P.bloomUp;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.bloomUp1.fbo);
      gl.viewport(0, 0, this.fbos.bloomUp1.w, this.fbos.bloomUp1.h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.bloomDown2.tex);
      gl.uniform1i(uniforms.uSrcTex, 0);
      gl.uniform2f(uniforms.uTexelSize, 1.0 / this.fbos.bloomDown2.w, 1.0 / this.fbos.bloomDown2.h);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---------------------------------------------------------
    // Pass 4: Final Composite + ACES Filmic + IGN Anti-Banding Dither
    // ---------------------------------------------------------
    {
      const { program, uniforms } = P.composite;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.scene.tex);
      gl.uniform1i(uniforms.uSceneTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.fire.tex);
      gl.uniform1i(uniforms.uFireTex, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.bloomUp1.tex);
      gl.uniform1i(uniforms.uBloomTex, 2);

      gl.uniform1f(uniforms.uTime, params.time % 1000.0);
      gl.uniform1f(uniforms.uOutdoorMix, outdoorMix);
      gl.uniform1f(uniforms.uBloomStrength, 0.44 + 0.14 * params.flare);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);
      gl.uniform1f(uniforms.uShadowLift, this.profile ? this.profile.shadowLift : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
}
