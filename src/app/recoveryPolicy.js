/**
 * Unattended recovery policy for the picture (the audio engine heals itself in-page; see audioSupervisor).
 *
 * Three decisions, all pure functions over a small persisted record:
 * - planBoot: did the previous boots die before becoming stable? Then start lighter.
 * - noteCrashTier: a GPU reset happened at this quality; remember to start lighter next time.
 * - planFatal: the picture cannot continue; reload, with a growing delay, and never give up.
 *
 * Only crash evidence lowers the start quality. A frame-rate dip does not: it is not proof the device
 * cannot run the tier, and persisting it would turn one hiccup into a permanent downgrade.
 *
 * A reload costs the sound until the next touch (browser autoplay rule), so reload is the last resort.
 */

export const RECOVERY_KEY = 'hearth.recovery.v1';
export const CARRY_KEY = 'hearth.carry.v1';

const PENALTY_TTL_MS = 24 * 60 * 60 * 1000;
const UNSTABLE_BOOTS_BEFORE_PENALTY = 2;
const RELOAD_WINDOW_MS = 15 * 60 * 1000;
const RELOAD_DELAYS_MS = [5000, 30000, 120000, 300000];

function freshRecord() {
  return { v: 1, pendingBoots: 0, tierPenalty: 0, penaltyAt: 0, reloads: [] };
}

/** Returns { record, error }. A missing or damaged record yields a fresh one plus the reason. */
export function loadRecovery(storage) {
  if (!storage) return { record: freshRecord(), error: 'no storage' };
  let raw;
  try {
    raw = storage.getItem(RECOVERY_KEY);
  } catch (err) {
    return { record: freshRecord(), error: `read failed: ${(err && err.message) || err}` };
  }
  if (!raw) return { record: freshRecord(), error: '' };
  try {
    const r = JSON.parse(raw);
    const valid = r && r.v === 1
      && Number.isFinite(r.pendingBoots) && Number.isFinite(r.tierPenalty)
      && Number.isFinite(r.penaltyAt) && Array.isArray(r.reloads);
    if (!valid) throw new Error('unexpected shape');
    return { record: r, error: '' };
  } catch (err) {
    return { record: freshRecord(), error: `damaged record: ${(err && err.message) || err}` };
  }
}

/** Returns '' on success, otherwise the reason. */
export function saveRecovery(storage, record) {
  if (!storage) return 'no storage';
  try {
    storage.setItem(RECOVERY_KEY, JSON.stringify(record));
    return '';
  } catch (err) {
    return `save failed: ${(err && err.message) || err}`;
  }
}

/** Call once at startup, before creating the renderer. Mutates and returns the record's boot plan. */
export function planBoot(record, nowMs, maxPenalty) {
  let reason = '';
  if (record.tierPenalty > 0 && nowMs - record.penaltyAt > PENALTY_TTL_MS) {
    record.tierPenalty = 0;
    reason = 'penalty expired';
  }
  if (record.pendingBoots >= UNSTABLE_BOOTS_BEFORE_PENALTY) {
    record.tierPenalty = Math.min(maxPenalty, record.tierPenalty + 1);
    record.penaltyAt = nowMs;
    record.pendingBoots = 0;
    reason = 'previous boots never became stable';
  }
  record.pendingBoots++;
  return { tierPenalty: record.tierPenalty, reason };
}

/** Call once the picture has run long enough to count as a successful boot. */
export function markBootStable(record) {
  record.pendingBoots = 0;
}

/** Call after a GPU reset: tierDelta = tiers below the device's normal starting tier at that moment. */
export function noteCrashTier(record, tierDelta, nowMs, maxPenalty) {
  const next = Math.max(0, Math.min(maxPenalty, tierDelta));
  if (next <= record.tierPenalty) return false;
  record.tierPenalty = next;
  record.penaltyAt = nowMs;
  return true;
}

/** Returns the delay before the reload. Mutates the record (reload history). */
export function planFatal(record, nowMs) {
  record.reloads = record.reloads.filter((t) => nowMs - t < RELOAD_WINDOW_MS);
  const delayMs = RELOAD_DELAYS_MS[Math.min(record.reloads.length, RELOAD_DELAYS_MS.length - 1)];
  record.reloads.push(nowMs);
  return { delayMs };
}

/** What a reload should not lose: the scene on screen, the mute choice, the wish to be fullscreen. */
export function saveCarryOver(session, carry) {
  if (!session) return 'no storage';
  try {
    session.setItem(CARRY_KEY, JSON.stringify({
      theme: carry.theme | 0,
      muted: Boolean(carry.muted),
      wantsFullscreen: Boolean(carry.wantsFullscreen)
    }));
    return '';
  } catch (err) {
    return `save failed: ${(err && err.message) || err}`;
  }
}

/** Reads and removes the carry-over. Returns null when there is none or it is unreadable. */
export function takeCarryOver(session) {
  if (!session) return null;
  try {
    const raw = session.getItem(CARRY_KEY);
    if (!raw) return null;
    session.removeItem(CARRY_KEY);
    const c = JSON.parse(raw);
    if (!c || !Number.isFinite(c.theme)) return null;
    return { theme: ((c.theme % 3) + 3) % 3, muted: Boolean(c.muted), wantsFullscreen: Boolean(c.wantsFullscreen) };
  } catch (_) {
    return null;
  }
}
