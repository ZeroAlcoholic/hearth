import { createSeamlessNoiseTexture, createBlackbodyLUT } from './noiseTexture.js';
import { createProceduralPBRMaterials } from './pbrMaterials.js';
import { FULLSCREEN_VERT } from '../shaders/common.glsl.js';
import { BACKDROP_FRAG } from '../shaders/backdrop.glsl.js';
import { AURORA_FRAG } from '../shaders/aurora.glsl.js';
import { SCENE_FRAG, FIRE_FRAG } from '../shaders/scene.glsl.js';
import { BLOOM_DOWN_FRAG, BLOOM_UP_FRAG, COMPOSITE_FRAG } from '../shaders/post.glsl.js';

/**
 * WebGL2 Multi-Pass HDR Renderer (3-Theme Two-Slot Dynamic MRT Architecture):
 * - Layer 0: Two-Slot Dynamic MRT Static Backdrop Cache (Slot A / Slot B) baked on demand (<2ms)
 *            with 512x512 Mipmapped PBR Materials -> 0 extra resident VRAM across 3 themes!
 * - Layer 0.5: Half-Res (0.5x) Half-Rate (every 2nd frame) Dual-Curtain Volumetric Aurora FBO
 *              (100% skipped on Fireplace & Starry Night Beach!)
 * - Layer 1: Dynamic Dual-Point Firelight, Fjord Reflections & Starry Beach Ocean/Wet-Sand Mirror (RGBA16F HDR)
 * - Layer 2: Half-Res (0.5x / 0.38x) 2-Stage Recursive Domain-Warped Wood Fire & Smoke (RGBA16F HDR)
 * - Layer 3: Dual Kawase Bloom (0.25x -> 0.125x -> 0.25x) + ACES Filmic + IGN Anti-Banding Dither
 * - KHR_parallel_shader_compile graceful fallback (non-blocking startup when supported)
 * - Automatic WebGL Context Lost/Restored recovery + strict VRAM cleanup on resize
 */
