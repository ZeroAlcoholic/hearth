/**
 * Layer 4: Optically-Cohesive 2D Particle & Interactive Layer
 * - Zero Draw Calls when completely idle & no active particles/overlay elements
 * - Synchronizes live firelight chromaticity, flicker, and ambient tint from WebGL2 state
 * - Renders sparks, fluttering glowing ash, steam/aroma puffs, fire-lit snow, shooting stars,
 *   parabolic thrown items, buried foil sweet potato, and roasting stick (Marshmallow & Ribeye Steak)
 */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rgbStr(r, g, b, a = 1) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
}

// Smooth color ramp for Marshmallow doneness (0 raw -> 0.65 golden caramel -> 1.15 charred)
function marshmallowColor(d) {
  if (d < 0.35) {
    const t = d / 0.35;
    return [lerp(248, 245, t), lerp(244, 224, t), lerp(236, 178, t)];
  }
  if (d < 0.78) {
    const t = (d - 0.35) / 0.43;
    return [lerp(245, 206, t), lerp(224, 134, t), lerp(178, 56, t)];
  }
  const t = Math.min(1, (d - 0.78) / 0.42);
  return [lerp(206, 36, t), lerp(134, 24, t), lerp(56, 20, t)];
}

// Smooth color ramp for Ribeye Steak doneness (0 raw ruby -> 0.68 seared medium-rare -> 1.15 charred)
function steakColor(d) {
  if (d < 0.38) {
    const t = d / 0.38;
    return [lerp(186, 152, t), lerp(68, 72, t), lerp(64, 52, t)];
  }
  if (d < 0.80) {
    const t = (d - 0.38) / 0.42;
    return [lerp(152, 112, t), lerp(72, 56, t), lerp(52, 34, t)];
  }
  const t = Math.min(1, (d - 0.80) / 0.40);
  return [lerp(112, 28, t), lerp(56, 20, t), lerp(34, 18, t)];
}

function makeRadialSprite(r, g, b, innerAlpha = 1.0, midAlpha = 0.42, size = 64) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const gCtx = c.getContext('2d');
  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${r},${g},${b},${innerAlpha})`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},${midAlpha})`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  gCtx.fillStyle = grad;
  gCtx.fillRect(0, 0, size, size);
  return c;
}

function makeOrganicGrainTile(size = 128) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  // Deterministic mottled organic micro-texture for seared Maillard crust & caramelized surfaces
  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  g.clearRect(0, 0, size, size);
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 2.0 + rand() * 8.5;
    const ry = 1.2 + rand() * 4.5;
    const rot = (rand() - 0.5) * 1.4;
    const dark = rand() > 0.32;
    g.fillStyle = dark
      ? `rgba(22, 8, 3, ${(0.08 + rand() * 0.16).toFixed(3)})`
      : `rgba(255, 224, 175, ${(0.05 + rand() * 0.10).toFixed(3)})`;
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

