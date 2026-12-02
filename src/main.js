import { WebGL2Renderer, MAX_QUALITY_TIER } from './gl/renderer.js';
import { GameState, THROW_ITEMS } from './game/state.js';
import { ParticleSystem } from './game/particles.js';
import { Overlay2D } from './game/overlay2d.js';
import { InteractionController } from './game/interactions.js';
import { SoundscapeEngine } from './audio/soundscape.js';
import { createEventLog, formatEventLog } from './diag/eventLog.js';
import { attachLifecycleProbe } from './diag/lifecycleProbe.js';
import { openStorage } from './app/safeStorage.js';
import { createRecoveryController } from './app/recoveryController.js';
import { createFrameHeartbeat } from './app/frameHeartbeat.js';
import { registerOfflineCache } from './app/offlineCache.js';
import { shouldRestoreFullscreen } from './ui/fullscreenPolicy.js';
import { attachMoonHotspot } from './game/moonHotspot.js';

/**
 * Hearth — Main Entry
 * - Zero-judder adaptive simulation step + 3-State Dual-Monitor FPS Governor:
 *     1) Hidden tab -> 0fps sleep + Audio suspend
 *     2) Visible & unfocused (working on Monitor 2) -> 24fps cinema-smooth ambient
 *     3) Focused & active interaction -> 60fps, smoothly stepping to 30fps after 4s idle
 * - Real GPU frame-pacing Auto-Quality Guard (3 tiers: 1080p High -> Balanced -> 720p Perf)
 * - Touch-First + Desktop-Seamless Floating Dock & Diegetic Roast HUD
 */

const FIXED_DT = 1 / 60;
const DOCK_LEAVE_HIDE_MS = 550;
const DOCK_TOUCH_HIDE_MS = 8500;
const ACTIVE_FPS_HOLD_MS = 4500;
const FRAME_STALL_MS = 15000;
const HEARTBEAT_CHECK_MS = 5000;
const DEBUG_LOG_LINES = 16;
const MAX_FRAME_ERRORS = 30;

const glCanvas = document.getElementById('gl-canvas');
const uiCanvas = document.getElementById('overlay-canvas');
const fallbackEl = document.getElementById('fallback-msg');

// Field event log: records always, shown with ?debug=1. Created first so a failed start is recorded too.
const logStore = openStorage(window, 'localStorage');
const eventLog = createEventLog({ storage: logStore.storage, wallClock: () => Date.now() });
if (logStore.error) eventLog.record('storage', logStore.error);
attachLifecycleProbe(eventLog, { document, window, glCanvas });
const recovery = createRecoveryController({ window, log: eventLog, maxPenalty: MAX_QUALITY_TIER });

let renderer;
let fatalShown = false;

function showFatalError(err, reloadPlan) {
  if (fatalShown) return;
  fatalShown = true;
  console.error(err);
  const code = err && err.code;
  const reason = code === 'WEBGL1_ONLY'
    ? '此瀏覽器僅支援 WebGL1，不支援本作所需的 WebGL2（請更新系統／瀏覽器，或改用 Chrome／Edge）。若此裝置先前曾因本頁當機，瀏覽器可能已暫時封鎖 WebGL：請完全關閉瀏覽器（或重新開機）後再試。'
    : code === 'NO_WEBGL'
      ? '瀏覽器未提供 WebGL：可能未啟用硬體加速，或裝置先前發生 GPU 當機後瀏覽器已暫時封鎖 WebGL。請完全關閉瀏覽器（或重新開機）後再試。'
      : code === 'CONTEXT_LOST'
        ? '顯示晶片在載入著色器時重置（GPU 負載過高）。請重新整理頁面，或於網址加上 ?quality=4 以安全模式啟動。'
        : '顯示晶片初始化失敗（著色器或繪圖緩衝不相容）。可嘗試於網址加上 ?quality=4 以安全模式啟動。';
  let gpu = '';
  try { gpu = (renderer && renderer.profile && renderer.profile.gpu) || ''; } catch (_) { /* ignore */ }
  fallbackEl.textContent = '';
  const title = document.createElement('div');
  title.textContent = '無法初始化 WebGL2';
  title.style.cssText = 'font-size:18px;margin-bottom:10px;';
  const desc = document.createElement('div');
  desc.textContent = reason;
  const detail = document.createElement('div');
  detail.textContent = `${(err && err.message) || err}${gpu ? `\nGPU: ${gpu}` : ''}\n${navigator.userAgent}`;
  detail.style.cssText = 'margin-top:14px;font-size:11px;opacity:.55;white-space:pre-wrap;word-break:break-all;max-height:40vh;overflow:auto;';
  const box = document.createElement('div');
  box.style.maxWidth = '720px';
  box.appendChild(title);
  box.appendChild(desc);
  box.appendChild(detail);
  if (reloadPlan) {
    const countdown = document.createElement('div');
    countdown.style.cssText = 'margin-top:14px;font-size:14px;opacity:.85;';
    const reloadAtMs = performance.now() + reloadPlan.delayMs;
    const tick = () => {
      const left = Math.max(0, Math.ceil((reloadAtMs - performance.now()) / 1000));
      // At zero the reload waits until the page can be fetched (see recoveryController).
      countdown.textContent = left > 0 ? `${left} 秒後自動重新載入。` : '正在重新載入。若網路中斷，會每 30 秒再試一次。';
    };
    tick();
    setInterval(tick, 1000);
    box.insertBefore(countdown, detail);
  }
  fallbackEl.appendChild(box);
  fallbackEl.style.display = 'flex';
}

