import { WebGL2Renderer } from './gl/renderer.js';
import { GameState, THROW_ITEMS } from './game/state.js';
import { ParticleSystem } from './game/particles.js';
import { Overlay2D } from './game/overlay2d.js';
import { InteractionController } from './game/interactions.js';
import { SoundscapeEngine } from './audio/soundscape.js';

/**
 * Hearth — Main Entry
 * - Fixed-timestep simulation (1/60s) decoupled from 3-State Dual-Monitor FPS Governor:
 *     1) Hidden tab -> 0fps sleep + Audio suspend
 *     2) Visible & unfocused (working on Monitor 2) -> 24fps cinema-smooth ambient
 *     3) Focused & active interaction -> 60fps, smoothly stepping to 30fps after 4s idle
 * - Unified pure-icon floating visual dock (auto-hides completely after 2.8s idle)
 */

const FIXED_DT = 1 / 60;
const DOCK_LEAVE_HIDE_MS = 550;
const ACTIVE_FPS_HOLD_MS = 4000;

const glCanvas = document.getElementById('gl-canvas');
const uiCanvas = document.getElementById('overlay-canvas');
const fallbackEl = document.getElementById('fallback-msg');

let renderer;
try {
  renderer = new WebGL2Renderer(glCanvas);
} catch (err) {
  console.error(err);
  fallbackEl.style.display = 'flex';
  throw err;
}

const state = new GameState();
const particles = new ParticleSystem();
const overlay = new Overlay2D(uiCanvas);
const audio = new SoundscapeEngine();

overlay.resize(window.innerWidth, window.innerHeight);

// Proximity-only bottom-edge auto-hide dock (never interrupts main canvas or Monitor-2 mouse travel!)
let lastActivityTime = performance.now();
let pointerOverDock = false;
let pointerInRevealZone = false;
let uiHideTimer = null;

const dockEl = document.getElementById('visual-dock');
const fuelGroupEl = document.getElementById('fuel-group');

function markActive() {
  // Keeps 60fps interactive responsiveness WITHOUT popping up the dock!
  lastActivityTime = performance.now();
}

function showDock() {
  if (uiHideTimer) {
    clearTimeout(uiHideTimer);
    uiHideTimer = null;
  }
  dockEl.classList.remove('hidden');
}

function scheduleDockHide(delayMs = DOCK_LEAVE_HIDE_MS) {
  if (uiHideTimer) clearTimeout(uiHideTimer);
  uiHideTimer = setTimeout(() => {
    if (!pointerOverDock && !pointerInRevealZone) {
      dockEl.classList.add('hidden');
    }
  }, delayMs);
}

// Reveal dock ONLY when cursor approaches the bottom-center trigger zone (like macOS auto-hide dock)
window.addEventListener('pointermove', (e) => {
  const w = Math.max(window.innerWidth, 1);
  const h = Math.max(window.innerHeight, 1);
  const inBottomBand = e.clientY >= h - 92;
  const inCenterSpan = Math.abs(e.clientX - w * 0.5) <= Math.max(300, w * 0.24);
  const nowInZone = inBottomBand && inCenterSpan;

  if (nowInZone) {
    pointerInRevealZone = true;
    // Don't pop dock up if user is actively dragging a roasting stick low near the bottom
    if (state.roast.tool === 'none' || e.clientY >= h - 64) {
      showDock();
    }
  } else if (pointerInRevealZone) {
    pointerInRevealZone = false;
    scheduleDockHide();
  }
}, { passive: true });

// Hide dock immediately when cursor leaves the browser window (e.g. moving to Monitor 2!)
document.addEventListener('mouseleave', () => {
  pointerOverDock = false;
  pointerInRevealZone = false;
  scheduleDockHide(220);
});

window.addEventListener('blur', () => {
  pointerOverDock = false;
  pointerInRevealZone = false;
  dockEl.classList.add('hidden');
});

dockEl.addEventListener('mouseenter', () => {
  pointerOverDock = true;
  showDock();
});
dockEl.addEventListener('mouseleave', () => {
  pointerOverDock = false;
  scheduleDockHide();
});

