/**
 * Field event log: a small ring buffer of lifecycle events that survives reloads and power cycles.
 * It records always (not only with ?debug=1), so one visit to ?debug=1 shows what happened since the
 * last visit.
 *
 * Two guards keep a fault loop from destroying the log or the device's flash storage:
 * - An event equal to one of the last few entries is folded into that entry (count + last time), so a
 *   repeating cycle ("released, acquired, released, ...") cannot push the informative entries out.
 * - Writes to storage are spaced out. An error thrown every frame would otherwise rewrite the whole
 *   log sixty times a second. Call flush() when the page is about to go away.
 */

export const EVENT_LOG_KEY = 'hearth.eventLog.v1';

const FOLD_LOOKBACK = 4;

export function createEventLog(opts) {
  const storage = opts.storage || null;
  const key = opts.key || EVENT_LOG_KEY;
  const capacity = opts.capacity || 160;
  const wallClock = opts.wallClock;
  const saveEveryMs = opts.saveEveryMs === undefined ? 2000 : opts.saveEveryMs;
  const defer = opts.defer || ((fn, ms) => setTimeout(fn, ms));

  let entries = [];
  // Empty string = persistence works. Otherwise the reason, shown in the debug HUD.
  let persistError = '';
  let lastSaveMs = -Infinity;
  let savePending = false;

  if (!storage) {
    persistError = 'no storage';
  } else {
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error('stored log is not an array');
        const valid = parsed.filter((e) => e && typeof e.type === 'string' && typeof e.detail === 'string' && Number.isFinite(e.t));
        if (valid.length !== parsed.length) persistError = `load: dropped ${parsed.length - valid.length} damaged entries`;
        entries = valid.slice(-capacity);
      }
    } catch (err) {
      persistError = `load failed: ${(err && err.message) || err}`;
      entries = [];
    }
  }

  function saveNow() {
    savePending = false;
    if (!storage) return;
    lastSaveMs = wallClock();
    try {
      storage.setItem(key, JSON.stringify(entries));
      if (persistError.indexOf('save failed') === 0) persistError = '';
    } catch (err) {
      persistError = `save failed: ${(err && err.message) || err}`;
    }
  }

  function persist() {
    if (!storage || savePending) return;
    // Capped: if the system clock steps backwards the difference turns large, and the save must not wait for it.
    const wait = Math.min(saveEveryMs, saveEveryMs - (wallClock() - lastSaveMs));
    if (wait <= 0) {
      saveNow();
      return;
    }
    savePending = true;
    defer(() => { if (savePending) saveNow(); }, wait);
  }

  function record(type, detail) {
    const text = detail === undefined || detail === null ? '' : String(detail).slice(0, 160);
    const t = wallClock();
    let same = null;
    for (let i = entries.length - 1; i >= 0 && i >= entries.length - FOLD_LOOKBACK; i--) {
      if (entries[i].type === type && entries[i].detail === text) {
        same = entries[i];
        break;
      }
    }
    if (same) {
      same.n = (same.n || 1) + 1;
      same.t2 = t;
    } else {
      entries.push({ t, type, detail: text });
      if (entries.length > capacity) entries = entries.slice(-capacity);
    }
    persist();
  }

  function clear() {
    entries = [];
    saveNow();
  }

  return {
    record,
    clear,
    /** Writes anything not yet saved. Call when the page is hidden, closed or about to reload. */
    flush: () => { if (savePending) saveNow(); },
    entries: () => entries.slice(),
    persistError: () => persistError
  };
}

function two(n) {
  return n < 10 ? `0${n}` : String(n);
}

/** One line per entry, in order of first occurrence: "MM-DD HH:MM:SS type detail (xN until HH:MM:SS)". */
export function formatEventLog(entries, maxLines) {
  const stamp = (ms, withDate) => {
    const d = new Date(ms);
    const time = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
    return withDate ? `${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}` : time;
  };
  return entries.slice(-maxLines).map((e) => {
    const repeat = e.n ? ` (x${e.n} until ${stamp(e.t2, false)})` : '';
    return `${stamp(e.t, true)} ${e.type}${e.detail ? ` ${e.detail}` : ''}${repeat}`;
  });
}