/** The picture cannot continue: show why, then reload with a growing delay (see recoveryPolicy). */
function failAndRecover(err, carryState) {
  const reason = `${(err && err.code) || 'RENDER'}: ${(err && err.message) || err}`;
  showFatalError(err, recovery.scheduleReload(reason, carryState));
}

try {
  renderer = new WebGL2Renderer(glCanvas, { tierPenalty: recovery.tierPenalty });
} catch (err) {
  const carry = recovery.carry || { theme: 0, muted: false, wantsFullscreen: false };
  failAndRecover(err, carry);
  throw err;
}

const LOW_END = renderer.lowEnd;
if (LOW_END) document.body.classList.add('low-end');

// Field diagnostics HUD (?debug=1): GPU path, tier, internal resolution, HDR format, delivered fps.
let debugHud = null;
let debugFrames = 0;
let debugLastMs = 0;
try {
  if (new URLSearchParams(window.location.search).get('debug') === '1') {
    debugHud = document.createElement('div');
    debugHud.style.cssText = 'position:fixed;top:8px;left:8px;z-index:70;padding:6px 9px;border-radius:6px;'
      + 'background:rgba(0,0,0,0.72);color:#9fe8c8;font:12px/1.45 monospace;white-space:pre;pointer-events:none;';
    document.body.appendChild(debugHud);
  }
} catch (_) { /* ignore */ }
function updateDebugHud(now) {
  if (!debugHud) return;
  debugFrames++;
  if (now - debugLastMs < 1000) return;
  const fps = debugLastMs ? (debugFrames * 1000) / (now - debugLastMs) : 0;
  debugFrames = 0;
  debugLastMs = now;
  const p = renderer.profile || {};
  debugHud.textContent = `GPU: ${p.gpu || '?'}\nlowEnd=${renderer.lowEnd} tier=${renderer.qualityTier} `
    + `res=${renderer.width}x${renderer.height} floatHDR=${renderer.useFloatHDR}\n`
    + `fps=${fps.toFixed(1)} lift=${p.shadowLift} parallelCompile=${renderer.parallelCompileSupported} `
    + `ctxLoss=${renderer.contextLossCount} dpr=${window.devicePixelRatio} css=${window.innerWidth}x${window.innerHeight}\n`
    + `startPenalty=${recovery.tierPenalty} audioRebuilds=${audio.supervisor.rebuildCount}`
    + `${eventLog.persistError() ? ` LOG NOT SAVED: ${eventLog.persistError()}` : ''}\n`
    + formatEventLog(eventLog.entries(), DEBUG_LOG_LINES).join('\n');
}

const state = new GameState();
const particles = new ParticleSystem();
const overlay = new Overlay2D(uiCanvas);
const audio = new SoundscapeEngine();
audio.onEvent = (type, detail) => eventLog.record(type, detail);

// Embedded GPUs share memory bandwidth with the 2D compositor: keep the overlay backing at 1x DPR.
overlay.maxDpr = LOW_END ? 1.0 : 1.25;
overlay.resize(window.innerWidth, window.innerHeight);

// Pointer-type aware auto-hide dock (desktop hover proximity + effortless touchscreen reveal!)
let lastActivityTime = performance.now();
let pointerOverDock = false;
let pointerInRevealZone = false;
let isTouchSession = false;
let uiHideTimer = null;

const dockEl = document.getElementById('visual-dock');
const dockPillEl = document.getElementById('dock-pill');
const fuelGroupEl = document.getElementById('fuel-group');
const roastHudEl = document.getElementById('roast-hud');
const roastRingEl = document.getElementById('roast-ring');
const roastHeatDotEl = document.getElementById('roast-heat-dot');
const roastQuadsGroupEl = document.getElementById('roast-quads');
const btnRoastBlow = document.getElementById('btn-roast-blow');
const btnRoastDone = document.getElementById('btn-roast-done');
const roastQuadEls = [
  document.getElementById('roast-q0'),
  document.getElementById('roast-q1'),
  document.getElementById('roast-q2'),
  document.getElementById('roast-q3')
];

function enableTouchMode() {
  if (!isTouchSession) {
    isTouchSession = true;
    document.body.classList.add('touch-mode');
  }
}

let wakeLockSentinel = null;
let wakeLockLogged = false;
let wakeLockPending = false;
let wakeLockRetryTimer = null;
let lastWakeLockCheckMs = 0;
let lastUserInputMs = performance.now();
let userWantsFullscreen = false;
let fsAutoRestorePending = false;

function scheduleWakeLockRetry(delayMs = 1500) {
  if (wakeLockRetryTimer || document.hidden) return;
  wakeLockRetryTimer = setTimeout(() => {
    wakeLockRetryTimer = null;
    requestWakeLock();
  }, delayMs);
}

