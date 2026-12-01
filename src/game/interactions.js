/**
 * Unified Pointer, Touch-First Drag-and-Throw, Direct Woodpile Grab,
 * Fire-Poking, Bellows, and Physical Roasting Controller
 * - Strict pointerId isolation (safe for large multi-touch meeting-room screens)
 * - Velocity ring-buffer for natural ballistic flick throws
 * - Touch finger-offset so food/logs stay visible above your hand
 * - Tap / 2nd-finger-tap / wheel / right-drag smooth 90-deg & continuous skewer rotation
 */

import { clamp } from './state.js';

const VEL_WINDOW_MS = 85;

export class InteractionController {
  constructor(canvas, state, particles, audio, callbacks) {
    this.canvas = canvas;
    this.state = state;
    this.particles = particles;
    this.audio = audio;
    this.callbacks = callbacks || {};

    this.activePointerId = null;
    this.activePointerType = 'mouse';
    this.activeGesture = 'none'; // 'none' | 'drag-item' | 'woodpile-grab' | 'poke' | 'roast-move' | 'roast-rotate'

    this.downX = 0;
    this.downY = 0;
    this.downTime = 0;
    this.dragMoved = false;

    this.lastPokeX = 0;
    this.lastPokeY = 0;
    this.pokeCooldown = 0;
    this.lastRotX = 0;

    // Velocity sample ring buffer (eliminates single-frame Windows touch zero-delta spikes)
    this._velSamples = [];

    this.dragPreview = {
      active: false,
      itemId: 'oak',
      x: 0.16,
      y: 0.86,
      vx: 0,
      vy: 0,
      isTouch: false
    };

    this._bindEvents();
  }

  _notifyActivity(pointerType) {
    if (this.callbacks.onActivity) this.callbacks.onActivity(pointerType);
  }

  _isInsideFireZone(nx, ny, isTouch = false) {
    const fp = this.state.getFireScreenPos();
    const pOff = this.state.getParallaxOffset('fg');
    const pad = isTouch ? 1.24 : 1.0;
    const isOutdoor = this.state.getOutdoorWeight() > 0.5;
    const rx = (isOutdoor ? 0.15 : 0.19) * pad;
    const ry = (isOutdoor ? 0.17 : 0.22) * pad;
    const dx = (nx - (fp.x + pOff.dx)) / rx;
    const dy = (ny - (fp.y + pOff.dy - 0.05)) / ry;
    return (dx * dx + dy * dy) <= 1.0;
  }

  _isOnWoodpile(nx, ny, isTouch = false) {
    // Matches baked 11-log woodpile centers across all 3 themes (Fireplace / Aurora / Beach driftwood)
    const isOutdoor = this.state.getOutdoorWeight() > 0.5;
    const wp = this.state.getWoodpileScreenPos();
    const pOff = this.state.getParallaxOffset('mid');
    const pad = isTouch ? 1.32 : 1.08;
    const rx = (isOutdoor ? 0.105 : 0.135) * pad;
    const ry = (isOutdoor ? 0.100 : 0.130) * pad;
    const dx = (nx - (wp.x + pOff.dx)) / rx;
    const dy = (ny - (wp.y + pOff.dy)) / ry;
    return (dx * dx + dy * dy) <= 1.0;
  }

  _pushVelSample(nx, ny, now) {
    this._velSamples.push({ x: nx, y: ny, t: now });
    while (this._velSamples.length > 6 || (this._velSamples.length > 2 && now - this._velSamples[0].t > VEL_WINDOW_MS)) {
      this._velSamples.shift();
    }
    if (this._velSamples.length >= 2) {
      const oldest = this._velSamples[0];
      const newest = this._velSamples[this._velSamples.length - 1];
      const dt = Math.max(0.016, (newest.t - oldest.t) * 0.001);
      this.dragPreview.vx = clamp((newest.x - oldest.x) / dt, -3.2, 3.2);
      this.dragPreview.vy = clamp((newest.y - oldest.y) / dt, -3.2, 3.2);
    }
  }

  _resetVelSamples(nx, ny, now) {
    this._velSamples.length = 0;
    this._velSamples.push({ x: nx, y: ny, t: now });
    this.dragPreview.vx = 0;
    this.dragPreview.vy = 0;
  }

  cancelActiveGestures() {
    this.activePointerId = null;
    this.activeGesture = 'none';
    this.dragPreview.active = false;
    this.state.bellowsActive = false;
    this.state.roast.holdRotating = false;
    this._velSamples.length = 0;
  }

  extinguishRoast() {
    if (!this.state.extinguishRoast()) return false;
    this.audio.playExtinguishBlow();
    this.particles.spawnExtinguishSmoke(this.state.roast.x, this.state.roast.y);
    this._notifyActivity();
    return true;
  }

