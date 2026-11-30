/**
 * Unified Pointer, Drag-and-Throw, Fire-Poking, Bellows, and Roasting Controller
 */

import { clamp } from './state.js';

export class InteractionController {
  constructor(canvas, state, particles, audio, callbacks) {
    this.canvas = canvas;
    this.state = state;
    this.particles = particles;
    this.audio = audio;
    this.callbacks = callbacks || {};

    this.isPoking = false;
    this.lastPokeX = 0;
    this.lastPokeY = 0;
    this.pokeCooldown = 0;

    this.isRotatingStick = false;
    this.lastRotX = 0;

    this.dragPreview = {
      active: false,
      itemId: 'oak',
      x: 0.16,
      y: 0.86,
      vx: 0,
      vy: 0,
      lastTime: 0
    };

    this._bindEvents();
  }

  _notifyActivity() {
    if (this.callbacks.onActivity) this.callbacks.onActivity();
  }

  _isInsideFireZone(nx, ny) {
    const fp = this.state.getFireScreenPos();
    const rx = this.state.themeMix > 0.5 ? 0.14 : 0.20;
    const ry = this.state.themeMix > 0.5 ? 0.16 : 0.24;
    const dx = (nx - fp.x) / rx;
    const dy = (ny - (fp.y - 0.05)) / ry;
    return (dx * dx + dy * dy) <= 1.0;
  }

  _isOnWoodpile(nx, ny) {
    // Matches baked woodpile centers: Fireplace (0.165, 1-0.138=0.862), Aurora (0.22, 1-0.112=0.888)
    const isAurora = this.state.themeMix > 0.5;
    const wx = isAurora ? 0.22 : 0.165;
    const wy = isAurora ? 0.888 : 0.862;
    const rx = isAurora ? 0.09 : 0.12;
    const ry = isAurora ? 0.09 : 0.12;
    const dx = (nx - wx) / rx;
    const dy = (ny - wy) / ry;
    return (dx * dx + dy * dy) <= 1.0;
  }

  cancelActiveGestures() {
    this.isPoking = false;
    this.isRotatingStick = false;
    this.dragPreview.active = false;
    this.state.bellowsActive = false;
  }

  // Triggered by clicking an item button in the Fireside Basket or scene woodpile
  tossItem(itemId, startX = 0.16, startY = 0.86, flickVx = 0, flickVy = 0) {
    this.audio.ensureInit();
    this._notifyActivity();
    const fp = this.state.getFireScreenPos();
    this.particles.spawnThrownItem(itemId, startX, startY, fp.x, fp.y - 0.008, flickVx, flickVy);
    this.audio.playThrowSound(itemId);
  }

  // Triggered by pointerdown on a basket item for Drag & Throw
  beginItemDrag(itemId, clientX, clientY) {
    this.audio.ensureInit();
    this._notifyActivity();
    this.dragPreview.active = true;
    this.dragPreview.itemId = itemId;
    this.dragPreview.x = clientX / Math.max(window.innerWidth, 1);
    this.dragPreview.y = clientY / Math.max(window.innerHeight, 1);
    this.dragPreview.vx = 0;
    this.dragPreview.vy = 0;
    this.dragPreview.lastTime = performance.now();
  }