function requestWakeLock() {
  if (!navigator.wakeLock || wakeLockSentinel || wakeLockPending || document.hidden) return;
  wakeLockPending = true;
  navigator.wakeLock.request('screen').then((sentinel) => {
    wakeLockPending = false;
    if (document.hidden) {
      sentinel.release().catch(() => {});
      return;
    }
    wakeLockSentinel = sentinel;
    if (!wakeLockLogged) {
      wakeLockLogged = true;
      eventLog.record('wakelock', 'acquired');
    }
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      eventLog.record('wakelock', document.hidden ? 'released (page hidden)' : 'released while visible');
      // Auto-reacquire if released while screen is still visible (prevents DPMS/screensaver kicking out fullscreen!)
      if (!document.hidden) scheduleWakeLockRetry(1500);
    });
  }).catch((err) => {
    wakeLockPending = false;
    eventLog.record('wakelock', `refused: ${(err && err.name) || err}`);
  });
}

function isInFullscreen() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
}

function retryFullscreenPlain(req, root) {
  const refused = (err) => eventLog.record('fullscreen', `request refused: ${(err && err.name) || err}`);
  try { Promise.resolve(req.call(root)).catch(refused); } catch (err) { refused(err); }
}

function enterFullscreen() {
  const root = document.documentElement;
  const req = root.requestFullscreen || root.webkitRequestFullscreen || root.msRequestFullscreen;
  if (!req) return;
  try {
    const res = req === root.requestFullscreen
      ? req.call(root, { navigationUI: 'hide' })
      : req.call(root);
    if (res && typeof res.catch === 'function') {
      res.catch(() => {
        // Fallback without options object for older embedded WebKit/IFP browsers
        retryFullscreenPlain(req, root);
      });
    }
  } catch (_) {
    retryFullscreenPlain(req, root);
  }
}

function markActive(pointerType) {
  if (pointerType === 'touch') enableTouchMode();
  lastActivityTime = performance.now();
  requestWakeLock();
}

function isDockVisible() {
  return !dockEl.classList.contains('hidden');
}

function syncDockOverlap() {
  const dockOpen = !dockEl.classList.contains('hidden');
  roastHudEl.classList.toggle('dock-open', dockOpen);
  // Keep bottom reveal pill hidden while roast HUD occupies bottom-center cleanly
  const roasting = state.roast.tool !== 'none';
  dockPillEl.classList.toggle('hidden', dockOpen || roasting);
}

function showDock(touchPersist = false) {
  if (uiHideTimer) {
    clearTimeout(uiHideTimer);
    uiHideTimer = null;
  }
  dockEl.classList.remove('hidden');
  syncDockOverlap();
  if (touchPersist || isTouchSession) {
    scheduleDockHide(DOCK_TOUCH_HIDE_MS);
  }
}

function hideDockImmediate() {
  if (uiHideTimer) {
    clearTimeout(uiHideTimer);
    uiHideTimer = null;
  }
  pointerOverDock = false;
  pointerInRevealZone = false;
  dockEl.classList.add('hidden');
  syncDockOverlap();
}

function scheduleDockHide(delayMs = DOCK_LEAVE_HIDE_MS) {
  if (uiHideTimer) clearTimeout(uiHideTimer);
  uiHideTimer = setTimeout(() => {
    if (!pointerOverDock && !pointerInRevealZone && !interactions.dragPreview.active) {
      dockEl.classList.add('hidden');
      syncDockOverlap();
    }
  }, delayMs);
}

// Bottom reveal pill: tap OR swipe upward to open dock on touchscreens!
let pillSwipeY = 0;
dockPillEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.ensureInit();
  markActive(e.pointerType);
  pillSwipeY = e.clientY;
  showDock(e.pointerType === 'touch');
});
dockPillEl.addEventListener('pointermove', (e) => {
  if (e.buttons > 0 && pillSwipeY - e.clientY > 12) {
    showDock(e.pointerType === 'touch');
  }
});

// Desktop mouse: reveal dock ONLY when cursor approaches bottom-center trigger zone (macOS-style)
window.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  const w = Math.max(window.innerWidth, 1);
  const h = Math.max(window.innerHeight, 1);
  const inBottomBand = e.clientY >= h - 96;
  const inCenterSpan = Math.abs(e.clientX - w * 0.5) <= Math.max(320, w * 0.26);
  const nowInZone = inBottomBand && inCenterSpan;

  if (nowInZone) {
    pointerInRevealZone = true;
    if (state.roast.tool === 'none' || e.clientY >= h - 64) {
      showDock(false);
    }
  } else if (pointerInRevealZone) {
    pointerInRevealZone = false;
    scheduleDockHide(DOCK_LEAVE_HIDE_MS);
  }
}, { passive: true });

// Hide dock promptly when desktop mouse leaves window (e.g. moving to Monitor 2!)
document.addEventListener('mouseleave', () => {
  if (isTouchSession) return;
  pointerOverDock = false;
  pointerInRevealZone = false;
  scheduleDockHide(220);
});

window.addEventListener('blur', () => {
  hideDockImmediate();
});

dockEl.addEventListener('mouseenter', () => {
  if (isTouchSession) return;
  pointerOverDock = true;
  showDock(false);
});
dockEl.addEventListener('mouseleave', () => {
  if (isTouchSession) return;
  pointerOverDock = false;
  scheduleDockHide(DOCK_LEAVE_HIDE_MS);
});
dockEl.addEventListener('pointerdown', (e) => {
  markActive(e.pointerType);
  if (e.pointerType === 'touch') {
    scheduleDockHide(DOCK_TOUCH_HIDE_MS);
  }
});