  flipRoast(deltaRad) {
    if (this.state.roast.tool === 'none' || this.state.roast.eating) return;
    this.audio.ensureInit();
    this._notifyActivity();
    this.state.rotateRoast(deltaRad);
    if (this.state.roast.sizzle > 0.12) {
      this.particles.spawnRoastFlipWisp(this.state.roast.x, this.state.roast.y, this.state.roast.tool);
    }
  }

  finishRoast() {
    const res = this.state.enjoyRoast();
    if (!res) return null;
    this.state.roast.holdRotating = false;
    this.audio.playEnjoySound(res.stage === 'perfect', res.tool);
    if (this.callbacks.onRoastEnd) this.callbacks.onRoastEnd(res);
    return res;
  }

  _triggerWoodpileTake(dustX, dustY) {
    this.state.takeWoodpileLog();
    this.audio.playWoodPickup();
    const isSnow = this.state.getThemeWeight(1) > 0.5;
    const wp = this.state.getWoodpileScreenPos();
    const wx = dustX ?? wp.x;
    const wy = dustY ?? wp.y;
    this.particles.spawnWoodpileDust(wx, wy, isSnow);
  }

  // Triggered by tapping an item button in the dock or woodpile
  tossItem(itemId, startX = 0.16, startY = 0.86, flickVx = 0, flickVy = 0, fromWoodpile = false) {
    this.audio.ensureInit();
    this._notifyActivity();
    if (itemId === 'oak' && !fromWoodpile) {
      this._triggerWoodpileTake();
    }
    const fp = this.state.getFireScreenPos();
    // Aim neatly into the heart of the burning ember bed so items settle INSIDE the flames!
    this.particles.spawnThrownItem(itemId, startX, startY, fp.x, fp.y - 0.022, flickVx, flickVy);
    this.audio.playThrowSound(itemId);
  }

  // Triggered by pointerdown/drag on a dock fuel button or scene woodpile
  beginItemDrag(itemId, clientX, clientY, pointerId = null, pointerType = 'mouse', fromWoodpile = false) {
    this.audio.ensureInit();
    this._notifyActivity(pointerType);
    const w = Math.max(window.innerWidth, 1);
    const h = Math.max(window.innerHeight, 1);
    const isTouch = pointerType === 'touch';
    const nx = clamp(clientX / w, 0, 1);
    const ny = clamp(clientY / h + (isTouch ? -0.055 : 0), 0.04, 0.96);

    if (itemId === 'oak') {
      this._triggerWoodpileTake(fromWoodpile ? nx : undefined, fromWoodpile ? ny : undefined);
    }

    this.activePointerId = pointerId;
    this.activePointerType = pointerType;
    this.activeGesture = 'drag-item';

    this.dragPreview.active = true;
    this.dragPreview.itemId = itemId;
    this.dragPreview.x = nx;
    this.dragPreview.y = ny;
    this.dragPreview.isTouch = isTouch;
    this.dragPreview.fromWoodpile = true;
    this._resetVelSamples(nx, ny, performance.now());
  }

  _bindEvents() {
    window.addEventListener('pointermove', (e) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = clamp(e.clientX / w, 0, 1);
      const ny = clamp(e.clientY / h, 0, 1);
      const isTouch = e.pointerType === 'touch';

      // Ignore secondary/palm pointers during an active gesture
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        return;
      }

      // Subtle parallax (gentler on touch so screen never feels wobbly under your hand)
      if (!isTouch || this.activeGesture === 'none') {
        this.state.parallaxTargetX = (nx - 0.5) * (isTouch ? 1.0 : 2.0);
        this.state.parallaxTargetY = (0.5 - ny) * (isTouch ? 1.0 : 2.0);
      }
      this._notifyActivity(e.pointerType);

      // 1. Direct woodpile press -> promote to physical drag-and-fling once moved (forgiving 22px single-touch tap!)
      if (this.activeGesture === 'woodpile-grab') {
        if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > (isTouch ? 22 : 12)) {
          this.dragMoved = true;
          this.beginItemDrag('oak', e.clientX, e.clientY, e.pointerId, e.pointerType, true);
        }
        return;
      }

      // 2. Dragging fuel item (with smooth velocity ring-buffer & finger-clearance lift on touch)
      if (this.activeGesture === 'drag-item' && this.dragPreview.active) {
        const liftY = this.dragPreview.isTouch ? -0.055 : 0;
        const px = nx;
        const py = clamp(ny + liftY, 0.04, 0.96);
        this.dragPreview.x = px;
        this.dragPreview.y = py;
        this._pushVelSample(px, py, performance.now());
        return;
      }