export class WebGL2Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.vao = null;
    this.useFloatHDR = false;
    this.extParallel = null;
    this.parallelCompileSupported = false;
    this.shadersReady = false;
    this.qualityTier = 0; // 0 = High (1080p), 1 = Balanced (lower fire/aurora), 2 = Perf (720p cap)
    this.fireScale = 0.5;
    this.auroraSteps = 28;
    this.maxWidth = 1920;
    this.maxHeight = 1080;
    this.cssWidth = 1;
    this.cssHeight = 1;

    this.width = 1;
    this.height = 1;
    this.contextLost = false;
    this.auroraFrameCounter = 0;
    this.auroraNeedsPrime = true;
    this.wasAuroraActive = false;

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

  _initContext() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false
    });
    if (!gl) {
      throw new Error('WebGL2 is not supported in this browser.');
    }
    this.gl = gl;

    const extFloat = gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_half_float_linear');
    this.useFloatHDR = Boolean(extFloat);
    this.extParallel = gl.getExtension('KHR_parallel_shader_compile');
    this.parallelCompileSupported = Boolean(this.extParallel);
    this.shadersReady = false;
    this.slotATheme = -1;
    this.slotBTheme = -1;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.textures.noise = createSeamlessNoiseTexture(gl);
    this.textures.blackbody = createBlackbodyLUT(gl);
    this.pbr = createProceduralPBRMaterials(gl);

    // Queue all 7 programs up-front so GPU drivers with KHR_parallel_shader_compile link them concurrently
    this.programs = {
      backdrop: this._beginProgram(FULLSCREEN_VERT, BACKDROP_FRAG, [
        'uNoiseTex', 'uBrickAlb', 'uBrickNor', 'uMarbleAlb', 'uMarbleNor',
        'uStoneAlb', 'uStoneNor', 'uWoodAlb', 'uWoodNor', 'uRes', 'uTheme'
      ]),
      aurora: this._beginProgram(FULLSCREEN_VERT, AURORA_FRAG, [
        'uNoiseTex', 'uRes', 'uTime', 'uParallax', 'uAuroraSubstorm', 'uAuroraSteps', 'uUseFloatHDR'
      ]),
      scene: this._beginProgram(FULLSCREEN_VERT, SCENE_FRAG, [
        'uNoiseTex', 'uBackdropAlbedo0', 'uBackdropNormal0', 'uBackdropAlbedo1', 'uBackdropNormal1',
        'uAuroraTex', 'uRes', 'uTime', 'uFire', 'uFlare', 'uEmberBoost', 'uWindGust',
        'uThemeA', 'uThemeB', 'uSlotMix', 'uOceanParams',
        'uParallax', 'uFlameTint', 'uFlameChemMix', 'uAuroraSubstorm',
        'uWoodpileCount', 'uWoodpileAnim', 'uWoodpileHover', 'uUseFloatHDR'
      ]),
      fire: this._beginProgram(FULLSCREEN_VERT, FIRE_FRAG, [
        'uNoiseTex', 'uBlackbodyLUT', 'uRes', 'uTime', 'uFire', 'uFlare', 'uWindGust',
        'uThemeA', 'uThemeB', 'uSlotMix', 'uParallax', 'uFlameTint', 'uFlameChemMix', 'uUseFloatHDR'
      ]),
      bloomDown: this._beginProgram(FULLSCREEN_VERT, BLOOM_DOWN_FRAG, [
        'uSrcTex', 'uFireTex', 'uTexelSize', 'uFirstPass', 'uUseFloatHDR'
      ]),
      bloomUp: this._beginProgram(FULLSCREEN_VERT, BLOOM_UP_FRAG, [
        'uSrcTex', 'uTexelSize', 'uUseFloatHDR'
      ]),
      composite: this._beginProgram(FULLSCREEN_VERT, COMPOSITE_FRAG, [
        'uSceneTex', 'uFireTex', 'uBloomTex', 'uTime', 'uOutdoorMix', 'uBloomStrength', 'uUseFloatHDR'
      ])
    };

    if (!this.extParallel) {
      // Seamless synchronous fallback when KHR_parallel_shader_compile is unavailable
      this._finalizeAllPrograms();
    } else {
      // Non-blocking poll; finishes immediately if driver already completed compilation
      this._pollParallelPrograms();
    }

    this.resize(window.innerWidth, window.innerHeight);
  }

  _bindContextEvents() {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.shadersReady = false;
      this.slotATheme = -1;
      this.slotBTheme = -1;
      this.fbos = {};
      this.width = 0;
      this.height = 0;
    }, false);

    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this._initContext();
    }, false);
  }

  _beginProgram(vsSrc, fsSrc, uniformNames) {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);

    return { program: prog, vs, fs, uniformNames, uniforms: {}, linked: false };
  }

  _finalizeProgram(entry) {
    if (entry.linked) return;
    const gl = this.gl;
    const { program, vs, fs, uniformNames } = entry;
    const linked = gl.getProgramParameter(program, gl.LINK_STATUS);
    if (!linked) {
      const vsLog = vs && !gl.getShaderParameter(vs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(vs) : '';
      const fsLog = fs && !gl.getShaderParameter(fs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(fs) : '';
      const progLog = gl.getProgramInfoLog(program) || '';
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      gl.deleteProgram(program);
      throw new Error(`Shader/Program link error: ${vsLog} ${fsLog} ${progLog}`.trim());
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

  _finalizeAllPrograms() {
    for (const key of Object.keys(this.programs)) {
      this._finalizeProgram(this.programs[key]);
    }
    this.shadersReady = true;
  }

  _pollParallelPrograms() {
    if (this.shadersReady) return true;
    const gl = this.gl;
    const compEnum = this.extParallel ? this.extParallel.COMPLETION_STATUS_KHR : null;
    let allDone = true;
    for (const key of Object.keys(this.programs)) {
      const entry = this.programs[key];
      if (entry.linked) continue;
      if (compEnum !== null && !gl.getProgramParameter(entry.program, compEnum)) {
        allDone = false;
        continue;
      }
      this._finalizeProgram(entry);
    }
    if (allDone) {
      this.shadersReady = true;
    }
    return this.shadersReady;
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
    const tier = typeof tierOrBool === 'boolean' ? (tierOrBool ? 1 : 0) : Math.max(0, Math.min(2, tierOrBool | 0));
    if (tier === this.qualityTier) return;
    this.qualityTier = tier;

    const targetFireScale = tier === 0 ? 0.50 : (tier === 1 ? 0.38 : 0.36);
    const targetMaxW = tier === 2 ? 1280 : 1920;
    const targetMaxH = tier === 2 ? 720 : 1080;
    this.auroraSteps = tier === 0 ? 28 : (tier === 1 ? 18 : 14);

    const resChanged = (targetMaxW !== this.maxWidth || targetMaxH !== this.maxHeight);
    this.maxWidth = targetMaxW;
    this.maxHeight = targetMaxH;

    if (resChanged) {
      this.fireScale = targetFireScale;
      if (!this.contextLost && this.gl) {
        this.resize(this.cssWidth || window.innerWidth, this.cssHeight || window.innerHeight);
      }
    } else if (Math.abs(targetFireScale - this.fireScale) > 0.01) {
      this.fireScale = targetFireScale;
      if (!this.contextLost && this.gl) {
        this._rebuildFireFBO();
      }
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
    const gl = this.gl;

    const scale = Math.min(1.0, this.maxWidth / Math.max(cssWidth, 1), this.maxHeight / Math.max(cssHeight, 1));
    const w = Math.max(64, Math.round(cssWidth * scale));
    const h = Math.max(64, Math.round(cssHeight * scale));

    if (w === this.width && h === this.height && this.fbos.scene) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.auroraNeedsPrime = true;

    this._disposeFBOs();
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

    if (this.shadersReady) {
      // Only bake the active starting theme (Theme 0) eagerly; idle slot bakes on demand in <2ms!
      this._bakeBackdropSlot('A', 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _bakeBackdropSlot(slotName, themeId) {
    const gl = this.gl;
    const targetFbo = slotName === 'A' ? this.fbos.slotA : this.fbos.slotB;
    if (!targetFbo || !this.programs.backdrop || !this.programs.backdrop.linked) return;

    const { program, uniforms } = this.programs.backdrop;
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

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.uniform1i(uniforms.uTheme, themeId);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (slotName === 'A') {
      this.slotATheme = themeId;
    } else {
      this.slotBTheme = themeId;
    }
  }

  /**
   * Ensures both fromTheme and toTheme are resident in the 2 MRT slots (rebaking only an idle slot in <2ms).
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

  render(params) {
    if (this.contextLost || !this.gl || !this.fbos.scene) return;
    if (!this.shadersReady && !this._pollParallelPrograms()) return;

    const gl = this.gl;
    const hdrFlag = this.useFloatHDR ? 1 : 0;

    const fromTheme = params.fromTheme ?? 0;
    const toTheme = params.toTheme ?? fromTheme;
    const themeMix = params.themeMix ?? 0.0;
    const auroraWeight = params.auroraWeight ?? ((fromTheme === 1 ? (1 - themeMix) : 0) + (toTheme === 1 ? themeMix : 0));
    const outdoorMix = params.outdoorMix ?? (1.0 - ((fromTheme === 0 ? (1 - themeMix) : 0) + (toTheme === 0 ? themeMix : 0)));
    const oc = params.ocean || { swashLine: 0.24, wetLine: 0.42, crestEnergy: 0.0, foamEnergy: 0.22 };

    // On-demand two-slot MRT backdrop management (<2ms rebake on theme change, 0 extra VRAM)
    const { themeA, themeB, slotMix } = this._prepareBackdropSlots(fromTheme, toTheme, themeMix);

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
        const { program, uniforms } = this.programs.aurora;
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
    {
      const { program, uniforms } = this.programs.scene;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.scene.fbo);
      gl.viewport(0, 0, this.fbos.scene.w, this.fbos.scene.h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.noise);
      gl.uniform1i(uniforms.uNoiseTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotA.albedoTex);
      gl.uniform1i(uniforms.uBackdropAlbedo0, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotA.normalTex);
      gl.uniform1i(uniforms.uBackdropNormal0, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotB.albedoTex);
      gl.uniform1i(uniforms.uBackdropAlbedo1, 3);

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.slotB.normalTex);
      gl.uniform1i(uniforms.uBackdropNormal1, 4);

      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.aurora.tex);
      gl.uniform1i(uniforms.uAuroraTex, 5);

      gl.uniform2f(uniforms.uRes, this.width, this.height);
      gl.uniform1f(uniforms.uTime, params.time);
      gl.uniform1f(uniforms.uFire, params.fire);
      gl.uniform1f(uniforms.uFlare, params.flare);
      gl.uniform1f(uniforms.uEmberBoost, params.emberBoost);
      gl.uniform1f(uniforms.uWindGust, params.windGust);
      gl.uniform1i(uniforms.uThemeA, themeA);
      gl.uniform1i(uniforms.uThemeB, themeB);
      gl.uniform1f(uniforms.uSlotMix, slotMix);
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
    }

    // ---------------------------------------------------------
    // Pass 2: Half-Res Recursive Domain-Warped Wood Fire & Smoke
    // ---------------------------------------------------------
    {
      const { program, uniforms } = this.programs.fire;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.fire.fbo);
      gl.viewport(0, 0, this.fbos.fire.w, this.fbos.fire.h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.noise);
      gl.uniform1i(uniforms.uNoiseTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.blackbody);
      gl.uniform1i(uniforms.uBlackbodyLUT, 1);

      gl.uniform2f(uniforms.uRes, this.width, this.height);
      gl.uniform1f(uniforms.uTime, params.time);
      gl.uniform1f(uniforms.uFire, params.fire);
      gl.uniform1f(uniforms.uFlare, params.flare);
      gl.uniform1f(uniforms.uWindGust, params.windGust);
      gl.uniform1i(uniforms.uThemeA, themeA);
      gl.uniform1i(uniforms.uThemeB, themeB);
      gl.uniform1f(uniforms.uSlotMix, slotMix);
      gl.uniform2f(uniforms.uParallax, params.parallaxX, params.parallaxY);
      gl.uniform3f(uniforms.uFlameTint, params.flameTint[0], params.flameTint[1], params.flameTint[2]);
      gl.uniform1f(uniforms.uFlameChemMix, params.flameChemMix);
      gl.uniform1i(uniforms.uUseFloatHDR, hdrFlag);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---------------------------------------------------------
    // Pass 3a: Dual Kawase Bloom Downsample 1 (0.25x) + Threshold
    // ---------------------------------------------------------
    {
      const { program, uniforms } = this.programs.bloomDown;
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
      const { program, uniforms } = this.programs.bloomDown;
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
      const { program, uniforms } = this.programs.bloomUp;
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
      const { program, uniforms } = this.programs.composite;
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
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
}