function roastQuadColor(tool, d) {
  if (tool === 'steak') {
    if (d < 0.35) return '#c44b45';
    if (d < 0.85) return '#b06436';
    if (d < 1.08) return '#783c1c';
    return '#2b1a14';
  }
  if (d < 0.32) return '#efeae0';
  if (d < 0.85) return '#e59c3c';
  if (d < 1.08) return '#9c521b';
  return '#2e1d16';
}

function syncRoastRing() {
  const tool = state.roast.tool;
  if (tool === 'none') return;
  const s = state.roast.sides;
  for (let q = 0; q < 4; q++) {
    roastQuadEls[q].setAttribute('stroke', roastQuadColor(tool, s[q]));
  }
  const deg = (-state.roast.angle * 180 / Math.PI).toFixed(1);
  roastQuadsGroupEl.style.transform = `rotate(${deg}deg)`;
  const summary = state.getRoastSummary();
  const isPerfect = summary.stage === 'perfect' && !state.roast.onFire;
  roastRingEl.classList.toggle('perfect', isPerfect);
  btnRoastBlow.classList.toggle('visible', Boolean(state.roast.onFire));
  btnRoastDone.classList.toggle('ready-eat', summary.avg >= 0.10 && !isPerfect);
  btnRoastDone.classList.toggle('perfect-eat', isPerfect);
  if (roastHeatDotEl) {
    const hot = state.roast.onFire || state.roast.nearIgnition > 0.55;
    const warm = state.roast.heatRate > 0.30;
    roastHeatDotEl.setAttribute('fill', hot ? '#ff4618' : (warm ? '#ffd068' : 'rgba(255,152,56,0.35)'));
    roastHeatDotEl.setAttribute('r', hot ? '2.8' : (warm ? '2.4' : '1.7'));
  }
}

function updateRoastUI() {
  const tool = state.roast.tool;
  const activeBar = tool !== 'none' && !state.roast.eating;
  document.getElementById('btn-marshmallow').classList.toggle('active', activeBar && tool === 'marshmallow');
  document.getElementById('btn-steak').classList.toggle('active', activeBar && tool === 'steak');
  roastHudEl.classList.toggle('hidden', !activeBar);
  uiCanvas.style.cursor = (activeBar && !isTouchSession) ? 'none' : 'default';
  if (activeBar) {
    syncRoastRing();
    hideDockImmediate();
  } else {
    state.roast.holdRotating = false;
    btnRoastBlow.classList.remove('visible');
    btnRoastDone.classList.remove('ready-eat', 'perfect-eat');
    syncDockOverlap();
  }
}

const interactions = new InteractionController(uiCanvas, state, particles, audio, {
  onActivity: markActive,
  onRoastEnd: updateRoastUI,
  onRoastCancel: updateRoastUI,
  onTouchBottomEdge: () => showDock(true),
  onTapEmptyCanvas: () => {
    if (isDockVisible()) hideDockImmediate();
  }
});

// Pure-icon fuel buttons (tap OR smooth captured drag-to-throw on touch & mouse!)
const ITEM_SVGS = {
  oak: '<path d="M4 15.5l11.5-7.5 4.2 3-11.5 7.5-4.2-3z"/><circle cx="17" cy="9.2" r="2.2"/>',
  pinecone: '<path d="M12 3c3.8 2 5.8 5.8 5.8 9.6a5.8 5.8 0 1 1-11.6 0c0-3.8 2-7.6 5.8-9.6z"/><path d="M8.5 10h7M7.5 14h9"/>',
  paper: '<path d="M6 4h8.5L18 7.5V20H6z"/><path d="M9 10.5h6M9 14.5h4.5"/>',
  salt: '<path d="M9 5h6l1 3 3 4.8a5 5 0 0 1-4.5 7.2h-5A5 5 0 0 1 5 12.8L8 8l1-3z"/><circle cx="12" cy="14" r="1.4" fill="currentColor"/>',
  snowball: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/><circle cx="12" cy="12" r="2.2"/>'
};

function buildFuelGroup() {
  fuelGroupEl.innerHTML = '';
  for (const item of THROW_ITEMS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dock-btn fuel-btn'
      + (item.id === 'salt' ? ' accent-teal' : '')
      + (item.id === 'snowball' ? ' accent-ice' : '');
    btn.dataset.itemId = item.id;
    btn.dataset.tip = item.name;
    btn.setAttribute('aria-label', item.name);
    if (item.auroraOnly) btn.dataset.auroraOnly = 'true';
    btn.innerHTML = `<svg viewBox="0 0 24 24">${ITEM_SVGS[item.id]}</svg>`;

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      audio.ensureInit();
      markActive(e.pointerType);

      const pid = e.pointerId;
      const pType = e.pointerType;
      const downX = e.clientX;
      const downY = e.clientY;
      const threshold = pType === 'touch' ? 10 : 8;
      let dragged = false;

      // Capture pointer so dragging upward off the dock NEVER triggers browser touch-scroll cancel!
      try { btn.setPointerCapture(pid); } catch (_) {}

      const onMove = (me) => {
        if (me.pointerId !== pid) return;
        if (!dragged && Math.hypot(me.clientX - downX, me.clientY - downY) > threshold) {
          dragged = true;
          interactions.beginItemDrag(item.id, me.clientX, me.clientY, pid, pType);
        }
      };

      const cleanup = () => {
        try { btn.releasePointerCapture(pid); } catch (_) {}
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onCancel = (ce) => {
        if (ce.pointerId !== pid) return;
        cleanup();
      };

      const onUp = (ue) => {
        if (ue.pointerId !== pid) return;
        cleanup();
        if (!dragged) {
          const rect = btn.getBoundingClientRect();
          const sx = (rect.left + rect.width * 0.5) / Math.max(window.innerWidth, 1);
          const sy = (rect.top + rect.height * 0.5) / Math.max(window.innerHeight, 1);
          interactions.tossItem(item.id, sx, sy, 0, -0.55);
        }
        if (isTouchSession) scheduleDockHide(DOCK_TOUCH_HIDE_MS);
        btn.blur();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });

    fuelGroupEl.appendChild(btn);
  }
  syncThemeUI();
}