function updateRoastUI() {
  const tool = state.roast.tool;
  document.getElementById('btn-marshmallow').classList.toggle('active', tool === 'marshmallow');
  document.getElementById('btn-steak').classList.toggle('active', tool === 'steak');
  uiCanvas.style.cursor = tool !== 'none' ? 'none' : 'default';
}

const interactions = new InteractionController(uiCanvas, state, particles, audio, {
  onActivity: markActive,
  onRoastEnd: updateRoastUI,
  onRoastCancel: updateRoastUI
});

// Pure-icon fuel buttons (click OR drag-to-throw)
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

    let downX = 0, downY = 0, dragged = false;
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
      dragged = false;
      const onMove = (me) => {
        if (!dragged && Math.hypot(me.clientX - downX, me.clientY - downY) > 10) {
          dragged = true;
          interactions.beginItemDrag(item.id, me.clientX, me.clientY);
        }
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };
      const onCancel = () => cleanup();
      const onUp = () => {
        cleanup();
        if (!dragged) {
          const rect = btn.getBoundingClientRect();
          const sx = (rect.left + rect.width * 0.5) / Math.max(window.innerWidth, 1);
          const sy = (rect.top + rect.height * 0.5) / Math.max(window.innerHeight, 1);
          interactions.tossItem(item.id, sx, sy);
        }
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
  const isAurora = state.targetTheme === 1;
  const btnTheme = document.getElementById('btn-theme');
  btnTheme.dataset.tip = isAurora ? '切換壁爐' : '切換極光';
  document.getElementById('icon-theme-fire').style.display = isAurora ? 'none' : 'block';
  document.getElementById('icon-theme-aurora').style.display = isAurora ? 'block' : 'none';
  fuelGroupEl.querySelectorAll('[data-aurora-only="true"]').forEach((el) => {
    el.style.display = isAurora ? 'inline-flex' : 'none';
  });
}

// Dock tool bindings (blur buttons after click so Spacebar bellows never re-clicks them)
document.getElementById('btn-theme').addEventListener('click', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  markActive();
  state.targetTheme = state.targetTheme === 0 ? 1 : 0;
  syncThemeUI();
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

document.getElementById('btn-bellows').addEventListener('pointerdown', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  markActive();
  state.bellowsActive = true;
  audio.playBellowsBurst();
});
window.addEventListener('pointerup', () => { state.bellowsActive = false; });

let isMuted = false;
document.getElementById('btn-mute').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  btn.blur();
  isMuted = !isMuted;
  audio.setMuted(isMuted);
  btn.dataset.tip = isMuted ? '開啟音效' : '靜音';
  document.getElementById('icon-sound-on').style.display = isMuted ? 'none' : 'block';
  document.getElementById('icon-sound-off').style.display = isMuted ? 'block' : 'none';
});

const iconFsEnter = document.getElementById('icon-fs-enter');
const iconFsExit = document.getElementById('icon-fs-exit');
const btnFs = document.getElementById('btn-fs');
function syncFullscreenIcon() {
  const inFs = Boolean(document.fullscreenElement);
  iconFsEnter.style.display = inFs ? 'none' : 'block';
  iconFsExit.style.display = inFs ? 'block' : 'none';
  btnFs.dataset.tip = inFs ? '離開全螢幕' : '全螢幕';
}
document.addEventListener('fullscreenchange', syncFullscreenIcon);