      // 3. Roasting stick movement & rotation
      if (this.state.roast.tool !== 'none' && !this.state.roast.eating) {
        if (this.activeGesture === 'roast-rotate') {
          const dx = e.clientX - this.lastRotX;
          this.lastRotX = e.clientX;
          this.state.roast.targetAngle += dx * 0.032;
          return;
        }
        if (this.activeGesture === 'roast-move') {
          const movedDist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
          // Responsive 18px touch steering (never feels sticky!), while quick taps (<24px & <260ms) still crisp-flip!
          if (!this.dragMoved && movedDist > (isTouch ? 18 : 6)) {
            this.dragMoved = true;
          }
          if (this.dragMoved) {
            const ox = isTouch ? -0.024 : 0;
            const oy = isTouch ? -0.062 : 0;
            this.state.setRoastTarget(nx + ox, ny + oy);
          }
          return;
        }
        // Hover-follow for desktop mouse (zero drag needed on mouse!)
        if (!isTouch && e.pointerType === 'mouse') {
          this.state.setRoastTarget(nx, ny);
        }
        return;
      }

      // 4. Continuous drag-to-poke inside fire
      if (this.activeGesture === 'poke') {
        const vx = e.clientX - this.lastPokeX;
        const vy = e.clientY - this.lastPokeY;
        this.lastPokeX = e.clientX;
        this.lastPokeY = e.clientY;
        const speed = Math.hypot(vx, vy);
        if (speed > 2.2) {
          this.state.applyPoke(vx, vy);
          if (Math.random() < 0.70) {
            this.particles.spawnSparkBurst(
              nx, ny,
              Math.min(11, Math.ceil(speed * 0.26)),
              1.05,
              clamp(vx * 0.03, -1, 1),
              this.state.chemMix
            );
          }
          const now = performance.now();
          if (now - this.pokeCooldown > 165) {
            this.pokeCooldown = now;
            this.audio.playPokeSound(nx * 2 - 1);
          }
        }
        return;
      }