function syncThemeUI() {
  const t = state.targetTheme;
  const btnTheme = document.getElementById('btn-theme');
  btnTheme.dataset.tip = t === 0 ? '切換極光營火' : (t === 1 ? '切換星夜海岸' : '切換阿爾卑斯壁爐');
  document.getElementById('icon-theme-fire').style.display = t === 0 ? 'block' : 'none';
  document.getElementById('icon-theme-aurora').style.display = t === 1 ? 'block' : 'none';
  document.getElementById('icon-theme-beach').style.display = t === 2 ? 'block' : 'none';
  fuelGroupEl.querySelectorAll('[data-aurora-only="true"]').forEach((el) => {
    el.style.display = t === 1 ? 'inline-flex' : 'none';
  });
}

function switchToNextTheme(source) {
  audio.ensureInit();
  markActive();
  state.setTargetTheme((state.targetTheme + 1) % 3);
  syncThemeUI();
  eventLog.record('theme', `${state.targetTheme} via ${source}`);
}

// Dock tool bindings (blur buttons after click so Spacebar bellows never re-clicks them)
document.getElementById('btn-theme').addEventListener('click', (e) => {
  e.currentTarget.blur();
  switchToNextTheme('button');
});

attachMoonHotspot(uiCanvas, window, {
  getParallax: () => ({ x: state.parallaxX, y: state.parallaxY }),
  canSwitch: () => state.roast.tool === 'none',
  onTap: () => switchToNextTheme('moon')
});

document.getElementById('btn-marshmallow').addEventListener('click', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  markActive();
  state.startRoasting('marshmallow');
  updateRoastUI();
});

document.getElementById('btn-steak').addEventListener('click', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  markActive();
  state.startRoasting('steak');
  updateRoastUI();
});

// Roast HUD pill actions:
// - Flip button: INSTANT 0ms flip on pointerdown (180 deg steak / 90 deg marshmallow); hold >260ms = continuous rotisserie!
const btnRoastFlip = document.getElementById('btn-roast-flip');
let flipHoldTimer = null;
let flipPointerId = null;

btnRoastFlip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  markActive(e.pointerType);
  flipPointerId = e.pointerId;
  try { btnRoastFlip.setPointerCapture(e.pointerId); } catch (_) {}
  // Instant tactile flip with zero release delay!
  interactions.flipRoast();
  if (flipHoldTimer) clearTimeout(flipHoldTimer);
  flipHoldTimer = setTimeout(() => {
    state.roast.holdRotating = true;
  }, 260);
  e.currentTarget.blur();
});

const endFlipHold = (e) => {
  if (flipPointerId === null || e.pointerId !== flipPointerId) return;
  try { btnRoastFlip.releasePointerCapture(flipPointerId); } catch (_) {}
  flipPointerId = null;
  if (flipHoldTimer) {
    clearTimeout(flipHoldTimer);
    flipHoldTimer = null;
  }
  state.roast.holdRotating = false;
};
window.addEventListener('pointerup', endFlipHold);
window.addEventListener('pointercancel', endFlipHold);

btnRoastBlow.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  markActive(e.pointerType);
  interactions.extinguishRoast();
  syncRoastRing();
  e.currentTarget.blur();
});

btnRoastDone.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  markActive(e.pointerType);
  interactions.finishRoast();
  e.currentTarget.blur();
});

// Tapping the glowing 4-side doneness ring when warmed/cooked also triggers eat effortlessly!
roastRingEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  markActive(e.pointerType);
  if (state.getRoastSummary().avg >= 0.10) {
    interactions.finishRoast();
  } else {
    interactions.flipRoast();
  }
});

// Pointer-captured Bellows button: tap for crisp 0.55s oxygen puff OR hold for sustained bellows jet!
const btnBellows = document.getElementById('btn-bellows');
let bellowsPointerId = null;
btnBellows.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.currentTarget.blur();
  audio.ensureInit();
  markActive(e.pointerType);
  bellowsPointerId = e.pointerId;
  try { btnBellows.setPointerCapture(e.pointerId); } catch (_) {}
  state.bellowsActive = true;
  state.triggerBellowsPulse(0.78);
  btnBellows.classList.add('active');
  audio.playBellowsBurst();
});
const releaseBellows = (e) => {
  if (bellowsPointerId !== null && e.pointerId === bellowsPointerId) {
    try { btnBellows.releasePointerCapture(bellowsPointerId); } catch (_) {}
    bellowsPointerId = null;
    state.bellowsActive = false;
    audio.playBellowsRelease();
  }
};
window.addEventListener('pointerup', releaseBellows);
window.addEventListener('pointercancel', releaseBellows);