export class Overlay2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.width = 1;
    this.height = 1;
    this.scaleX = 1;
    this.scaleY = 1;
    this.cssW = 1;
    this.cssH = 1;
    this.hasDirtyContent = true;

    // Pre-baked soft radial glow sprites + organic crust micro-grain (zero per-frame allocations!)
    this.sprites = {
      steamCool: makeRadialSprite(216, 222, 232, 0.92, 0.38, 64),
      steamWarm: makeRadialSprite(248, 212, 168, 0.92, 0.38, 64),
      steamGold: makeRadialSprite(255, 206, 118, 0.95, 0.42, 64),
      smokeSoot: makeRadialSprite(34, 28, 26, 0.78, 0.34, 64),
      flameHalo: makeRadialSprite(255, 138, 34, 0.92, 0.36, 64),
      moteWarm:  makeRadialSprite(255, 214, 152, 0.95, 0.35, 32),
      snowCool:  makeRadialSprite(198, 228, 250, 0.95, 0.45, 32),
      snowWarm:  makeRadialSprite(255, 178, 108, 0.95, 0.45, 32),
      grainTile: makeOrganicGrainTile(128)
    };
  }

  resize(cssWidth, cssHeight) {
    const cw = Math.max(1, cssWidth);
    const ch = Math.max(1, cssHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    // Cap backing resolution to 1920x1080 (prevents 8.3M-pixel 4K software/compositor lag on meeting-room TVs!)
    const rawW = cw * dpr;
    const rawH = ch * dpr;
    const capScale = Math.min(1.0, 1920 / rawW, 1080 / rawH);
    this.width = Math.max(1, Math.round(rawW * capScale));
    this.height = Math.max(1, Math.round(rawH * capScale));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.cssW = cw;
    this.cssH = ch;
    this.scaleX = this.width / cw;
    this.scaleY = this.height / ch;
  }

  render(state, particles, dragPreview) {
    const ctx = this.ctx;
    const w = this.cssW || window.innerWidth;
    const h = this.cssH || window.innerHeight;
    const uiScale = Math.max(0.88, Math.min(1.42, Math.min(w, h) / 860));

    ctx.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 1.0;

    const light = state.getLightingSample();
    const firePos = state.getFireScreenPos();
    const fx = firePos.x * w;
    const fy = firePos.y * h;
    const sprites = this.sprites;

    // 0. Dynamic Interactive Upper Woodpile Logs (physically diminishes on grab, rattles, & gently restocks!)
    this._drawDynamicWoodpile(ctx, state, w, h, light);

    // 1. Arctic Shooting Stars (Theme 1)
    if (state.themeMix > 0.1) {
      const mArr = particles.meteors;
      for (let i = 0; i < 3; i++) {
        const o = i * 7;
        if (mArr[o] <= 0) continue;
        const lifeNorm = mArr[o + 5] / mArr[o + 6];
        const alpha = Math.sin(lifeNorm * Math.PI) * state.themeMix;
        const x = mArr[o + 1] * w;
        const y = mArr[o + 2] * h;
        const tx = x - mArr[o + 3] * w * 0.14;
        const ty = y - mArr[o + 4] * h * 0.14;
        const grad = ctx.createLinearGradient(x, y, tx, ty);
        grad.addColorStop(0, `rgba(235, 248, 255, ${(alpha * 0.95).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(140, 210, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }

    // 2. Steam / Aroma Puffs (Pre-baked sprite stamps -> 0 per-frame gradient allocations!)
    const pArr = particles.puffs;
    const invFireW = 1.0 / Math.max(w * 0.32, 1);
    for (let i = 0; i < pArr.length; i += 8) {
      const life = pArr[i + 4];
      if (life <= 0) continue;
      const frac = life / pArr[i + 5];
      const fade = Math.sin(frac * Math.PI);
      const px = pArr[i] * w;
      const py = pArr[i + 1] * h;
      const rad = pArr[i + 6] * uiScale;
      const type = pArr[i + 7];

      let img = sprites.steamCool;
      let baseA = 0.24;
      if (type === 1) {
        img = sprites.steamGold;
        baseA = 0.32;
      } else if (type === 2) {
        img = sprites.steamWarm;
        baseA = 0.22;
      } else if (type === 3) {
        img = sprites.smokeSoot;
        baseA = 0.36;
      } else {
        const dFire = Math.hypot(px - fx, py - fy) * invFireW;
        if (dFire < 0.85) img = sprites.steamWarm;
      }

      ctx.globalAlpha = fade * baseA;
      ctx.drawImage(img, px - rad, py - rad, rad * 2, rad * 2);
    }
    ctx.globalAlpha = 1.0;

    // 3. Warm Airborne Hearth Dust Motes (Theme 0 — catches soft flickering glow inside firelight cone!)
    if (state.themeMix < 0.95) {
      const mArr = particles.motes;
      const roomVis = 1.0 - state.themeMix;
      const invW = 1.0 / (w * 0.28);
      const invH = 1.0 / (h * 0.36);
      const fyCone = fy - h * 0.14;
      const flickCap = Math.min(1.1, light.flicker);
      for (let i = 0; i < mArr.length; i += 6) {
        const mx = mArr[i] * w;
        const my = mArr[i + 1] * h;
        const sz = mArr[i + 4] * 2.2;
        const ph = mArr[i + 5];
        const dx = (mx - fx) * invW;
        const dy = (my - fyCone) * invH;
        const glow = Math.exp(-(dx * dx + dy * dy) * 1.65) * flickCap;
        if (glow < 0.04) continue;
        const pulse = 0.55 + 0.45 * Math.sin(state.time * 1.9 + ph);
        ctx.globalAlpha = glow * pulse * 0.34 * roomVis;
        ctx.drawImage(sprites.moteWarm, mx - sz, my - sz, sz * 2, sz * 2);
      }
      ctx.globalAlpha = 1.0;
    }

    // 4. Glowing Sparks / Embers (additive blend, hoisted lineCap)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const sArr = particles.sparks;
    for (let i = 0; i < sArr.length; i += 8) {
      const life = sArr[i + 4];
      if (life <= 0) continue;
      const sx = sArr[i] * w;
      const sy = sArr[i + 1] * h;
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
      const frac = life / sArr[i + 5];
      const alpha = Math.min(1, frac * 2.2) * (0.65 + 0.35 * Math.sin(state.time * 18 + i));
      const vx = sArr[i + 2] * w;
      const vy = sArr[i + 3] * h;
      const sz = sArr[i + 6];
      const chem = sArr[i + 7];

      const cr = lerp(255, light.r, chem * 0.85);
      const cg = lerp(lerp(95, 225, frac), light.g, chem * 0.85);
      const cb = lerp(lerp(18, 125, frac), light.b, chem * 0.85);

      ctx.strokeStyle = rgbStr(cr, cg, cb, alpha * 0.92);
      ctx.lineWidth = sz;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - vx * 0.032, sy - vy * 0.032);
      ctx.stroke();
    }
    ctx.restore();

    // 5. Fluttering Glowing Paper Ash
    const aArr = particles.ash;
    for (let i = 0; i < aArr.length; i += 8) {
      const life = aArr[i + 4];
      if (life <= 0) continue;
      const frac = life / aArr[i + 5];
      const ax = aArr[i] * w;
      const ay = aArr[i + 1] * h;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(aArr[i + 6]);
      const flutterScale = 0.4 + 0.6 * Math.abs(Math.cos(aArr[i + 6] * 1.7));
      ctx.scale(1, flutterScale);
      ctx.fillStyle = `rgba(26, 20, 18, ${(frac * 0.85).toFixed(3)})`;
      ctx.fillRect(-5, -3, 10, 6);
      ctx.strokeStyle = rgbStr(255, 115, 28, frac * 0.9);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-5, -3, 10, 6);
      ctx.restore();
    }

    // 6. Photographic 3-Depth Arctic Snow (sprite-stamps -> zero per-frame gradient churn!)
    if (state.themeMix > 0.05) {
      const sn = particles.snow;
      const invW = 1.0 / (w * 0.28);
      const invH = 1.0 / (h * 0.36);
      const flickCap = Math.min(1, light.flicker);
      const tMix = state.themeMix;
      for (let i = 0; i < sn.length; i += 6) {
        const sx = sn[i] * w;
        const sy = sn[i + 1] * h;
        const layer = sn[i + 4];
        const phase = sn[i + 5];

        const dx = (sx - fx) * invW;
        const dy = (sy - fy) * invH;
        const warm = Math.exp(-(dx * dx + dy * dy) * 1.45) * flickCap;

        if (layer < 0.5) {
          const a = (0.16 + 0.34 * warm) * tMix;
          const cr = lerp(192, light.r, warm * 0.88);
          const cg = lerp(224, light.g, warm * 0.88);
          const cb = lerp(248, light.b, warm * 0.88);
          ctx.fillStyle = rgbStr(cr, cg, cb, a);
          ctx.fillRect(sx, sy, 1.4, 1.4);
        } else if (layer < 1.5) {
          const a = (0.26 + 0.42 * warm) * tMix;
          const r = (2.2 + 0.8 * Math.sin(phase)) * uiScale;
          const img = warm > 0.35 ? sprites.snowWarm : sprites.snowCool;
          ctx.globalAlpha = a;
          ctx.drawImage(img, sx - r * 1.3, sy - r * 0.8, r * 2.6, r * 1.6);
        } else {
          const a = (0.10 + 0.16 * warm) * tMix;
          const r = (5.0 + 2.4 * Math.abs(Math.sin(phase))) * uiScale;
          const img = warm > 0.35 ? sprites.snowWarm : sprites.snowCool;
          ctx.globalAlpha = a;
          ctx.drawImage(img, sx - r, sy - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1.0;
    }

    // 7. Hot Steak Fat Drips falling into fire
    if (particles.drips) {
      const dArr = particles.drips;
      ctx.fillStyle = rgbStr(lerp(245, light.r, 0.55), lerp(185, light.g, 0.55), lerp(82, light.b, 0.55), 0.88);
      for (let i = 0; i < dArr.length; i += 6) {
        const life = dArr[i + 4];
        if (life <= 0) continue;
        const dx = dArr[i] * w;
        const dy = dArr[i + 1] * h;
        const vy = dArr[i + 3] * h;
        const len = Math.min(11, Math.max(4, vy * 0.018));
        ctx.beginPath();
        ctx.moveTo(dx, dy - len);
        ctx.quadraticCurveTo(dx + 2.2, dy - len * 0.2, dx, dy + 2.2);
        ctx.quadraticCurveTo(dx - 2.2, dy - len * 0.2, dx, dy - len);
        ctx.fill();
      }
    }

    // 8. Thrown Parabolic Items (Flight with projected ground shadow -> Micro-Bounce -> Char/Settle)
    for (let i = 0; i < particles.thrown.length; i++) {
      const it = particles.thrown[i];
      if (!it.active) continue;
      const x = it.x * w;
      const y = it.y * h;
      const gy = it.groundY * h;
      const alt = Math.max(0, it.groundY - it.y);

      if (it.phase === 'flight') {
        const p = it.progress;
        const shAlpha = Math.max(0.06, 0.34 * (1.0 - alt * 2.4)) * (1.0 - p * 0.45);
        const shRx = (18 + alt * 42) * lerp(1.1, 0.72, p) * uiScale;
        const shRy = shRx * 0.34;
        ctx.fillStyle = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(x, gy + 4, shRx, shRy, 0, 0, Math.PI * 2);
        ctx.fill();

        const sc = lerp(1.18, 0.66, p) * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, 1.0, light, p, 0);
      } else {
        const sp = Math.min(1.0, it.settleTime / Math.max(0.01, it.settleDuration));
        const alpha = sp > 0.62 ? (1.0 - sp) / 0.38 : 1.0;
        const sc = lerp(0.66, 0.56, sp) * uiScale;
        this._drawItemSprite(ctx, it.itemId, x, y, it.angle, sc, alpha, light, 1.0, sp);
      }
    }

    // 9. Active Drag Preview (velocity-matched fading dotted trajectory arc!)
    if (dragPreview && dragPreview.active) {
      const sx = dragPreview.x * w;
      const sy = dragPreview.y * h;
      const dist = Math.hypot(firePos.x - dragPreview.x, firePos.y - dragPreview.y);
      const baseArc = Math.max(0.12, Math.min(0.28, 0.14 + dist * 0.28));
      const flickLift = Math.max(-0.06, Math.min(0.14, -(dragPreview.vy || 0) * 0.09));
      const arcLift = Math.max(0.10, Math.min(0.34, baseArc + flickLift));
      const cx = ((dragPreview.x + firePos.x) * 0.5 + Math.max(-0.14, Math.min(0.14, (dragPreview.vx || 0) * 0.11))) * w;
      const cy = (Math.min(dragPreview.y, firePos.y) - arcLift) * h;

      for (let s = 1; s <= 11; s++) {
        const t = s / 12;
        const inv = 1 - t;
        const px = inv * inv * sx + 2 * inv * t * cx + t * t * fx;
        const py = inv * inv * sy + 2 * inv * t * cy + t * t * fy;
        const dotA = Math.sin(t * Math.PI) * 0.48;
        const dotR = lerp(3.0, 1.5, t) * uiScale;
        ctx.fillStyle = rgbStr(lerp(255, light.r, 0.5), lerp(218, light.g, 0.5), lerp(165, light.b, 0.5), dotA);
        ctx.beginPath();
        ctx.arc(px, py, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      const tilt = Math.max(-0.55, Math.min(0.55, (dragPreview.vx || 0) * 0.14 - 0.14));
      this._drawItemSprite(ctx, dragPreview.itemId, sx, sy, tilt, 1.24 * uiScale, 0.98, light, 0.42, 0);
    }

    // 10. Roasting Skewer (Marshmallow or Ribeye Steak with live fire optical rim-light)
    if (state.roast.tool !== 'none') {
      this._drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale);
    }
  }

  _drawItemSprite(ctx, itemId, x, y, angle, scale, alpha, light, proximity, charAmt = 0) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    // Warm firelight rim strength as item nears flames (zero ctx.shadowBlur software raster lag!)
    const rim = 0.22 + 0.78 * proximity;
    if (charAmt < 0.05) {
      ctx.fillStyle = 'rgba(0,0,0,0.30)';
      ctx.beginPath();
      ctx.ellipse(1, 5, 22, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (itemId === 'oak') {
      // Hand-split seasoned oak firewood: asymmetric wedge with split heartwood face + furrowed dark bark
      ctx.beginPath();
      ctx.moveTo(-26, -6);
      ctx.lineTo(-22, -10.5);
      ctx.lineTo(18, -9.5);
      ctx.lineTo(25, -4);
      ctx.lineTo(24, 7.5);
      ctx.lineTo(16, 10.5);
      ctx.lineTo(-23, 9.5);
      ctx.lineTo(-27, 4);
      ctx.closePath();

      const barkDark = lerp(1.0, 0.22, charAmt);
      const grad = ctx.createLinearGradient(0, -11, 0, 11);
      grad.addColorStop(0, rgbStr(42 * barkDark, 24 * barkDark, 14 * barkDark));
      grad.addColorStop(0.36, rgbStr(92 * barkDark, 56 * barkDark, 30 * barkDark));
      // Pale split heartwood face catching warm firelight
      grad.addColorStop(0.42, rgbStr(lerp(158, 42, charAmt), lerp(108, 24, charAmt), lerp(64, 15, charAmt)));
      grad.addColorStop(0.84, rgbStr(lerp(132, light.r, rim * 0.45) * barkDark, lerp(86, light.g, rim * 0.45) * barkDark, lerp(48, light.b, rim * 0.45) * barkDark));
      grad.addColorStop(1, rgbStr(lerp(70, light.r, rim * 0.75), lerp(40, light.g, rim * 0.75), lerp(20, light.b, rim * 0.75)));
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Furrowed bark ridges along top & split grain fibers along lower heartwood
      ctx.strokeStyle = 'rgba(18, 8, 4, 0.62)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(-21, -6.5); ctx.quadraticCurveTo(-4, -8.5, 14, -6.2);
      ctx.moveTo(-19, -3.0); ctx.quadraticCurveTo(2, -4.5, 16, -2.5);
      ctx.stroke();

      ctx.strokeStyle = `rgba(92, 52, 22, ${(0.42 * barkDark).toFixed(3)})`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-22, 2.2); ctx.quadraticCurveTo(-2, 4.2, 15, 2.0);
      ctx.moveTo(-18, 6.0); ctx.quadraticCurveTo(0, 7.2, 14, 5.8);
      ctx.stroke();

      // Cut end-grain face with concentric growth rings & radial split crack
      ctx.fillStyle = rgbStr(lerp(198, 52, charAmt), lerp(146, 30, charAmt), lerp(92, 18, charAmt));
      ctx.beginPath();
      ctx.ellipse(20.5, 0.5, 5.8, 9.2, 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(72, 38, 16, 0.68)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.ellipse(20.5, 0.5, 3.6, 5.8, 0.08, 0, Math.PI * 2);
      ctx.ellipse(20.5, 0.5, 1.6, 2.8, 0.08, 0, Math.PI * 2);
      ctx.moveTo(20.5, 0.5); ctx.lineTo(25.2, 3.8);
      ctx.stroke();

      // Glowing molten ember ignition along underside during settle phase!
      if (charAmt > 0.05) {
        ctx.strokeStyle = rgbStr(light.r, Math.min(255, light.g * 1.1), light.b, Math.min(0.95, charAmt * 1.35));
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-21, 9.0); ctx.quadraticCurveTo(0, 10.5, 17, 9.2);
        ctx.stroke();
      }
    } else if (itemId === 'pinecone') {
      // Spiral layered woody pinecone scales with deep crevice shading & firelit tips
      const dark = lerp(1.0, 0.28, charAmt);
      const baseG = ctx.createRadialGradient(-3, -2, 2, 0, 0, 17);
      baseG.addColorStop(0, rgbStr(104 * dark, 62 * dark, 34 * dark));
      baseG.addColorStop(0.65, rgbStr(54 * dark, 30 * dark, 16 * dark));
      baseG.addColorStop(1, '#160b05');
      ctx.fillStyle = baseG;
      ctx.beginPath();
      ctx.ellipse(0, 0, 16.5, 11.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Woody stem nub
      ctx.fillStyle = '#331c0e';
      ctx.fillRect(-19, -2.2, 4.5, 4.4);

      for (let row = -1; row <= 1; row++) {
        for (let k = -11; k <= 10; k += 4.5) {
          const sy = row * 4.2 + ((Math.round(k) & 1) ? 1.1 : -1.0);
          ctx.fillStyle = row === 1
            ? rgbStr(lerp(122 * dark, light.r, rim * 0.72), lerp(72 * dark, light.g, rim * 0.72), lerp(38 * dark, light.b, rim * 0.72))
            : rgbStr(86 * dark, 48 * dark, 25 * dark);
          ctx.beginPath();
          ctx.ellipse(k, sy, 3.8, 2.3, 0.28 * row, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(20, 9, 4, 0.55)';
          ctx.lineWidth = 0.65;
          ctx.stroke();
        }
      }
      if (charAmt > 0.05) {
        ctx.strokeStyle = rgbStr(light.r, light.g, light.b, Math.min(0.95, charAmt * 1.4));
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(0, 2, 14, 8, 0, 0.15, Math.PI - 0.15);
        ctx.stroke();
      }
    } else if (itemId === 'paper') {
      // Curled vintage parchment letter with warm translucent firelight glow & scorching ember edge
      const pG = ctx.createLinearGradient(-15, -11, 15, 11);
      pG.addColorStop(0, rgbStr(lerp(236, 48, charAmt), lerp(222, 34, charAmt), lerp(196, 26, charAmt)));
      pG.addColorStop(0.68, rgbStr(lerp(206, 36, charAmt), lerp(184, 24, charAmt), lerp(148, 18, charAmt)));
      pG.addColorStop(1, rgbStr(lerp(178, light.r, rim * 0.72), lerp(136, light.g, rim * 0.72), lerp(88, light.b, rim * 0.72)));
      ctx.fillStyle = pG;
      ctx.beginPath();
      ctx.moveTo(-16, -9);
      ctx.quadraticCurveTo(-2, -14, 15, -10);
      ctx.quadraticCurveTo(18, 1, 13, 11);
      ctx.quadraticCurveTo(-1, 13, -14, 9);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      // Subtle handwritten ink lines
      ctx.strokeStyle = `rgba(98, 74, 48, ${(0.52 * (1 - charAmt * 0.7)).toFixed(3)})`;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(-10, -4); ctx.quadraticCurveTo(-1, -5.5, 9, -4.5);
      ctx.moveTo(-10,  0.5); ctx.quadraticCurveTo(-2, 0, 8, 0.5);
      ctx.moveTo(-10,  5); ctx.lineTo(4, 4.5);
      ctx.stroke();
      if (charAmt > 0.04) {
        ctx.strokeStyle = rgbStr(255, 118, 28, Math.min(1, charAmt * 1.6));
        ctx.lineWidth = 2.0;
        ctx.stroke();
      }
    } else if (itemId === 'salt') {
      // Woven burlap copper-salt pouch tied with hemp twine + crystalline teal shimmer
      const pouchG = ctx.createRadialGradient(-3, 2, 2, 0, 2, 15);
      pouchG.addColorStop(0, '#6a5b46');
      pouchG.addColorStop(0.62, '#362d23');
      pouchG.addColorStop(1, '#1a1512');
      ctx.fillStyle = pouchG;
      ctx.beginPath();
      ctx.moveTo(-7, -10);
      ctx.bezierCurveTo(-14, -3, -15, 12, 0, 14);
      ctx.bezierCurveTo(15, 12, 14, -3, 7, -10);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      // Burlap gather folds
      ctx.strokeStyle = 'rgba(20, 15, 10, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-3, -8); ctx.quadraticCurveTo(-6, 3, -3, 11);
      ctx.moveTo(3, -8); ctx.quadraticCurveTo(6, 3, 3, 11);
      ctx.stroke();
      // Twine tie & glowing copper-salt crystals peeking at pouch neck
      ctx.fillStyle = '#b48d52';
      ctx.fillRect(-7, -11, 14, 3.2);
      const glim = ctx.createRadialGradient(0, -12, 1, 0, -12, 9);
      glim.addColorStop(0, 'rgba(125, 255, 236, 0.96)');
      glim.addColorStop(1, 'rgba(20, 160, 145, 0)');
      ctx.fillStyle = glim;
      ctx.beginPath();
      ctx.arc(0, -12, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (itemId === 'snowball') {
      // Rough hand-packed powdery snow lump (NOT a shiny sphere!)
      ctx.shadowBlur = 0;
      const halo = ctx.createRadialGradient(0, 0, 6, 0, 0, 17);
      halo.addColorStop(0, 'rgba(220, 238, 252, 0.45)');
      halo.addColorStop(1, 'rgba(180, 215, 240, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();

      const grad = ctx.createRadialGradient(-4, -4, 2, 1, 1, 13);
      grad.addColorStop(0, '#eef6fd');
      grad.addColorStop(0.62, '#a7c6de');
      grad.addColorStop(1, rgbStr(lerp(72, light.r, rim * 0.72), lerp(108, light.g, rim * 0.72), lerp(148, light.b, rim * 0.72)));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-12, -2);
      ctx.bezierCurveTo(-11, -12, 2, -14, 11, -7);
      ctx.bezierCurveTo(15, 0, 11, 12, 1, 12);
      ctx.bezierCurveTo(-9, 12, -13, 6, -12, -2);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  _drawDynamicWoodpile(ctx, state, w, h, light) {
    const wp = state.woodpile;
    if (!wp || wp.count <= 0) return;

    const aspect = Math.max(w, 1) / Math.max(h, 1);
    const tMix = state.themeMix;
    // Exact upper-log slots matching backdrop.glsl.js blendWoodpile (i = 3, 4, 5, 6)
    const slots = [
      { cx: -0.056, cy: 0.016, rx: 0.042, ry: 0.036, tilt: -0.18, split: true,  tone: 0.92 },
      { cx:  0.036, cy: 0.018, rx: 0.045, ry: 0.037, tilt:  0.12, split: false, tone: 1.06 },
      { cx:  0.104, cy: 0.014, rx: 0.032, ry: 0.029, tilt: -0.25, split: false, tone: 0.86 },
      { cx: -0.008, cy: 0.072, rx: 0.040, ry: 0.034, tilt:  0.09, split: true,  tone: 1.00 }
    ];

    const renderPileForTheme = (isAurora, alphaVis) => {
      if (alphaVis <= 0.01) return;
      const pileX = isAurora ? 0.22 : 0.165;
      const pileY = isAurora ? 0.112 : 0.138;
      const scale = isAurora ? 0.56 : 0.84;
      const parAmt = isAurora ? 0.011 : 0.012;
      const snowAmt = isAurora ? 0.78 : 0.0;
      const fireWarm = Math.min(1.0, light.flicker * (isAurora ? 0.42 : 0.68));

      ctx.save();
      for (let idx = 0; idx < wp.count; idx++) {
        const s = slots[idx];
        const isNewest = (idx === wp.count - 1);
        const fadeIn = isNewest ? wp.restockFade : 1.0;
        const dropOff = isNewest ? (1.0 - fadeIn) * 14.0 : 0.0;
        const jostleAmp = wp.jostle * (idx === wp.count - 1 ? 2.8 : 1.5);
        const jx = Math.sin(wp.jostlePhase + idx * 1.7) * jostleAmp;
        const jy = Math.abs(Math.cos(wp.jostlePhase * 0.8 + idx * 1.1)) * jostleAmp * 0.65;
        const jTilt = Math.sin(wp.jostlePhase + idx * 2.1) * wp.jostle * 0.045;

        // Exact world-to-screen mapping matching WebGL2 backdrop parallax!
        const wx = pileX + (s.cx * scale) / aspect - state.parallaxX * parAmt;
        const wy = pileY + (s.cy * scale) - state.parallaxY * parAmt;
        const x = wx * w + jx;
        const y = (1.0 - wy) * h - dropOff + jy;
        const rx = s.rx * scale * h;
        const ry = s.ry * scale * h;

        ctx.save();
        ctx.globalAlpha = alphaVis * fadeIn;
        ctx.translate(x, y);
        ctx.rotate(-s.tilt + jTilt);

        // Soft contact shadow onto lower logs
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
        ctx.beginPath();
        ctx.ellipse(0, ry * 0.52, rx * 0.96, ry * 0.52, 0, 0, Math.PI * 2);
        ctx.fill();

        const traceFace = (ox, oy, sx, sy) => {
          ctx.beginPath();
          if (s.split) {
            ctx.ellipse(ox, oy, sx, sy, 0, -Math.PI * 0.88, Math.PI * 0.12);
            ctx.lineTo(ox - sx * 0.92, oy + sy * 0.42);
            ctx.closePath();
          } else {
            ctx.ellipse(ox, oy, sx, sy, 0, 0, Math.PI * 2);
          }
        };

        // 1) Recessed dark bark depth cylinder receding slightly up-right (matched to WebGL ACES+vignette tone!)
        const bx = rx * 0.34;
        const by = -ry * 0.32;
        const barkG = ctx.createLinearGradient(-rx, -ry, rx, ry);
        if (isAurora) {
          barkG.addColorStop(0, '#0e131c');
          barkG.addColorStop(0.65, '#201a18');
          barkG.addColorStop(1, rgbStr(lerp(32, light.r, fireWarm * 0.28), lerp(24, light.g, fireWarm * 0.28), lerp(20, light.b, fireWarm * 0.28)));
        } else {
          barkG.addColorStop(0, '#120905');
          barkG.addColorStop(0.55, '#2c180c');
          barkG.addColorStop(1, rgbStr(lerp(56, light.r, fireWarm * 0.38), lerp(30, light.g, fireWarm * 0.38), lerp(14, light.b, fireWarm * 0.38)));
        }
        ctx.fillStyle = barkG;
        traceFace(bx, by, rx * 1.03, ry * 1.03);
        ctx.fill();

        // 2) Weathered cut oak end-grain face matched seamlessly to warm firelit WebGL base logs!
        const faceG = ctx.createRadialGradient(rx * 0.24, -ry * 0.08, rx * 0.08, 0, 0, rx * 1.04);
        const hR = (isAurora ? 68 : 112) * s.tone;
        const hG = (isAurora ? 52 : 66) * s.tone;
        const hB = (isAurora ? 44 : 34) * s.tone;
        faceG.addColorStop(0, rgbStr(lerp(hR, light.r, fireWarm * 0.34), lerp(hG, light.g, fireWarm * 0.34), lerp(hB, light.b, fireWarm * 0.34)));
        faceG.addColorStop(0.62, rgbStr(hR * 0.56, hG * 0.48, hB * 0.40));
        faceG.addColorStop(0.84, isAurora ? '#171416' : '#201109');
        faceG.addColorStop(1, isAurora ? '#0c0f16' : '#110804');
        ctx.fillStyle = faceG;
        traceFace(0, 0, rx, ry);
        ctx.fill();

        // Soft muted growth rings & subtle weathered radial drying split (zero harsh vector lines!)
        ctx.save();
        traceFace(0, 0, rx * 0.88, ry * 0.88);
        ctx.clip();
        ctx.strokeStyle = isAurora ? 'rgba(16, 12, 10, 0.20)' : 'rgba(34, 16, 6, 0.22)';
        ctx.lineWidth = Math.max(0.7, rx * 0.04);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.58, ry * 0.58, 0, 0, Math.PI * 2);
        ctx.ellipse(0, 0, rx * 0.30, ry * 0.30, 0, 0, Math.PI * 2);
        ctx.moveTo(0, 0);
        ctx.lineTo(rx * 0.62 * Math.cos(idx * 1.8), ry * 0.62 * Math.sin(idx * 1.8));
        ctx.stroke();

        // Arctic snow dusting cap on upper bark/face in Aurora theme
        if (snowAmt > 0.1) {
          const snG = ctx.createLinearGradient(0, -ry, 0, -ry * 0.05);
          snG.addColorStop(0, 'rgba(164, 196, 224, 0.68)');
          snG.addColorStop(1, 'rgba(120, 156, 190, 0)');
          ctx.fillStyle = snG;
          ctx.fillRect(-rx, -ry, rx * 2, ry * 0.98);
        }
        ctx.restore();

        // Warm firelight rim kiss on right side (gently boosts on hover/touch proximity for topmost log!)
        const rimBoost = isNewest ? (0.30 + wp.hoverGlow * 0.40) : 0.20;
        ctx.strokeStyle = rgbStr(light.r, light.g, light.b, fireWarm * rimBoost);
        ctx.lineWidth = Math.max(1.0, rx * 0.052);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.96, ry * 0.96, 0, -Math.PI * 0.42, Math.PI * 0.36);
        ctx.stroke();

        ctx.restore();
      }
      ctx.restore();
    };

    if (tMix < 0.99) renderPileForTheme(false, 1.0 - tMix);
    if (tMix > 0.01) renderPileForTheme(true, tMix);
  }

  _drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale = 1.0) {
    const r = state.roast;
    const kickY = -Math.sin(Math.min(1, r.flipKick) * Math.PI) * 10.0 * uiScale;
    const tx = r.x * w;
    const ty = r.y * h + kickY;
    // Anchor handle naturally off bottom-right
    const handleX = w * 0.95;
    const handleY = h * 0.99;
    const dx = tx - handleX;
    const dy = ty - handleY;
    const swayTilt = Math.max(-0.15, Math.min(0.15, (r.vx || 0) * 0.06));
    const stickAngle = Math.atan2(dy, dx) + swayTilt;

    // Proximity to fire drives warm rim-light & subsurface glow intensity
    const dFire = Math.hypot((tx - fx) / (w * 0.30), (ty - fy) / (h * 0.35));
    const rimAmt = Math.min(1, Math.exp(-dFire * dFire * 0.85) * light.flicker);

    ctx.save();
    // 1. Forged blackened-iron roasting fork shaft (steak) or natural peeled birch twig (marshmallow)
    if (r.tool === 'steak') {
      const ironGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      ironGrad.addColorStop(0, '#24140a');
      ironGrad.addColorStop(0.27, '#4f2e18'); // Turned walnut handle
      ironGrad.addColorStop(0.285, '#8a6838');// Brass ferrule collar
      ironGrad.addColorStop(0.30, '#1e1e22'); // Hammered blackened steel shaft
      ironGrad.addColorStop(0.80, '#3a393f');
      ironGrad.addColorStop(1, rgbStr(lerp(96, light.r, rimAmt * 0.72), lerp(92, light.g, rimAmt * 0.72), lerp(96, light.b, rimAmt * 0.72)));
      ctx.strokeStyle = ironGrad;
      ctx.lineWidth = 6.0 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      // Warm metallic edge specular catching hearth light
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.40);
      ctx.lineWidth = 1.4 * uiScale;
      ctx.beginPath();
      ctx.moveTo(lerp(handleX, tx, 0.32), lerp(handleY, ty, 0.32) - 1.6);
      ctx.lineTo(tx, ty - 1.6);
      ctx.stroke();
    } else {
      // Natural peeled hazel/birch twig with organic subtle bend & bark warmth
      const midX = lerp(handleX, tx, 0.52) - dy * 0.018;
      const midY = lerp(handleY, ty, 0.52) + dx * 0.018;
      const shaftGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      shaftGrad.addColorStop(0, '#26170d');
      shaftGrad.addColorStop(0.55, '#5b3c22');
      shaftGrad.addColorStop(0.86, '#a8845a'); // Peeled pale sapwood near roasting tip
      shaftGrad.addColorStop(1, rgbStr(lerp(135, light.r, rimAmt * 0.65), lerp(98, light.g, rimAmt * 0.65), lerp(62, light.b, rimAmt * 0.65)));
      ctx.strokeStyle = shaftGrad;
      ctx.lineWidth = 5.2 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.quadraticCurveTo(midX, midY, tx, ty);
      ctx.stroke();

      // Subtle twig bark highlight & tiny trimmed branch knot
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.28);
      ctx.lineWidth = 1.2 * uiScale;
      ctx.beginPath();
      ctx.moveTo(lerp(handleX, tx, 0.4), lerp(handleY, ty, 0.4) - 1.4);
      ctx.lineTo(tx, ty - 1.4);
      ctx.stroke();
    }

    // 2. Render food at skewer tip with visible 3D rolling rotation & angular quadrant browning!
    ctx.translate(tx, ty);
    ctx.rotate(stickAngle);
    const foodScale = uiScale * 1.32;
    ctx.scale(foodScale, foodScale);

    // Determine visible top/mid/bottom quadrants based on current rotation angle
    const normAng = ((r.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const qFloat = (normAng / (Math.PI * 0.5)) % 4;
    const q0 = Math.floor(qFloat) % 4;
    const q1 = (q0 + 1) % 4;
    const q2 = (q0 + 2) % 4;
    const frac = qFloat - Math.floor(qFloat);
    const botDone = lerp(r.sides[q0], r.sides[q1], frac);
    const topDone = lerp(r.sides[q2], r.sides[(q2 + 1) % 4], frac);
    const avgDone = (r.sides[0] + r.sides[1] + r.sides[2] + r.sides[3]) * 0.25;
    const maxDone = Math.max(r.sides[0], r.sides[1], r.sides[2], r.sides[3]);
    const rollShift = Math.sin(r.angle * 2.0) * 4.4;

    if (r.tool === 'marshmallow') {
      // Plump sculptural 3D marshmallow that puffs, cracks slightly & sags warmly as it caramelizes!
      const puff = 1.0 + Math.min(0.22, avgDone * 0.22);
      const meltSag = Math.min(3.4, Math.max(0, avgDone - 0.30) * 4.4);
      const mw = 31 * puff;
      const mh = 21.5 * puff;

      // Tapered charred tip of wooden twig poking cleanly out the far side of the marshmallow
      ctx.strokeStyle = avgDone > 0.45 ? '#2c180b' : '#b89468';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mw * 0.36, 0);
      ctx.lineTo(mw * 0.58, 0);
      ctx.stroke();

      // Soft contact shadow (zero shadowBlur!)
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 4.5 + meltSag * 0.5, mw * 0.50, mh * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();

      const traceMarshmallow = () => {
        ctx.beginPath();
        ctx.moveTo(-mw * 0.45, -mh * 0.48);
        ctx.quadraticCurveTo(0, -mh * 0.56, mw * 0.44, -mh * 0.46);
        ctx.quadraticCurveTo(mw * 0.55, meltSag * 0.35, mw * 0.44, mh * 0.48 + meltSag);
        ctx.quadraticCurveTo(0, mh * 0.58 + meltSag * 1.25, -mw * 0.45, mh * 0.47 + meltSag * 0.72);
        ctx.quadraticCurveTo(-mw * 0.55, 0, -mw * 0.45, -mh * 0.48);
        ctx.closePath();
      };

      const cTop = marshmallowColor(topDone);
      const cBot = marshmallowColor(botDone);
      const mGrad = ctx.createLinearGradient(0, -mh * 0.56, 0, mh * 0.58 + meltSag);
      mGrad.addColorStop(0, rgbStr(cTop[0], cTop[1], cTop[2]));
      mGrad.addColorStop(0.28, rgbStr(lerp(cTop[0], 255, 0.14 * (1 - Math.min(1, topDone))), lerp(cTop[1], 250, 0.12 * (1 - Math.min(1, topDone))), lerp(cTop[2], 242, 0.10 * (1 - Math.min(1, topDone)))));
      mGrad.addColorStop(0.58, rgbStr(lerp(cTop[0], cBot[0], 0.52), lerp(cTop[1], cBot[1], 0.52), lerp(cTop[2], cBot[2], 0.52)));
      mGrad.addColorStop(0.88, rgbStr(cBot[0], cBot[1], cBot[2]));
      mGrad.addColorStop(1, rgbStr(
        lerp(cBot[0], light.r, rimAmt * 0.54),
        lerp(cBot[1], light.g, rimAmt * 0.54),
        lerp(cBot[2], light.b, rimAmt * 0.54)
      ));

      ctx.save();
      traceMarshmallow();
      ctx.fillStyle = mGrad;
      ctx.fill();
      ctx.clip();

      // Subtle organic micro-grain texture stamped inside marshmallow skin
      if (avgDone > 0.18) {
        ctx.globalAlpha = Math.min(0.42, (avgDone - 0.18) * 0.55);
        ctx.drawImage(this.sprites.grainTile, -mw * 0.6, -mh * 0.6 + rollShift * 0.7, mw * 1.25, mh * 1.3);
        ctx.globalAlpha = 1.0;
      }

      // Soft warm subsurface translucency glow seeping upward from bottom rim when near fire
      const subG = ctx.createRadialGradient(0, mh * 0.45, 1, 0, mh * 0.45, mh * 0.85);
      const subAlpha = rimAmt * (0.28 * (1 - Math.min(0.85, botDone * 0.75)));
      subG.addColorStop(0, rgbStr(light.r, light.g, light.b, subAlpha));
      subG.addColorStop(1, rgbStr(light.r, light.g, light.b, 0));
      ctx.fillStyle = subG;
      ctx.fillRect(-mw * 0.6, -mh * 0.6, mw * 1.2, mh * 1.4);

      // Multi-layered blistered caramelization spots (toasted outer ring + glossy amber bubble + gooey crack!)
      if (avgDone > 0.24) {
        const toastAmt = Math.min(1, (avgDone - 0.24) / 0.48);
        const charFactor = Math.max(0, Math.min(1, (maxDone - 0.85) / 0.35));
        const blisters = [
          [-mw * 0.20, mh * 0.12 + rollShift * 0.52, 5.4, 2.9, 0.16],
          [ mw * 0.14, -mh * 0.12 - rollShift * 0.48, 4.6, 2.3, -0.22],
          [-mw * 0.03, mh * 0.28 + rollShift * 0.42, 6.2, 2.7, 0.08],
          [ mw * 0.24, mh * 0.16 - rollShift * 0.38, 3.6, 1.9, -0.15],
          [-mw * 0.28, -mh * 0.14 + rollShift * 0.34, 3.8, 2.0, 0.28]
        ];
        for (const [bx, by, rx, ry, rot] of blisters) {
          if (Math.abs(by) > mh * 0.48) continue;
          // Outer caramelized rim
          ctx.fillStyle = charFactor > 0.35
            ? `rgba(18, 9, 5, ${(0.76 * toastAmt).toFixed(3)})`
            : `rgba(134, 58, 14, ${(0.52 * toastAmt).toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(bx, by, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
          // Inner warm puffed sugar blister highlight
          if (charFactor < 0.7) {
            ctx.fillStyle = `rgba(232, 146, 52, ${(0.42 * toastAmt * (1 - charFactor)).toFixed(3)})`;
            ctx.beginPath();
            ctx.ellipse(bx - rx * 0.14, by - ry * 0.15, rx * 0.55, ry * 0.48, rot, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Subtle molten expansion crack revealing gooey ivory core when well-toasted
        if (avgDone > 0.52 && maxDone < 1.15) {
          const gooA = Math.min(0.68, (avgDone - 0.52) * 1.4);
          ctx.strokeStyle = `rgba(255, 246, 224, ${gooA.toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-mw * 0.14, mh * 0.04 + rollShift * 0.35);
          ctx.quadraticCurveTo(0, mh * 0.10 + rollShift * 0.35, mw * 0.12, mh * 0.02 + rollShift * 0.35);
          ctx.stroke();
        }
      }

      // Glowing cherry-orange ember veins along charred crust when burning or heavily charred!
      if (r.onFire || maxDone > 0.96) {
        const emberPulse = 0.62 + 0.38 * Math.sin(state.time * 16.0);
        const emberA = (r.onFire ? 0.92 : Math.min(0.85, (maxDone - 0.96) * 3.0)) * emberPulse;
        ctx.strokeStyle = `rgba(255, 92, 18, ${emberA.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-mw * 0.30, mh * 0.24);
        ctx.quadraticCurveTo(-mw * 0.05, mh * 0.34, mw * 0.24, mh * 0.20);
        ctx.moveTo(-mw * 0.12, -mh * 0.16);
        ctx.quadraticCurveTo(mw * 0.08, -mh * 0.04, mw * 0.28, -mh * 0.14);
        ctx.stroke();
      }
      ctx.restore();

      // Soft powdery end-cap perspective ellipse (with wooden skewer puncture shadow!)
      ctx.fillStyle = rgbStr(lerp(cTop[0], 232, 0.24), lerp(cTop[1], 220, 0.24), lerp(cTop[2], 204, 0.24), 0.82);
      ctx.beginPath();
      ctx.ellipse(mw * 0.42, meltSag * 0.2, 4.2, mh * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.fillStyle = 'rgba(42, 22, 10, 0.55)';
      ctx.beginPath();
      ctx.ellipse(mw * 0.42, 0, 1.8, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Warm translucent firelight rim along bottom curve (pulses incandescent right before ignition!)
      const ignPulse = r.nearIgnition > 0.25 && !r.onFire
        ? (r.nearIgnition * (0.65 + 0.35 * Math.sin(state.time * 22.0)))
        : 0;
      ctx.strokeStyle = rgbStr(
        lerp(light.r, 255, ignPulse),
        lerp(light.g, 110, ignPulse),
        lerp(light.b, 20, ignPulse),
        Math.min(1, rimAmt * 0.78 + ignPulse * 0.55)
      );
      ctx.lineWidth = 2.1 + ignPulse * 1.5;
      ctx.beginPath();
      ctx.moveTo(-mw * 0.36, mh * 0.46 + meltSag * 0.8);
      ctx.quadraticCurveTo(0, mh * 0.56 + meltSag * 1.15, mw * 0.34, mh * 0.46 + meltSag * 0.8);
      ctx.stroke();

      // Perfect golden caramel specular sheen
      const summary = state.getRoastSummary();
      if (summary.stage === 'perfect' && !r.onFire) {
        const glint = 0.58 + 0.42 * Math.sin(state.time * 5.2);
        ctx.fillStyle = `rgba(255, 244, 196, ${(glint * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(-6, -5, 5.2, 1.8, -0.18, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (r.tool === 'steak') {
      // Subtle 3D foreshortening pulse during a 90/180-deg flip so you physically SEE the ribeye turn!
      const flipSquash = 0.74 + 0.26 * Math.abs(Math.cos(r.angle));
      ctx.scale(1.0, flipSquash);

      // Authentic Prime Thick-Cut Ribeye silhouette (distinct Spinalis cap lobe + Longissimus eye + tapered tail)
      const traceRibeye = (oy) => {
        ctx.beginPath();
        ctx.moveTo(-36, -3 + oy);
        ctx.bezierCurveTo(-39, -22 + oy, -14, -29 + oy, 7, -24 + oy);   // Lush Spinalis cap
        ctx.bezierCurveTo(26, -20 + oy, 39, -9 + oy, 37, 4 + oy);       // Tapered tail
        ctx.bezierCurveTo(36, 18 + oy, 19, 26 + oy, 2, 23 + oy);        // Lower fat-cap belly
        ctx.bezierCurveTo(-16, 21 + oy, -34, 17 + oy, -36, -3 + oy);    // Thick heel
        ctx.closePath();
      };

      // 2a) Forged blackened-steel double-prong campfire fork collar & entry prongs
      ctx.strokeStyle = '#525058';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-48, 0); ctx.quadraticCurveTo(-39, -8.5, -30, -8.5);
      ctx.moveTo(-48, 0); ctx.quadraticCurveTo(-39,  8.5, -30,  8.5);
      ctx.stroke();

      // 2b) Soft drop silhouette + thick 3D seared cross-section side wall (shows juicy 1.5-inch thickness!)
      ctx.fillStyle = 'rgba(0,0,0,0.36)';
      traceRibeye(10.5);
      ctx.fill();

      const sideGrad = ctx.createLinearGradient(0, -20, 0, 32);
      sideGrad.addColorStop(0, avgDone < 0.42 ? '#6d231c' : '#35170e');
      sideGrad.addColorStop(0.55, avgDone < 0.42 ? '#4a1712' : '#220e08');
      sideGrad.addColorStop(0.85, '#180905');
      sideGrad.addColorStop(1, rgbStr(lerp(42, light.r, rimAmt * 0.55), lerp(18, light.g, rimAmt * 0.55), lerp(10, light.b, rimAmt * 0.55)));
      ctx.fillStyle = sideGrad;
      traceRibeye(7.2);
      ctx.fill();

      // Caramelized side fat-cap strip visible along the 3D lower thickness wall!
      const fatR = lerp(248, 212, Math.min(1, avgDone * 1.15));
      const fatG = lerp(234, 146, Math.min(1, avgDone * 1.15));
      const fatB = lerp(210, 64,  Math.min(1, avgDone * 1.15));
      ctx.strokeStyle = rgbStr(fatR * 0.78, fatG * 0.72, fatB * 0.65, 0.72);
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-24, 21);
      ctx.bezierCurveTo(-6, 28, 16, 28, 30, 17);
      ctx.stroke();

      // 2c) Top Prime Ribeye Cut Surface (clipped cleanly for marbling, fiber grain, Maillard crust & tallow!)
      ctx.save();
      traceRibeye(0);
      const cTop = steakColor(topDone);
      const cBot = steakColor(botDone);
      const sGrad = ctx.createRadialGradient(-6, -6, 5, 0, 2, 42);
      sGrad.addColorStop(0, rgbStr(cTop[0] * 1.12, cTop[1] * 1.08, cTop[2] * 1.05));
      sGrad.addColorStop(0.52, rgbStr(lerp(cTop[0], cBot[0], 0.52), lerp(cTop[1], cBot[1], 0.52), lerp(cTop[2], cBot[2], 0.52)));
      sGrad.addColorStop(0.84, rgbStr(cBot[0] * 0.80, cBot[1] * 0.76, cBot[2] * 0.74));
      sGrad.addColorStop(1, rgbStr(
        lerp(cBot[0] * 0.60, light.r, rimAmt * 0.50),
        lerp(cBot[1] * 0.55, light.g, rimAmt * 0.50),
        lerp(cBot[2] * 0.50, light.b, rimAmt * 0.50)
      ));
      ctx.fillStyle = sGrad;
      ctx.fill();
      ctx.clip();

      // Pre-baked organic mottled micro-grain texture (huge leap in natural seared beef realism!)
      ctx.globalAlpha = 0.24 + Math.min(0.44, avgDone * 0.48);
      ctx.drawImage(this.sprites.grainTile, -42, -32 + rollShift * 0.4, 86, 66);
      ctx.globalAlpha = 1.0;

      // Subtle diagonal beef muscle-fiber bundles
      ctx.strokeStyle = 'rgba(34, 7, 4, 0.24)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let f = -40; f <= 40; f += 4.4) {
        ctx.moveTo(f, -28);
        ctx.quadraticCurveTo(f + 6, 0, f - 3, 28);
      }
      ctx.stroke();

      // Organic variable-width tapered Fat Cap lobe along upper-left Spinalis edge (NOT a uniform outline!)
      const fatAlpha = lerp(0.86, 0.52, Math.min(1, avgDone * 0.95));
      ctx.fillStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.82);
      ctx.beginPath();
      ctx.moveTo(-34, -4);
      ctx.bezierCurveTo(-34, -22, -12, -28, 12, -22);
      ctx.bezierCurveTo(-6, -21, -24, -15, -29, -2);
      ctx.closePath();
      ctx.fill();

      // Signature Ribeye Intermuscular Fat Seam + Central Fat Kernel ("Eye of Fat" between Spinalis & Eye)
      ctx.fillStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.78);
      ctx.beginPath();
      ctx.ellipse(-7, -7 + rollShift * 0.25, 5.8, 3.2, -0.26, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.76);
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-27, -9);
      ctx.bezierCurveTo(-10, -13, 8, -3, 26, -8);
      ctx.stroke();

      // Delicate Wagyu/Prime web-like Intramuscular Marbling (melts smoothly as steak cooks!)
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.62);
      ctx.beginPath();
      ctx.moveTo(-21,  4); ctx.quadraticCurveTo(-5, -1, 10,  8);
      ctx.moveTo( -5, -9); ctx.quadraticCurveTo( 2, -2, -4,  9);
      ctx.moveTo(  9, -7); ctx.quadraticCurveTo(17,  1, 27,  5);
      ctx.moveTo(-22, -3); ctx.quadraticCurveTo(-13, 3, -15, 14);
      ctx.moveTo(  3, 10); ctx.quadraticCurveTo(12, 15, 22, 12);
      ctx.moveTo(-14, -17); ctx.quadraticCurveTo(-4, -15, 4, -18);
      ctx.stroke();

      // Organic Blistered Maillard Reaction Crust (rich espresso-mahogany mottling + curved fire-kissed sear ridges)
      if (avgDone > 0.20) {
        const crustA = Math.min(0.84, (avgDone - 0.20) * 1.22);
        ctx.fillStyle = `rgba(30, 11, 5, ${(crustA * 0.58).toFixed(3)})`;
        const patches = [
          [-14, -7 + rollShift * 0.25, 13, 6.5, -0.24],
          [ 11,  4 - rollShift * 0.20, 14, 7.2,  0.18],
          [ -9, 12 + rollShift * 0.20, 11, 5.2,  0.12],
          [ 18, -8 - rollShift * 0.18,  9, 4.5, -0.30]
        ];
        for (const [px, py, rx, ry, rot] of patches) {
          ctx.beginPath();
          ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
        }

        // Organic curved char-sear bands (feathered double pass: soft caramelized halo + crisp dark ridge)
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass === 0
            ? `rgba(58, 22, 8, ${(crustA * 0.42).toFixed(3)})`
            : `rgba(18, 6, 3, ${(crustA * 0.78).toFixed(3)})`;
          ctx.lineWidth = pass === 0 ? 5.6 : 2.3;
          for (let m = -22; m <= 20; m += 10.5) {
            ctx.beginPath();
            ctx.moveTo(m - 6, -20);
            ctx.quadraticCurveTo(m + 2.5, 0, m + 7, 20);
            ctx.stroke();
          }
        }
        if (avgDone > 0.54) {
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = `rgba(14, 5, 2, ${Math.min(0.66, (avgDone - 0.54) * 1.35).toFixed(3)})`;
          for (let m = -15; m <= 17; m += 12) {
            ctx.beginPath();
            ctx.moveTo(m + 8, -17);
            ctx.quadraticCurveTo(m, 1, m - 8, 17);
            ctx.stroke();
          }
        }
      }

      // Delicate warm-amber cracked pepper & subtle salt-crystal glints (micro-scale, never polka-dots!)
      const seasoning = [
        [-17, -11, 1], [-8, 3, 0], [4, -12, 1], [14, -2, 0], [20, 7, 1],
        [-2, 11, 1], [-22, 7, 0], [9, 13, 0]
      ];
      for (const [sx, sy, isSalt] of seasoning) {
        ctx.fillStyle = isSalt
          ? `rgba(248, 212, 158, ${(0.34 + rimAmt * 0.24).toFixed(3)})`
          : 'rgba(14, 8, 6, 0.62)';
        ctx.beginPath();
        ctx.arc(sx, sy + rollShift * 0.15, isSalt ? 0.72 : 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      // Glistening rendered beef-tallow specular sheen + fine golden-amber sizzling micro-glints!
      if (r.sizzle > 0.16) {
        const shine = r.sizzle * (0.58 + 0.42 * Math.sin(state.time * 13.0));
        const sheenG = ctx.createRadialGradient(-8, -5, 1, -5, -3, 23);
        sheenG.addColorStop(0, `rgba(255, 226, 168, ${(shine * 0.52).toFixed(3)})`);
        sheenG.addColorStop(0.55, `rgba(255, 184, 92, ${(shine * 0.24).toFixed(3)})`);
        sheenG.addColorStop(1, 'rgba(255, 196, 110, 0)');
        ctx.fillStyle = sheenG;
        ctx.beginPath();
        ctx.ellipse(-6, -4, 20, 9.5, -0.22, 0, Math.PI * 2);
        ctx.fill();

        // Subtle warm golden sizzling tallow micro-bubbles dancing along sear ridges
        ctx.fillStyle = `rgba(255, 218, 138, ${(r.sizzle * 0.66).toFixed(3)})`;
        const bubbles = [
          [12 + Math.sin(state.time * 19) * 1.6,  3 + Math.cos(state.time * 17) * 1.3, 0.92],
          [-13 + Math.cos(state.time * 23) * 1.3, 7 + Math.sin(state.time * 21) * 1.1, 0.82],
          [  3 + Math.sin(state.time * 27) * 1.5, -9 + Math.cos(state.time * 15) * 1.1, 0.78],
          [ -5 + Math.sin(state.time * 21) * 1.2, 12 + Math.cos(state.time * 25) * 1.0, 0.75]
        ];
        for (const [bx, by, br] of bubbles) {
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 2d) Protruding forged steel fork tips poking cleanly out the far side of the steak!
      ctx.strokeStyle = '#929098';
      ctx.lineWidth = 2.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(33, -6); ctx.lineTo(42, -6);
      ctx.moveTo(34,  6); ctx.lineTo(42,  6);
      ctx.stroke();

      // Warm under-rim firelight reflection wrapping along the juicy bottom edge
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.64);
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(-28, 17);
      ctx.bezierCurveTo(-10, 26, 16, 27, 31, 15);
      ctx.stroke();
    }

    // 3. Ultra-Realistic Multi-Layered Wind-Bent Volumetric Flame when Marshmallow Catches Fire!
    if (r.onFire) {
      ctx.rotate(-stickAngle); // Flame always rises upward into gravity!
      const t = state.time;
      // Flame physically whips & trails behind horizontal stick shake + hearth draft!
      const windX = Math.max(-28, Math.min(28, -(r.vx || 0) * 32.0 + state.windGust * 14.0));
      const shakeStretch = Math.min(0.45, Math.abs(r.vx || 0) * 0.42);

      // Layer A: Subtle dark soot veil behind flame tip so flame reads unmistakably even over bright hearth!
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.sprites.smokeSoot, -26 + windX * 0.7, -84, 52, 46);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.62 + 0.16 * Math.sin(t * 21.0);
      ctx.drawImage(this.sprites.flameHalo, -42 + windX * 0.25, -58, 84, 78);

      // Helper for organic turbulent sinuous flame tongue
      const drawTongue = (ox, baseW, height, swayFreq, phase, colTop, colMid, colBot) => {
        const sway1 = Math.sin(t * swayFreq + phase) * 6.0 + windX * 0.70;
        const sway2 = Math.cos(t * (swayFreq * 1.37) + phase * 1.7) * 7.8 + windX * 1.25;
        const tipH = height * (0.90 + 0.18 * Math.sin(t * (swayFreq * 0.9) + phase) + shakeStretch * 0.35);
        const fG = ctx.createLinearGradient(ox, 5, ox + sway2 * 0.5, -tipH);
        fG.addColorStop(0, colBot);
        fG.addColorStop(0.45, colMid);
        fG.addColorStop(1, colTop);
        ctx.fillStyle = fG;
        ctx.beginPath();
        ctx.moveTo(ox - baseW, 5);
        ctx.bezierCurveTo(
          ox - baseW * 1.20 + sway1 * 0.32, -tipH * 0.32,
          ox - baseW * 0.44 + sway1, -tipH * 0.72,
          ox + sway2, -tipH
        );
        ctx.bezierCurveTo(
          ox + baseW * 0.52 + sway1, -tipH * 0.66,
          ox + baseW * 1.20 + sway1 * 0.32, -tipH * 0.28,
          ox + baseW, 5
        );
        ctx.closePath();
        ctx.fill();
      };

      // Layer B: 3 taller, livelier licking outer crimson-orange flame plumes wrapping the marshmallow
      ctx.globalAlpha = 0.90;
      drawTongue(-9, 12.0, 56, 16.5, 0.4, 'rgba(255, 55,  8, 0)', 'rgba(255, 102, 16, 0.88)', 'rgba(255, 165, 42, 0.74)');
      drawTongue( 9, 11.0, 50, 19.2, 2.3, 'rgba(255, 52,  6, 0)', 'rgba(255,  94, 12, 0.86)', 'rgba(255, 155, 36, 0.72)');
      drawTongue( 0, 14.5, 68, 14.2, 4.1, 'rgba(255, 70, 10, 0)', 'rgba(255, 124, 24, 0.94)', 'rgba(255, 195, 68, 0.84)');

      // Layer C: 2 agile incandescent golden-yellow inner tongues
      ctx.globalAlpha = 0.95;
      drawTongue(-3.0, 8.2, 44, 22.0, 1.2, 'rgba(255, 185, 45, 0)', 'rgba(255, 220, 105, 0.92)', 'rgba(255, 250, 200, 0.95)');
      drawTongue( 3.5, 7.2, 38, 25.0, 3.7, 'rgba(255, 175, 40, 0)', 'rgba(255, 214, 95, 0.88)', 'rgba(255, 248, 190, 0.90)');

      // Layer D: Translucent sapphire-blue burning sugar-vapor root hugging the caramelized crust!
      ctx.globalAlpha = 0.78;
      const blueG = ctx.createRadialGradient(0, 3, 1, 0, 3, 17);
      blueG.addColorStop(0, 'rgba(120, 195, 255, 0.88)');
      blueG.addColorStop(0.55, 'rgba(42, 118, 255, 0.48)');
      blueG.addColorStop(1, 'rgba(20, 60, 220, 0)');
      ctx.fillStyle = blueG;
      ctx.beginPath();
      ctx.ellipse(0, 3, 17, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }
}
