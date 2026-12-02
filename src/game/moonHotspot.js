import { MOON } from './sceneAnchors.js';

/**
 * The hidden scene switch: a tap on the moon.
 *
 * The hit zone is a circle around the whole moon, not the lit crescent: the crescent is a few pixels
 * wide and nobody can aim at it on a wall display. The zone has a physical minimum so it stays usable
 * on small windows.
 *
 * Only a tap counts (short, and without movement). Drags and long presses belong to the existing
 * fire and item interactions and must not switch the scene.
 */

export const TAP_MAX_MS = 500;
export const TAP_MAX_MOVE_PX = 20;
const HIT_RADIUS_OF_HEIGHT = 0.06;
const HIT_RADIUS_MIN_PX = 48;
// The baked backdrop, which holds the moon, moves this fraction of the screen per unit of parallax.
// Same factor as midUv in scene.glsl.js (the fireplace uses 0.012; the difference is below one pixel).
const SKY_PARALLAX = 0.011;

export function moonHitRadiusPx(viewH) {
  return Math.max(HIT_RADIUS_MIN_PX, viewH * HIT_RADIUS_OF_HEIGHT);
}

/** Moon centre in CSS pixels (origin top-left). parallax = { x, y } as passed to the renderer. */
export function moonCenterPx(viewW, viewH, parallax) {
  const px = (parallax && parallax.x) || 0;
  const py = (parallax && parallax.y) || 0;
  return {
    x: (MOON.x - px * SKY_PARALLAX) * viewW,
    y: (1 - (MOON.y - py * SKY_PARALLAX)) * viewH
  };
}

export function isMoonHit(x, y, viewW, viewH, parallax) {
  const c = moonCenterPx(viewW, viewH, parallax);
  const r = moonHitRadiusPx(viewH);
  const dx = x - c.x;
  const dy = y - c.y;
  return dx * dx + dy * dy <= r * r;
}

/**
 * Tracks one pointer from press to release and says whether it was a tap.
 * Usage: down(...) on pointerdown, move(...) on pointermove, up(...) on pointerup -> true for a tap,
 * cancel(...) on pointercancel.
 */
export function createTapRecognizer() {
  let active = null;
  return {
    down(pointerId, x, y, nowMs) {
      // Two fingers going down together are a multi-touch gesture: neither is a tap. An older press
      // (a held finger, or one whose release never arrived) is too old to be a tap itself, so the new
      // press replaces it; a lost release therefore cannot block later taps.
      const together = active && nowMs - active.t <= TAP_MAX_MS;
      active = { pointerId, x, y, t: nowMs, moved: Boolean(together) };
    },
    move(pointerId, x, y) {
      if (!active || active.pointerId !== pointerId) return;
      if (Math.hypot(x - active.x, y - active.y) > TAP_MAX_MOVE_PX) active.moved = true;
    },
    up(pointerId, x, y, nowMs) {
      const a = active;
      // The release of another pointer (one that went down on a button, or an earlier finger) is not ours.
      if (!a || a.pointerId !== pointerId) return false;
      active = null;
      if (a.moved) return false;
      if (Math.hypot(x - a.x, y - a.y) > TAP_MAX_MOVE_PX) return false;
      return nowMs - a.t <= TAP_MAX_MS;
    },
    cancel() {
      active = null;
    }
  };
}

/**
 * Listens on the canvas and calls onTap() for a tap on the moon.
 * getParallax() -> { x, y } as passed to the renderer. canSwitch() -> false while another activity
 * owns the screen (roasting), so a tap there never changes the scene under the player.
 */
export function attachMoonHotspot(canvas, win, hooks) {
  const taps = createTapRecognizer();
  canvas.addEventListener('pointerdown', (e) => {
    // Left button or finger only; the right and middle buttons are not a tap.
    if (e.button === 0) taps.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  });
  win.addEventListener('blur', () => taps.cancel());
  win.addEventListener('pointermove', (e) => taps.move(e.pointerId, e.clientX, e.clientY), { passive: true });
  win.addEventListener('pointercancel', () => taps.cancel());
  win.addEventListener('pointerup', (e) => {
    if (!taps.up(e.pointerId, e.clientX, e.clientY, e.timeStamp)) return;
    if (!isMoonHit(e.clientX, e.clientY, win.innerWidth, win.innerHeight, hooks.getParallax())) return;
    if (!hooks.canSwitch()) return;
    hooks.onTap();
  });
}