let isMuted = false;
const btnMute = document.getElementById('btn-mute');
function applyMuted(muted) {
  isMuted = muted;
  audio.setMuted(isMuted);
  btnMute.dataset.tip = isMuted ? '開啟音效' : '靜音';
  document.getElementById('icon-sound-on').style.display = isMuted ? 'none' : 'block';
  document.getElementById('icon-sound-off').style.display = isMuted ? 'block' : 'none';
}
btnMute.addEventListener('click', () => {
  btnMute.blur();
  // Unmuting is a user gesture: it may also be the first chance to start the audio engine.
  if (isMuted) audio.ensureInit();
  applyMuted(!isMuted);
  eventLog.record('audio', isMuted ? 'muted by user' : 'unmuted by user');
});

const iconFsEnter = document.getElementById('icon-fs-enter');
const iconFsExit = document.getElementById('icon-fs-exit');
const btnFs = document.getElementById('btn-fs');
function syncFullscreenIcon() {
  const inFs = isInFullscreen();
  iconFsEnter.style.display = inFs ? 'none' : 'block';
  iconFsExit.style.display = inFs ? 'block' : 'none';
  btnFs.dataset.tip = inFs ? '離開全螢幕' : '全螢幕';
  if (inFs) {
    fsAutoRestorePending = false;
    requestWakeLock();
  } else if (userWantsFullscreen) {
    // The fullscreen button clears userWantsFullscreen before it exits, so this branch only sees exits
    // that did not come from the button. Whether to restore on the next input: see fullscreenPolicy.
    if (shouldRestoreFullscreen({ isTouchSession, msSinceInput: performance.now() - lastUserInputMs })) {
      fsAutoRestorePending = true;
      eventLog.record('fullscreen', 'dropped without the button: restore on next input');
    } else {
      userWantsFullscreen = false;
      fsAutoRestorePending = false;
    }
  }
  audio.checkHealth(true);
}
document.addEventListener('fullscreenchange', syncFullscreenIcon);
document.addEventListener('webkitfullscreenchange', syncFullscreenIcon);

// Capture-phase gesture hook: instantaneously revives suspended audio & restores involuntarily dropped fullscreen
function onGlobalUserGesture(e) {
  lastUserInputMs = performance.now();
  if (e.pointerType === 'touch') enableTouchMode();
  audio.checkHealth(true);
  if (fsAutoRestorePending && userWantsFullscreen && !isInFullscreen()) {
    const t = e.target;
    const isFsBtn = t && typeof t.closest === 'function' && Boolean(t.closest('#btn-fs'));
    if (!isFsBtn) {
      fsAutoRestorePending = false;
      eventLog.record('fullscreen', 'restore requested');
      enterFullscreen();
    }
  }
}
window.addEventListener('pointerdown', onGlobalUserGesture, true);
window.addEventListener('keydown', onGlobalUserGesture, true);

btnFs.addEventListener('click', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  markActive();
  lastUserInputMs = performance.now();
  const inFs = isInFullscreen();
  if (!inFs) {
    userWantsFullscreen = true;
    fsAutoRestorePending = false;
    enterFullscreen();
  } else {
    userWantsFullscreen = false;
    fsAutoRestorePending = false;
    const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (exit) Promise.resolve(exit.call(document)).catch(() => {});
  }
});

// 120ms debounced resize for cross-monitor dragging without FBO thrashing
let resizeTimer = null;
window.addEventListener('resize', () => {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    renderer.resize(window.innerWidth, window.innerHeight);
    overlay.resize(window.innerWidth, window.innerHeight);
  }, 120);
});

// =========================================================================
// 3-State Dual-Monitor FPS Governor + Zero-Judder Step + GPU Quality Guard
// =========================================================================
let rafId = null;
let lastFrameTime = 0;
let simAccumulator = 0;
let lastUiMeterUpdate = 0;
let currentTargetFps = 30;
let emaFrameMs = 16.7;
let slowFrameSec = 0;
let qualityTier = renderer.qualityTier;
let wasRoasting = false;
let contextLostSinceMs = 0;
let renderErrorCount = 0;
let frameErrorCount = 0;

const fireBarFill = document.getElementById('fire-bar-fill');

function stopLoopFatal(err) {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  loopHalted = true;
  failAndRecover(err, { theme: state.targetTheme, muted: isMuted, wantsFullscreen: userWantsFullscreen || isInFullscreen() });
}
let loopHalted = false;

function computeTargetFps(now) {
  if (document.hidden) return 0;
  const recentTouchOrInput = (now - lastActivityTime) < ACTIVE_FPS_HOLD_MS;
  if (!document.hasFocus() && !recentTouchOrInput) return 24;
  // Embedded / Android signage GPUs: hold a steady 30fps ceiling to avoid thermal + GPU watchdog stalls.
  if (LOW_END) return 30;
  const activeInteraction =
    recentTouchOrInput ||
    state.roast.tool !== 'none' ||
    interactions.dragPreview.active ||
    state.bellowsActive ||
    state.bellowsPressure > 0.05 ||
    state.paperFlash > 0.05 ||
    state.isTransitioningTheme();
  return activeInteraction ? 60 : 30;
}