btnFs.addEventListener('click', (e) => {
  e.currentTarget.blur();
  audio.ensureInit();
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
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
// 3-State Dual-Monitor FPS Governor + Fixed-Timestep Loop + Auto-Quality Guard
// =========================================================================
let rafId = null;
let lastFrameTime = 0;
let simAccumulator = 0;
let lastUiMeterUpdate = 0;
let currentTargetFps = 30;
let slowFrameSec = 0;
let lowQualityActive = false;

const fireBarFill = document.getElementById('fire-bar-fill');

function computeTargetFps(now) {
  if (document.hidden) return 0;
  if (!document.hasFocus()) return 24;
  const activeInteraction =
    (now - lastActivityTime < ACTIVE_FPS_HOLD_MS) ||
    state.roast.tool !== 'none' ||
    interactions.dragPreview.active ||
    state.bellowsActive ||
    Math.abs(state.targetTheme - state.themeMix) > 0.005;
  return activeInteraction ? 60 : 30;
}

function handleItemLand(itemId, x, y) {
  state.applyItemImpact(itemId);
  audio.playItemImpact(itemId);
  if (itemId === 'oak') {
    particles.spawnSparkBurst(x, y, 28, 1.25, 0, state.chemMix);
  } else if (itemId === 'pinecone') {
    particles.spawnSparkBurst(x, y, 52, 1.55, 0, state.chemMix);
  } else if (itemId === 'paper') {
    particles.spawnAshBurst(x, y, 18);
    particles.spawnSparkBurst(x, y, 12, 0.9, 0, state.chemMix);
  } else if (itemId === 'salt') {
    particles.spawnSparkBurst(x, y, 36, 1.35, 0, 1.0);
  } else if (itemId === 'snowball') {
    particles.spawnSteamBurst(x, y, 24, 0);
  }
}

function frameLoop(now) {
  if (document.hidden) {
    rafId = null;
    return;
  }
  rafId = requestAnimationFrame(frameLoop);

  currentTargetFps = computeTargetFps(now);
  const frameInterval = 1000 / currentTargetFps;
  if (lastFrameTime && (now - lastFrameTime) < (frameInterval - 0.8)) {
    return;
  }

  const rawDt = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 0.1) : FIXED_DT;
  lastFrameTime = now;

  simAccumulator += rawDt;
  const aspect = Math.max(window.innerWidth, 1) / Math.max(window.innerHeight, 1);
  let steps = 0;
  while (simAccumulator >= FIXED_DT && steps < 6) {
    state.step(FIXED_DT);
    particles.step(FIXED_DT, state, handleItemLand, aspect);
    simAccumulator -= FIXED_DT;
    steps++;
  }
  audio.update(rawDt, state);

  const t0 = performance.now();
  renderer.render({
    time: state.time,
    fire: state.fire,
    flare: state.flare,
    emberBoost: state.emberBoost,
    windGust: state.windGust,
    themeMix: state.themeMix,
    parallaxX: state.parallaxX,
    parallaxY: state.parallaxY,
    flameTint: state.flameTint,
    flameChemMix: state.chemMix,
    auroraSubstorm: state.auroraSubstorm
  });
  overlay.render(state, particles, interactions.dragPreview);
  const renderMs = performance.now() - t0;

  if (!lowQualityActive && renderMs > 16.0) {
    slowFrameSec += rawDt;
    if (slowFrameSec >= 2.0) {
      lowQualityActive = true;
      renderer.setQualityTier(true);
    }
  } else {
    slowFrameSec = Math.max(0, slowFrameSec - rawDt * 0.5);
  }

  if (now - lastUiMeterUpdate > 160) {
    lastUiMeterUpdate = now;
    fireBarFill.style.width = `${Math.round(state.fire * 100)}%`;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    audio.suspend();
  } else {
    lastFrameTime = 0;
    simAccumulator = 0;
    audio.resume();
    if (rafId === null) rafId = requestAnimationFrame(frameLoop);
  }
});

buildFuelGroup();
// Start completely hidden for pure unobstructed wallpaper immersion!
dockEl.classList.add('hidden');
rafId = requestAnimationFrame(frameLoop);

// Diagnostic inspection hook
window.__LIVE_BACKDROP__ = {
  state,
  particles,
  renderer,
  interactions,
  getFpsTarget: () => currentTargetFps,
  isLowQuality: () => lowQualityActive,
  setThemeImmediate: (idx) => {
    state.targetTheme = idx;
    state.themeMix = idx;
    syncThemeUI();
  }
};