  _bindEvents() {
    window.addEventListener('pointermove', (e) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = clamp(e.clientX / w, 0, 1);
      const ny = clamp(e.clientY / h, 0, 1);

      this.state.parallaxTargetX = (nx - 0.5) * 2.0;
      this.state.parallaxTargetY = (0.5 - ny) * 2.0;
      this._notifyActivity();

      // Dragging item from basket (track smooth flick velocity for realistic throwing physics!)
      if (this.dragPreview.active) {
        const now = performance.now();
        const dtMs = Math.max(8, now - this.dragPreview.lastTime);
        const instVx = (nx - this.dragPreview.x) / (dtMs * 0.001);
        const instVy = (ny - this.dragPreview.y) / (dtMs * 0.001);
        this.dragPreview.vx = this.dragPreview.vx * 0.55 + clamp(instVx, -3.5, 3.5) * 0.45;
        this.dragPreview.vy = this.dragPreview.vy * 0.55 + clamp(instVy, -3.5, 3.5) * 0.45;
        this.dragPreview.x = nx;
        this.dragPreview.y = ny;
        this.dragPreview.lastTime = now;
        return;
      }

      // Roasting stick follows pointer
      if (this.state.roast.tool !== 'none') {
        if (this.isRotatingStick) {
          const dx = e.clientX - this.lastRotX;
          this.lastRotX = e.clientX;
          this.state.roast.angle += dx * 0.025;
        } else {
          this.state.roast.x = nx;
          this.state.roast.y = ny;
        }
        return;
      }

      // Continuous drag-to-poke inside fire
      if (this.isPoking) {
        const vx = e.clientX - this.lastPokeX;
        const vy = e.clientY - this.lastPokeY;
        this.lastPokeX = e.clientX;
        this.lastPokeY = e.clientY;
        const speed = Math.hypot(vx, vy);
        if (speed > 2.5) {
          this.state.applyPoke(vx, vy);
          if (Math.random() < 0.65) {
            this.particles.spawnSparkBurst(nx, ny, Math.min(10, Math.ceil(speed * 0.25)), 1.0, clamp(vx * 0.03, -1, 1), this.state.chemMix);
          }
          const now = performance.now();
          if (now - this.pokeCooldown > 180) {
            this.pokeCooldown = now;
            this.audio.playPokeSound(nx * 2 - 1);
          }
        }
      } else {
        // Subtle tactile cursor affordance over interactive scene objects (woodpile / fire)
        const interactive = this._isOnWoodpile(nx, ny) || this._isInsideFireZone(nx, ny);
        this.canvas.style.cursor = interactive ? 'pointer' : 'default';
      }
    }, { passive: true });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.ensureInit();
      this._notifyActivity();
      const nx = e.clientX / Math.max(window.innerWidth, 1);
      const ny = e.clientY / Math.max(window.innerHeight, 1);

      // Right click while roasting -> drag to rotate skewer
      if (e.button === 2 && this.state.roast.tool !== 'none') {
        this.isRotatingStick = true;
        this.lastRotX = e.clientX;
        return;
      }

      if (e.button !== 0) return;

      // If roasting: left click away from fire enjoys the food!
      if (this.state.roast.tool !== 'none') {
        if (!this._isInsideFireZone(nx, ny)) {
          const res = this.state.enjoyRoast();
          if (res) {
            this.audio.playEnjoySound(res.stage === 'perfect');
            if (this.callbacks.onRoastEnd) this.callbacks.onRoastEnd(res);
          }
        }
        return;
      }

      // Direct click on scene woodpile -> lift & toss an oak log naturally into the fire!
      if (this._isOnWoodpile(nx, ny)) {
        this.tossItem('oak', nx, ny, 0.22, -0.35);
        return;
      }

      // Click/drag inside fire -> poke & scatter sparks
      if (this._isInsideFireZone(nx, ny)) {
        this.isPoking = true;
        this.lastPokeX = e.clientX;
        this.lastPokeY = e.clientY;
        const fp = this.state.getFireScreenPos();
        const dir = clamp((nx - fp.x) * 8, -1, 1);
        this.state.applyPoke(dir * 24, -10);
        this.particles.spawnSparkBurst(nx, ny, 16, 1.15, dir, this.state.chemMix);
        this.audio.playPokeSound(nx * 2 - 1);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (this.dragPreview.active) {
        this.dragPreview.active = false;
        const nx = e.clientX / Math.max(window.innerWidth, 1);
        const ny = e.clientY / Math.max(window.innerHeight, 1);
        // Only toss if released above the bottom toolbar (dropping back onto basket cancels!)
        if (ny < 0.88) {
          this.tossItem(this.dragPreview.itemId, nx, ny, this.dragPreview.vx, this.dragPreview.vy);
        }
      }
      this.isPoking = false;
      this.isRotatingStick = false;
    });

    window.addEventListener('pointercancel', () => this.cancelActiveGestures());
    window.addEventListener('blur', () => this.cancelActiveGestures());

    // Scroll wheel smoothly rotates the roasting skewer!
    window.addEventListener('wheel', (e) => {
      if (this.state.roast.tool !== 'none') {
        this._notifyActivity();
        this.state.roast.angle += Math.sign(e.deltaY) * 0.34;
      }
    }, { passive: true });

    // Prevent context menu when right-dragging to rotate skewer
    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.state.roast.tool !== 'none') e.preventDefault();
    });

    // Spacebar = Bellows (hold to blow oxygen into ember bed; preventDefault on keyup prevents focused button click!)
    window.addEventListener('keydown', (e) => {
      this._notifyActivity();
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.audio.ensureInit();
        this.state.bellowsActive = true;
        this.audio.playBellowsBurst();
      } else if (e.code === 'Escape' && this.state.roast.tool !== 'none') {
        this.state.roast.tool = 'none';
        if (this.callbacks.onRoastCancel) this.callbacks.onRoastCancel();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        this.state.bellowsActive = false;
      }
    });
  }
}