function handleItemLand(itemId, x, y) {
  state.applyItemImpact(itemId);
  audio.playItemImpact(itemId);
  if (itemId === 'oak') {
    particles.spawnSparkBurst(x, y, 30, 1.28, 0, state.chemMix);
  } else if (itemId === 'pinecone') {
    particles.spawnSparkBurst(x, y, 56, 1.62, 0, state.chemMix);
  } else if (itemId === 'paper') {
    // Immediate bright flash sparks + initial soaring ash flakes (continuous ash sheds during 1.45s burn!)
    particles.spawnAshBurst(x, y - 0.01, 10, 1.20);
    particles.spawnSparkBurst(x, y - 0.01, 20, 1.08, 0, state.chemMix);
  } else if (itemId === 'salt') {
    particles.spawnSparkBurst(x, y, 44, 1.48, 0, 1.0);
  } else if (itemId === 'snowball') {
    particles.spawnSteamBurst(x, y, 24, 0);
  }
}

// An exception in the simulation, audio or overlay step must not repeat forever on a frozen picture.
function frameLoop(now) {
  try {
    // Only a frame that ran to the end clears the count. A frame skipped by the frame-rate limit
    // returns early, and on a 60 Hz panel at 30 fps that is every other callback.
    if (frameBody(now)) frameErrorCount = 0;
  } catch (err) {
    eventLog.record('frame-error', (err && err.message) || err);
    if (++frameErrorCount >= MAX_FRAME_ERRORS) stopLoopFatal(err);
  }
}

function frameBody(now) {
  if (document.hidden || loopHalted) {
    rafId = null;
    return;
  }
  rafId = requestAnimationFrame(frameLoop);
  heartbeat.beat(now);

  if (renderer.fatalError) {
    stopLoopFatal(renderer.fatalError);
    return;
  }
  // A GPU reset that is never restored (Chromium blocks WebGL after repeated crashes) must surface a message
  if (renderer.contextLost) {
    if (!contextLostSinceMs) contextLostSinceMs = now;
    if (now - contextLostSinceMs > 12000) {
      const err = new Error('WebGL context lost and not restored');
      err.code = 'CONTEXT_LOST';
      stopLoopFatal(err);
    }
    return;
  }
  contextLostSinceMs = 0;

  currentTargetFps = computeTargetFps(now);
  const frameInterval = 1000 / currentTargetFps;
  if (lastFrameTime && (now - lastFrameTime) < (frameInterval - 0.8)) {
    return;
  }

  const deltaMs = lastFrameTime ? Math.min(now - lastFrameTime, 100) : 16.67;
  const rawDt = deltaMs * 0.001;
  lastFrameTime = now;

  // Zero-judder simulation step: exact 1 step per display refresh at 40-144Hz, fixed substeps on larger gaps
  const aspect = Math.max(window.innerWidth, 1) / Math.max(window.innerHeight, 1);
  if (rawDt <= 0.025) {
    state.step(rawDt);
    particles.step(rawDt, state, handleItemLand, aspect);
    simAccumulator = 0;
  } else {
    simAccumulator = Math.min(simAccumulator + rawDt, FIXED_DT * 4);
    let steps = 0;
    while (simAccumulator >= FIXED_DT && steps < 4) {
      state.step(FIXED_DT);
      particles.step(FIXED_DT, state, handleItemLand, aspect);
      simAccumulator -= FIXED_DT;
      steps++;
    }
  }
  audio.update(rawDt, state);

  const framesBefore = renderer.frameCount;
  try {
    renderer.render({
    time: state.time,
    fire: state.fire,
    flare: state.flare,
    emberBoost: state.emberBoost,
    windGust: state.windGust,
    fromTheme: state.fromTheme,
    toTheme: state.toTheme,
    themeMix: state.themeMix,
    outdoorMix: state.getOutdoorWeight(),
    auroraWeight: state.getThemeWeight(1),
    ocean: state.ocean,
    parallaxX: state.parallaxX,
    parallaxY: state.parallaxY,
    flameTint: state.flameTint,
    flameChemMix: state.chemMix,
    auroraSubstorm: state.auroraSubstorm,
    woodpileCount: state.woodpile.count,
    woodpileJostle: state.woodpile.jostle,
    woodpileJostlePhase: state.woodpile.jostlePhase,
    woodpileRestockFade: state.woodpile.restockFade,
    woodpileHover: state.woodpile.hoverGlow
  });
    renderErrorCount = 0;
    // frameCount moves only when a frame was really drawn (render() returns early while shaders compile).
    if (renderer.frameCount !== framesBefore) recovery.noteFrame();
  } catch (err) {
    // Context loss mid-compile is recoverable (restore handler recompiles); anything else is fatal — stop
    // instead of re-throwing every frame and pinning the GPU/CPU on a black screen.
    if ((err && err.code === 'CONTEXT_LOST') || renderer.contextLost) {
      if (++renderErrorCount > 3) { stopLoopFatal(err); return; }
    } else {
      stopLoopFatal(err);
      return;
    }
  }
  overlay.render(state, particles, interactions.dragPreview);
  updateDebugHud(now);

  // Real GPU-aware frame-pacing Auto-Quality Guard (measures actual delivered frame delta at 60fps!)
  qualityTier = renderer.qualityTier;
  if (currentTargetFps === 60 && qualityTier < 2) {
    emaFrameMs = emaFrameMs * 0.90 + deltaMs * 0.10;
    const thresholdMs = qualityTier === 0 ? 23.5 : 29.0;
    if (emaFrameMs > thresholdMs) {
      slowFrameSec += rawDt;
      if (slowFrameSec >= 2.4) {
        qualityTier++;
        slowFrameSec = 0;
        emaFrameMs = 16.7;
        renderer.setQualityTier(qualityTier);
      }
    } else {
      slowFrameSec = Math.max(0, slowFrameSec - rawDt * 0.5);
    }
  } else if (LOW_END && currentTargetFps > 0 && qualityTier < MAX_QUALITY_TIER) {
    // Embedded profile: keep stepping down toward the 432p safe tier while the delivered cadence lags.
    const budgetMs = 1000 / currentTargetFps;
    emaFrameMs = emaFrameMs * 0.90 + deltaMs * 0.10;
    if (emaFrameMs > budgetMs * 1.4) {
      slowFrameSec += rawDt;
      if (slowFrameSec >= 2.4) {
        qualityTier++;
        slowFrameSec = 0;
        emaFrameMs = budgetMs;
        renderer.setQualityTier(qualityTier);
      }
    } else {
      slowFrameSec = Math.max(0, slowFrameSec - rawDt * 0.5);
    }
  }

  // Instant reaction when marshmallow catches flame OR eating animation finishes!
  const nowRoasting = state.roast.tool !== 'none';
  if (wasRoasting && !nowRoasting) {
    updateRoastUI();
  }
  wasRoasting = nowRoasting;
  if (nowRoasting && !state.roast.eating) {
    btnRoastBlow.classList.toggle('visible', Boolean(state.roast.onFire));
  }

  if (now - lastUiMeterUpdate > 140) {
    lastUiMeterUpdate = now;
    fireBarFill.style.width = `${Math.round(state.fire * 100)}%`;
    btnBellows.classList.toggle('active', state.bellowsPressure > 0.12);
    if (state.roast.tool !== 'none') syncRoastRing();
  }

  // Gentle 30s Screen Wake Lock guard: keeps meeting-room screens awake & prevents screensaver fullscreen drops
  if (!wakeLockSentinel && (now - lastWakeLockCheckMs) > 30000) {
    lastWakeLockCheckMs = now;
    requestWakeLock();
  }
  return true;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (wakeLockRetryTimer) {
      clearTimeout(wakeLockRetryTimer);
      wakeLockRetryTimer = null;
    }
    audio.suspend();
    recovery.noteCleanExit();
    eventLog.flush();
  } else {
    lastFrameTime = 0;
    simAccumulator = 0;
    // The browser restores a lost context only once the page is visible: the wait starts now.
    contextLostSinceMs = 0;
    audio.resume();
    requestWakeLock();
    if (rafId === null && !loopHalted) rafId = requestAnimationFrame(frameLoop);
  }
});

