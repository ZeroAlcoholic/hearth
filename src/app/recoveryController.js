import { loadRecovery, saveRecovery, planBoot, markBootStable, noteCrashTier, planFatal, saveCarryOver, takeCarryOver } from './recoveryPolicy.js';
import { openStorage } from './safeStorage.js';

/**
 * Carries out the recovery policy: storage, timers and the reload itself. Decisions live in
 * recoveryPolicy.js; this file only executes them and writes what it did to the event log.
 *
 * ?noreload=1 keeps a failed page on screen (for reading the error on the device).
 */

const STABLE_FRAMES = 300;
const OFFLINE_RECHECK_MS = 30000;
const REACH_TIMEOUT_MS = 8000;
// Without working storage the reload history is lost on every reload, so the growing delay cannot work.
const RELOAD_DELAY_WITHOUT_HISTORY_MS = 120000;

export function createRecoveryController(env) {
  const win = env.window;
  const log = env.log;
  const maxPenalty = env.maxPenalty;

  const local = openStorage(win, 'localStorage');
  const session = openStorage(win, 'sessionStorage');

  const loaded = loadRecovery(local.storage);
  if (loaded.error) log.record('recovery', loaded.error);
  const record = loaded.record;

  const persist = () => {
    const err = saveRecovery(local.storage, record);
    if (err) log.record('recovery', err);
    return err;
  };

  const boot = planBoot(record, Date.now(), maxPenalty);
  // A page started in the background draws nothing, and the system may kill it there without notice.
  // That is not a failed boot.
  if (win.document.hidden) markBootStable(record);
  persist();
  if (boot.tierPenalty > 0 || boot.reason) {
    log.record('boot', `start ${boot.tierPenalty} tier(s) lighter${boot.reason ? ` (${boot.reason})` : ''}`);
  }

  const carry = takeCarryOver(session.storage);
  if (carry) log.record('boot', `after auto-reload: theme ${carry.theme}${carry.muted ? ', muted' : ''}`);

  let noReload = false;
  try {
    noReload = new URLSearchParams(win.location.search).get('noreload') === '1';
  } catch (err) {
    log.record('recovery', `cannot read URL options: ${(err && err.message) || err}`);
  }

  let frames = 0;
  let stable = false;
  let faulted = false;
  let reloadPlanned = false;

  function reloadNow() {
    log.flush();
    win.location.reload();
  }

  function reloadWhenReachable() {
    // If the page cannot be fetched, a reload would replace it with the browser's error page, and
    // nothing could retry from there. So fetch it first (this goes through the offline copy when one
    // exists) and stay on the current page while that fails.
    if (win.location.protocol === 'file:') {
      reloadNow();
      return;
    }
    const abort = new win.AbortController();
    const timer = win.setTimeout(() => abort.abort(), REACH_TIMEOUT_MS);
    win.fetch(win.location.href, { cache: 'no-store', signal: abort.signal }).then((res) => {
      win.clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      reloadNow();
    }).catch((err) => {
      win.clearTimeout(timer);
      log.record('recovery', `reload postponed, page not reachable: ${(err && err.message) || err}`);
      win.setTimeout(reloadWhenReachable, OFFLINE_RECHECK_MS);
    });
  }

  return {
    tierPenalty: boot.tierPenalty,
    carry,
    noReload,

    /** Call once per rendered frame. */
    noteFrame() {
      if (stable) return;
      if (++frames < STABLE_FRAMES) return;
      stable = true;
      markBootStable(record);
      persist();
    },

    /** A GPU reset happened; tierDelta = how many tiers below the device's normal start to begin next time. */
    noteCrash(tierDelta) {
      faulted = true;
      if (noteCrashTier(record, tierDelta, Date.now(), maxPenalty)) {
        persist();
        log.record('recovery', `next start ${record.tierPenalty} tier(s) lighter (GPU reset)`);
      }
    },

    /** The page is closing or going to the background normally: a short visit is not a failed boot. */
    noteCleanExit() {
      if (stable || faulted || reloadPlanned) return;
      markBootStable(record);
      persist();
    },

    /**
     * The picture cannot continue. Returns { delayMs } when a reload is scheduled, or null when
     * ?noreload=1 holds the page.
     */
    scheduleReload(reason, carryState) {
      faulted = true;
      if (reloadPlanned) return null;
      if (noReload) {
        log.record('fatal', `${reason}; no reload (?noreload=1)`);
        return null;
      }
      reloadPlanned = true;
      const plan = planFatal(record, Date.now());
      if (persist()) plan.delayMs = Math.max(plan.delayMs, RELOAD_DELAY_WITHOUT_HISTORY_MS);
      const carryErr = saveCarryOver(session.storage, carryState);
      log.record('fatal', `${reason}; reload in ${Math.round(plan.delayMs / 1000)} s${carryErr ? ` (state not carried: ${carryErr})` : ''}`);
      win.setTimeout(reloadWhenReachable, plan.delayMs);
      return plan;
    }
  };
}
