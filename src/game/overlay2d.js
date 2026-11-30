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

    // Pre-baked soft radial glow sprites (eliminates 80-120 createRadialGradient allocations per frame!)
    this.sprites = {
      steamCool: makeRadialSprite(216, 222, 232, 0.92, 0.38, 64),
      steamWarm: makeRadialSprite(248, 212, 168, 0.92, 0.38, 64),
      steamGold: makeRadialSprite(255, 206, 118, 0.95, 0.42, 64),
      moteWarm:  makeRadialSprite(255, 214, 152, 0.95, 0.35, 32),
      snowCool:  makeRadialSprite(198, 228, 250, 0.95, 0.45, 32),
      snowWarm:  makeRadialSprite(255, 178, 108, 0.95, 0.45, 32)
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

  _drawRoastingStick(ctx, state, w, h, fx, fy, light, uiScale = 1.0) {
    const r = state.roast;
    const kickY = -Math.sin(Math.min(1, r.flipKick) * Math.PI) * 9.0 * uiScale;
    const tx = r.x * w;
    const ty = r.y * h + kickY;
    // Anchor handle naturally off bottom-right
    const handleX = w * 0.94;
    const handleY = h * 0.98;
    const dx = tx - handleX;
    const dy = ty - handleY;
    const swayTilt = Math.max(-0.14, Math.min(0.14, (r.vx || 0) * 0.055));
    const stickAngle = Math.atan2(dy, dx) + swayTilt;

    // Proximity to fire drives warm rim-light intensity
    const dFire = Math.hypot((tx - fx) / (w * 0.30), (ty - fy) / (h * 0.35));
    const rimAmt = Math.min(1, Math.exp(-dFire * dFire * 0.9) * light.flicker);

    ctx.save();
    // 1. Forged blackened-iron roasting fork shaft (steak) or peeled wooden skewer (marshmallow)
    if (r.tool === 'steak') {
      const ironGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      ironGrad.addColorStop(0, '#2a180d');
      ironGrad.addColorStop(0.28, '#4a2b16'); // Turned walnut handle
      ironGrad.addColorStop(0.30, '#222226'); // Forged steel shaft
      ironGrad.addColorStop(0.82, '#3d3c40');
      ironGrad.addColorStop(1, rgbStr(lerp(90, light.r, rimAmt * 0.65), lerp(88, light.g, rimAmt * 0.65), lerp(94, light.b, rimAmt * 0.65)));
      ctx.strokeStyle = ironGrad;
      ctx.lineWidth = 5.4 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      // Subtle warm specular glint running along the iron rod edge
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.32);
      ctx.lineWidth = 1.2 * uiScale;
      ctx.beginPath();
      ctx.moveTo(lerp(handleX, tx, 0.35), lerp(handleY, ty, 0.35) - 1.4);
      ctx.lineTo(tx, ty - 1.4);
      ctx.stroke();
    } else {
      const shaftGrad = ctx.createLinearGradient(handleX, handleY, tx, ty);
      shaftGrad.addColorStop(0, '#2a1a10');
      shaftGrad.addColorStop(0.7, '#644226');
      shaftGrad.addColorStop(1, rgbStr(lerp(130, light.r, rimAmt * 0.65), lerp(90, light.g, rimAmt * 0.65), lerp(52, light.b, rimAmt * 0.65)));
      ctx.strokeStyle = shaftGrad;
      ctx.lineWidth = 4.4 * uiScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(handleX, handleY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }

    // 2. Render food at skewer tip with visible 3D rolling rotation & angular quadrant browning!
    ctx.translate(tx, ty);
    ctx.rotate(stickAngle);
    const foodScale = uiScale * 1.12;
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
    // Continuous roll offset so blisters/marbling physically roll across the surface as you flip!
    const rollShift = Math.sin(r.angle * 2.0) * 3.8;

    if (r.tool === 'marshmallow') {
      // Plump 3D cylindrical marshmallow that puffs & gently sags as it caramelizes!
      const puff = 1.0 + Math.min(0.18, avgDone * 0.19);
      const meltSag = Math.min(2.6, Math.max(0, avgDone - 0.35) * 3.8);
      const mw = 28 * puff;
      const mh = 19 * puff;

      // Fast soft contact shadow (zero shadowBlur!)
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.beginPath();
      ctx.ellipse(0, 4 + meltSag * 0.5, mw * 0.48, mh * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();

      const cTop = marshmallowColor(topDone);
      const cBot = marshmallowColor(botDone);
      const mGrad = ctx.createLinearGradient(0, -mh * 0.55, 0, mh * 0.55);
      mGrad.addColorStop(0, rgbStr(cTop[0], cTop[1], cTop[2]));
      mGrad.addColorStop(0.45, rgbStr(lerp(cTop[0], cBot[0], 0.45), lerp(cTop[1], cBot[1], 0.45), lerp(cTop[2], cBot[2], 0.45)));
      mGrad.addColorStop(0.85, rgbStr(cBot[0], cBot[1], cBot[2]));
      mGrad.addColorStop(1, rgbStr(
        lerp(cBot[0], light.r, rimAmt * 0.48),
        lerp(cBot[1], light.g, rimAmt * 0.48),
        lerp(cBot[2], light.b, rimAmt * 0.48)
      ));

      ctx.fillStyle = mGrad;
      ctx.beginPath();
      ctx.moveTo(-mw * 0.44, -mh * 0.48);
      ctx.quadraticCurveTo(0, -mh * 0.54, mw * 0.44, -mh * 0.46);
      ctx.quadraticCurveTo(mw * 0.54, meltSag * 0.4, mw * 0.44, mh * 0.48 + meltSag);
      ctx.quadraticCurveTo(0, mh * 0.56 + meltSag * 1.2, -mw * 0.44, mh * 0.46 + meltSag * 0.7);
      ctx.quadraticCurveTo(-mw * 0.54, 0, -mw * 0.44, -mh * 0.48);
      ctx.closePath();
      ctx.fill();

      // Soft powdery end-cap perspective ellipse (with subtle rotation indicator notch)
      ctx.fillStyle = rgbStr(lerp(cTop[0], 230, 0.25), lerp(cTop[1], 218, 0.25), lerp(cTop[2], 200, 0.25), 0.78);
      ctx.beginPath();
      ctx.ellipse(mw * 0.42, meltSag * 0.2, 3.8, mh * 0.43, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Organic toasted caramel blisters shifting across cylinder as skewer rotates!
      if (avgDone > 0.28) {
        const toastAmt = Math.min(1, (avgDone - 0.28) / 0.48);
        ctx.fillStyle = avgDone > 0.95 ? `rgba(18, 10, 6, ${(0.68 * toastAmt).toFixed(3)})` : `rgba(148, 72, 18, ${(0.44 * toastAmt).toFixed(3)})`;
        const blisters = [
          [-mw * 0.18, mh * 0.12 + rollShift * 0.5, 4.8, 2.5, 0.18],
          [ mw * 0.13, -mh * 0.10 - rollShift * 0.45, 4.0, 2.0, -0.25],
          [-mw * 0.02, mh * 0.24 + rollShift * 0.4, 5.6, 2.2, 0.08],
          [ mw * 0.22, mh * 0.15 - rollShift * 0.35, 3.0, 1.6, -0.15]
        ];
        for (const [bx, by, rx, ry, rot] of blisters) {
          if (Math.abs(by) > mh * 0.44) continue;
          ctx.beginPath();
          ctx.ellipse(bx, by, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Warm translucent firelight rim along bottom curve (intensifies before ignition!)
      const ignPulse = r.nearIgnition > 0.25 && !r.onFire
        ? (r.nearIgnition * (0.65 + 0.35 * Math.sin(state.time * 22.0)))
        : 0;
      ctx.strokeStyle = rgbStr(
        lerp(light.r, 255, ignPulse),
        lerp(light.g, 110, ignPulse),
        lerp(light.b, 20, ignPulse),
        Math.min(1, rimAmt * 0.72 + ignPulse * 0.55)
      );
      ctx.lineWidth = 2.0 + ignPulse * 1.4;
      ctx.beginPath();
      ctx.moveTo(-mw * 0.36, mh * 0.46 + meltSag * 0.8);
      ctx.quadraticCurveTo(0, mh * 0.54 + meltSag * 1.1, mw * 0.34, mh * 0.46 + meltSag * 0.8);
      ctx.stroke();

      // Perfect golden caramel subtle specular sheen
      const summary = state.getRoastSummary();
      if (summary.stage === 'perfect' && !r.onFire) {
        const glint = 0.55 + 0.45 * Math.sin(state.time * 5.5);
        ctx.fillStyle = `rgba(255, 240, 182, ${(glint * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(-5, -4, 4.4, 1.6, -0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (r.tool === 'steak') {
      // Subtle 3D foreshortening pulse during a 90/180-deg flip so you physically SEE the steak turn!
      const flipSquash = 0.76 + 0.24 * Math.abs(Math.cos(r.angle));
      ctx.scale(1.0, flipSquash);

      const traceRibeye = (oy) => {
        ctx.beginPath();
        ctx.moveTo(-31, -2 + oy);
        ctx.bezierCurveTo(-33, -18 + oy, -12, -25 + oy, 6, -21 + oy);
        ctx.bezierCurveTo(22, -18 + oy, 33, -8 + oy, 32, 3 + oy);
        ctx.bezierCurveTo(31, 15 + oy, 17, 22 + oy, 2, 20 + oy);
        ctx.bezierCurveTo(-14, 18 + oy, -29, 15 + oy, -31, -2 + oy);
        ctx.closePath();
      };

      // 2a) Forged steel double-prong campfire fork collar & entry prongs (behind meat)
      ctx.strokeStyle = '#5c5a60';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-42, 0); ctx.quadraticCurveTo(-34, -7, -26, -7);
      ctx.moveTo(-42, 0); ctx.quadraticCurveTo(-34,  7, -26,  7);
      ctx.stroke();

      // 2b) Fast dark offset silhouette + thick 3D seared side wall (zero shadowBlur!)
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      traceRibeye(8.5);
      ctx.fill();

      const sideGrad = ctx.createLinearGradient(0, -18, 0, 26);
      sideGrad.addColorStop(0, avgDone < 0.45 ? '#5c1f1a' : '#2c140d');
      sideGrad.addColorStop(0.75, avgDone < 0.45 ? '#3e1410' : '#1b0b07');
      sideGrad.addColorStop(1, rgbStr(lerp(36, light.r, rimAmt * 0.45), lerp(16, light.g, rimAmt * 0.45), lerp(10, light.b, rimAmt * 0.45)));
      ctx.fillStyle = sideGrad;
      traceRibeye(5.5);
      ctx.fill();

      // 2c) Outer trimmed fat-cap rim along bottom-left / upper edge (caramelizes golden-brown!)
      ctx.save();
      traceRibeye(0);
      const cTop = steakColor(topDone);
      const cBot = steakColor(botDone);
      const sGrad = ctx.createRadialGradient(-4, -5, 4, 0, 2, 35);
      sGrad.addColorStop(0, rgbStr(cTop[0] * 1.08, cTop[1] * 1.06, cTop[2] * 1.04));
      sGrad.addColorStop(0.58, rgbStr(lerp(cTop[0], cBot[0], 0.55), lerp(cTop[1], cBot[1], 0.55), lerp(cTop[2], cBot[2], 0.55)));
      sGrad.addColorStop(0.88, rgbStr(cBot[0] * 0.82, cBot[1] * 0.78, cBot[2] * 0.76));
      sGrad.addColorStop(1, rgbStr(
        lerp(cBot[0] * 0.65, light.r, rimAmt * 0.45),
        lerp(cBot[1] * 0.60, light.g, rimAmt * 0.45),
        lerp(cBot[2] * 0.55, light.b, rimAmt * 0.45)
      ));
      ctx.fillStyle = sGrad;
      ctx.fill();

      // Clip all surface marbling, fiber grain, Maillard crust & sizzle details strictly INSIDE the steak cut!
      ctx.clip();

      // Subtle diagonal beef muscle-fiber texture lines
      ctx.strokeStyle = 'rgba(38, 8, 5, 0.22)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (let f = -34; f <= 34; f += 4.2) {
        ctx.moveTo(f, -24);
        ctx.quadraticCurveTo(f + 5, 0, f - 2, 24);
      }
      ctx.stroke();

      // Outer golden-ivory Fat Cap band hugging upper-left Spinalis edge
      const fatR = lerp(246, 204, Math.min(1, avgDone * 1.15));
      const fatG = lerp(230, 140, Math.min(1, avgDone * 1.15));
      const fatB = lerp(206, 62,  Math.min(1, avgDone * 1.15));
      const fatAlpha = lerp(0.82, 0.55, Math.min(1, avgDone));
      ctx.strokeStyle = rgbStr(fatR, fatG, fatB, fatAlpha);
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(-30, -3);
      ctx.bezierCurveTo(-29, -18, -10, -23, 8, -19);
      ctx.stroke();

      // Authentic Ribeye Intramuscular Marbling (Spinalis-to-Eye fat seam + delicate branching marbling)
      ctx.strokeStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.88);
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-22, -8); ctx.bezierCurveTo(-6, -11, 8, -3, 21, -7);
      ctx.stroke();

      ctx.lineWidth = 1.3;
      ctx.strokeStyle = rgbStr(fatR, fatG, fatB, fatAlpha * 0.65);
      ctx.beginPath();
      ctx.moveTo(-16, 4);  ctx.quadraticCurveTo(-4, 0, 8, 7);
      ctx.moveTo(-4, -8);  ctx.quadraticCurveTo(1, -2, -3, 6);
      ctx.moveTo(7, -6);   ctx.quadraticCurveTo(14, 1, 22, 4);
      ctx.moveTo(-18, -3); ctx.quadraticCurveTo(-11, 2, -13, 11);
      ctx.moveTo(2, 8);    ctx.quadraticCurveTo(9, 12, 17, 10);
      ctx.stroke();

      // Organic Maillard Reaction crust mottling + curved contour-following char sear marks
      if (avgDone > 0.24) {
        const crustA = Math.min(0.72, (avgDone - 0.24) * 1.15);
        // Dark savory Maillard crust patches along raised meat ridges
        ctx.fillStyle = `rgba(34, 14, 7, ${(crustA * 0.52).toFixed(3)})`;
        const patches = [
          [-10, -6, 11, 5.5, -0.22],
          [  9,  4, 12, 6.0,  0.18],
          [ -8, 10,  9, 4.5,  0.12]
        ];
        for (const [px, py, rx, ry, rot] of patches) {
          ctx.beginPath();
          ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
        }

        // Subtle organic fire-kissed sear striations (curved, NOT rigid straight hashes)
        ctx.strokeStyle = `rgba(20, 8, 4, ${(crustA * 0.78).toFixed(3)})`;
        ctx.lineWidth = 2.6;
        for (let m = -18; m <= 16; m += 9.5) {
          ctx.beginPath();
          ctx.moveTo(m - 5, -16);
          ctx.quadraticCurveTo(m + 2, 0, m + 6, 16);
          ctx.stroke();
        }
        if (avgDone > 0.56) {
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = `rgba(16, 6, 3, ${Math.min(0.62, (avgDone - 0.56) * 1.3).toFixed(3)})`;
          for (let m = -12; m <= 14; m += 11) {
            ctx.beginPath();
            ctx.moveTo(m + 7, -14);
            ctx.quadraticCurveTo(m, 1, m - 7, 14);
            ctx.stroke();
          }
        }
      }

      // Glistening rendered beef tallow specular sheen + active sizzling micro-bubbles when hot!
      if (r.sizzle > 0.18) {
        const shine = r.sizzle * (0.58 + 0.42 * Math.sin(state.time * 13.0));
        const sheenG = ctx.createRadialGradient(-6, -4, 1, -4, -3, 18);
        sheenG.addColorStop(0, `rgba(255, 236, 190, ${(shine * 0.52).toFixed(3)})`);
        sheenG.addColorStop(1, 'rgba(255, 220, 150, 0)');
        ctx.fillStyle = sheenG;
        ctx.beginPath();
        ctx.ellipse(-5, -4, 15, 7, -0.2, 0, Math.PI * 2);
        ctx.fill();

        // Tiny lively sizzling oil bubbles dancing across the seared crust
        ctx.fillStyle = `rgba(255, 244, 206, ${(r.sizzle * 0.78).toFixed(3)})`;
        const bubbles = [
          [10 + Math.sin(state.time * 19) * 1.8, 3 + Math.cos(state.time * 17) * 1.5, 1.35],
          [-11 + Math.cos(state.time * 23) * 1.4, 6 + Math.sin(state.time * 21) * 1.2, 1.15],
          [2 + Math.sin(state.time * 27) * 1.5, -8 + Math.cos(state.time * 15) * 1.2, 1.05]
        ];
        for (const [bx, by, br] of bubbles) {
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 2d) Protruding forged steel fork tips poking cleanly out the far side of the steak!
      ctx.strokeStyle = '#8e8c92';
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(28, -5); ctx.lineTo(35, -5);
      ctx.moveTo(29,  5); ctx.lineTo(35,  5);
      ctx.stroke();

      // Warm under-rim firelight reflection wrapping along the bottom cut edge
      ctx.strokeStyle = rgbStr(light.r, light.g, light.b, rimAmt * 0.52);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-24, 15);
      ctx.bezierCurveTo(-8, 22, 14, 23, 27, 13);
      ctx.stroke();
    }

    // 3. Live micro-flame on marshmallow if caught on fire!
    if (r.onFire) {
      ctx.rotate(-stickAngle); // Flame always rises upward!
      const flick = Math.sin(state.time * 24) * 3;
      const fGrad = ctx.createRadialGradient(0, -12, 2, 0, -16, 22);
      fGrad.addColorStop(0, 'rgba(255, 250, 200, 0.95)');
      fGrad.addColorStop(0.45, 'rgba(255, 132, 24, 0.85)');
      fGrad.addColorStop(1, 'rgba(255, 45, 0, 0)');
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.quadraticCurveTo(-8 + flick, -26, 0 + flick * 0.8, -34);
      ctx.quadraticCurveTo(10 + flick, -22, 12, 0);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }
}