      // 5. Desktop hover cursor & subtle woodpile firelight rim cue
      if (!isTouch) {
        const onPile = this._isOnWoodpile(nx, ny, false);
        this.state.woodpile.hoverTarget = onPile ? 1.0 : 0.0;
        const interactive = onPile || this._isInsideFireZone(nx, ny, false);
        this.canvas.style.cursor = interactive ? 'pointer' : 'default';
      }
    }, { passive: true });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.ensureInit();
      const isTouch = e.pointerType === 'touch';
      this._notifyActivity(e.pointerType);

      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = clamp(e.clientX / w, 0, 1);
      const ny = clamp(e.clientY / h, 0, 1);

      // Two-finger tap while dragging roasting stick on touchscreen -> instant crisp flip!
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        if (this.state.roast.tool !== 'none' && !this.state.roast.eating && this.activeGesture === 'roast-move') {
          this.flipRoast();
        }
        return;
      }

      // Right click while roasting -> drag to rotate skewer smoothly
      if (e.button === 2 && this.state.roast.tool !== 'none' && !this.state.roast.eating) {
        this.activePointerId = e.pointerId;
        this.activePointerType = e.pointerType;
        this.activeGesture = 'roast-rotate';
        this.lastRotX = e.clientX;
        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      if (e.button !== 0) return;

      // Active roasting mode: NEVER accidentally eat/delete raw food!
      if (this.state.roast.tool !== 'none') {
        if (this.state.roast.eating) return;
        if (!isTouch) {
          // Desktop mouse: click generous bottom-right zone when warmed/cooked to eat, otherwise instant flip!
          const sum = this.state.getRoastSummary();
          if (sum.avg >= 0.14 && nx > 0.68 && ny > 0.60) {
            this.finishRoast();
          } else {
            this.flipRoast();
          }
          return;
        }
        // Touch/Pen: drag anywhere to steer skewer, quick tap (<26px) to flip, pull back bottom-right when cooked to eat!
        this.activePointerId = e.pointerId;
        this.activePointerType = e.pointerType;
        this.activeGesture = 'roast-move';
        this.downX = e.clientX;
        this.downY = e.clientY;
        this.downTime = performance.now();
        this.dragMoved = false;
        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      // Touching the scene woodpile -> tap to quick-toss OR drag to lift & fling an oak log!
      if (this._isOnWoodpile(nx, ny, isTouch)) {
        this.activePointerId = e.pointerId;
        this.activePointerType = e.pointerType;
        this.activeGesture = 'woodpile-grab';
        this.downX = e.clientX;
        this.downY = e.clientY;
        this.downTime = performance.now();
        this.dragMoved = false;
        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      // Click/touch inside fire -> hearty single-tap spark scatter OR drag-to-poke
      if (this._isInsideFireZone(nx, ny, isTouch)) {
        this.activePointerId = e.pointerId;
        this.activePointerType = e.pointerType;
        this.activeGesture = 'poke';
        this.lastPokeX = e.clientX;
        this.lastPokeY = e.clientY;
        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        const fp = this.state.getFireScreenPos();
        const dir = clamp((nx - fp.x) * 8, -1, 1);
        this.state.applyPoke(dir * 28, -12);
        this.particles.spawnSparkBurst(nx, ny, 22, 1.24, dir, this.state.chemMix);
        this.audio.playPokeSound(nx * 2 - 1);
        return;
      }

      // Touch outside fire/woodpile: bottom band reveals dock, upper empty canvas toggles/dismisses dock
      if (isTouch) {
        if (ny >= 0.86) {
          if (this.callbacks.onTouchBottomEdge) this.callbacks.onTouchBottomEdge();
        } else {
          if (this.callbacks.onTapEmptyCanvas) this.callbacks.onTapEmptyCanvas();
        }
      }
    });

    const finishPointer = (e, cancelled) => {
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
        return;
      }
      const gesture = this.activeGesture;
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = clamp(e.clientX / w, 0, 1);
      const ny = clamp(e.clientY / h, 0, 1);

      if (!cancelled) {
        if (gesture === 'drag-item' && this.dragPreview.active) {
          const dropX = this.dragPreview.x;
          const dropY = this.dragPreview.y;
          const vx = this.dragPreview.vx;
          const vy = this.dragPreview.vy;
          // Cancel only if deliberately dropped back onto bottom dock with no upward flick
          const droppedOnDock = (ny > 0.91 && vy > -0.25);
          if (!droppedOnDock) {
            this.tossItem(this.dragPreview.itemId, dropX, dropY, vx, vy, true);
          }
        } else if (gesture === 'woodpile-grab' && !this.dragMoved) {
          // Quick tap on woodpile -> physically take top log & toss into hearth!
          this._triggerWoodpileTake(nx, ny);
          this.tossItem('oak', nx, ny, 0.35, -0.55, true);
        } else if (gesture === 'roast-move') {
          const totalDist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
          if ((!this.dragMoved || totalDist < 26) && (performance.now() - this.downTime) < 340) {
            // Quick forgiving touch tap while roasting -> crisp flip!
            this.flipRoast();
          } else if (this.dragMoved) {
            // Generous pull-back-to-eat zone: pull warmed/cooked skewer toward bottom-right to eat effortlessly!
            const sum = this.state.getRoastSummary();
            if (sum.avg >= 0.10 && nx > 0.66 && ny > 0.58) {
              this.finishRoast();
            }
          }
        }
      }

      this.dragPreview.active = false;
      this.activePointerId = null;
      this.activeGesture = 'none';
      this._velSamples.length = 0;
    };

    window.addEventListener('pointerup', (e) => finishPointer(e, false));
    window.addEventListener('pointercancel', (e) => finishPointer(e, true));
    window.addEventListener('blur', () => this.cancelActiveGestures());

    // Scroll wheel: 1 crisp notch = full 180-deg steak flip or 90-deg marshmallow quarter-turn!
    window.addEventListener('wheel', (e) => {
      if (this.state.roast.tool !== 'none' && !this.state.roast.eating) {
        this._notifyActivity('mouse');
        const step = this.state.roast.tool === 'steak' ? Math.PI : Math.PI * 0.5;
        this.flipRoast(Math.sign(e.deltaY) * step);
      }
    }, { passive: true });

    // Prevent context menu when right-dragging or long-pressing on touchscreens
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Keyboard shortcuts: Space = Bellows, R/F = Flip skewer, Enter = Enjoy, Esc = Put away
    window.addEventListener('keydown', (e) => {
      this._notifyActivity('keyboard');
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.audio.ensureInit();
        this.state.bellowsActive = true;
        this.state.triggerBellowsPulse(0.55);
        this.audio.playBellowsBurst();
      } else if ((e.code === 'KeyR' || e.code === 'KeyF') && this.state.roast.tool !== 'none') {
        this.flipRoast();
      } else if (e.code === 'Enter' && this.state.roast.tool !== 'none') {
        this.finishRoast();
      } else if (e.code === 'Escape' && this.state.roast.tool !== 'none') {
        this.state.roast.tool = 'none';
        this.state.roast.eating = false;
        this.state.roast.onFire = false;
        if (this.callbacks.onRoastCancel) this.callbacks.onRoastCancel();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (this.state.bellowsActive) {
          this.state.bellowsActive = false;
          this.audio.playBellowsRelease();
        }
      }
    });
  }
}