window.addEventListener('focus', () => {
  requestWakeLock();
  audio.checkHealth(true);
});

window.addEventListener('pageshow', () => {
  requestWakeLock();
  audio.checkHealth(true);
});

// A GPU reset is crash evidence: the next start begins one tier below the tier that crashed.
// Desktop resets are usually driver updates or sleep, and a forced ?quality= is a diagnostic run: neither counts.
// Nor does a loss while the page is in the background: the system takes contexts away from hidden pages.
glCanvas.addEventListener('webglcontextlost', () => {
  const p = renderer.profile;
  if (p.lowEnd && !p.tierForced && !document.hidden) recovery.noteCrash(qualityTier + 1 - p.baseTier);
});
window.addEventListener('pagehide', () => {
  recovery.noteCleanExit();
  eventLog.flush();
});

// Restarts a frame loop that stopped while the page is visible. It never reloads: see frameHeartbeat.js.
const heartbeat = createFrameHeartbeat(FRAME_STALL_MS);
setInterval(() => {
  if (loopHalted) return;
  if (heartbeat.check(performance.now(), document.hidden) !== 'stalled') return;
  const scheduled = rafId !== null;
  eventLog.record('frames', `none for ${FRAME_STALL_MS / 1000} s while visible (loop ${scheduled ? 'scheduled' : 'not scheduled: restarted'})`);
  if (!scheduled) {
    lastFrameTime = 0;
    simAccumulator = 0;
    rafId = requestAnimationFrame(frameLoop);
  }
}, HEARTBEAT_CHECK_MS);

buildFuelGroup();
hideDockImmediate();
if (recovery.carry) {
  // Coming back from an automatic reload: same scene, same mute choice, fullscreen again on the next touch
  // (the browser does not allow entering fullscreen without one).
  state.setThemeImmediate(recovery.carry.theme);
  syncThemeUI();
  if (recovery.carry.muted) applyMuted(true);
  if (recovery.carry.wantsFullscreen) {
    userWantsFullscreen = true;
    fsAutoRestorePending = true;
  }
}
requestWakeLock();
registerOfflineCache({ window, log: eventLog });
rafId = requestAnimationFrame(frameLoop);

// Diagnostic inspection hook
window.__LIVE_BACKDROP__ = {
  state,
  particles,
  renderer,
  interactions,
  audio,
  getFpsTarget: () => currentTargetFps,
  getQualityTier: () => qualityTier,
  isLowQuality: () => qualityTier > 0,
  isFullscreenRestorePending: () => fsAutoRestorePending,
  eventLog,
  recovery,
  setThemeImmediate: (idx) => {
    state.setThemeImmediate(idx);
    syncThemeUI();
  }
};
