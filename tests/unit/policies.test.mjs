import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventLog, formatEventLog } from '../../src/diag/eventLog.js';
import { shouldRestoreFullscreen } from '../../src/ui/fullscreenPolicy.js';
import {
  RECOVERY_KEY, loadRecovery, saveRecovery, planBoot, markBootStable, noteCrashTier, planFatal,
  saveCarryOver, takeCarryOver
} from '../../src/app/recoveryPolicy.js';

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    map
  };
}
const brokenStorage = {
  getItem: () => { throw new Error('denied'); },
  setItem: () => { throw new Error('quota'); },
  removeItem: () => { throw new Error('denied'); }
};

// ---------- event log ----------

test('event log: survives a reload, keeps order, folds repeats, respects capacity', () => {
  const storage = fakeStorage();
  let now = 1000;
  const a = createEventLog({ storage, wallClock: () => now, capacity: 5, saveEveryMs: 0 });
  a.record('fullscreen', 'entered');
  now = 2000; a.record('audio', 'resume refused');
  now = 3000; a.record('audio', 'resume refused');
  now = 4000; a.record('audio', 'resume refused');
  now = 5000; a.record('fullscreen', 'left');

  const b = createEventLog({ storage, wallClock: () => now, capacity: 5, saveEveryMs: 0 });
  const e = b.entries();
  assert.equal(e.length, 3);
  assert.deepEqual(e.map((x) => x.type), ['fullscreen', 'audio', 'fullscreen']);
  assert.equal(e[1].n, 3);
  assert.equal(e[1].t, 2000);
  assert.equal(e[1].t2, 4000);
  assert.equal(b.persistError(), '');

  for (let i = 0; i < 20; i++) { now += 1; b.record('tick', i); }
  assert.equal(b.entries().length, 5);
  assert.equal(b.entries()[4].detail, '19');
  assert.equal(formatEventLog(b.entries(), 2).length, 2);
});

test('event log: broken or damaged storage never throws, and says why it is not persisting', () => {
  const broken = createEventLog({ storage: brokenStorage, wallClock: () => 1 });
  broken.record('x', 'y');
  assert.equal(broken.entries().length, 1);
  assert.match(broken.persistError(), /failed/);

  const damaged = createEventLog({ storage: fakeStorage({ 'hearth.eventLog.v1': '{"not":"an array"}' }), wallClock: () => 1 });
  assert.equal(damaged.entries().length, 0);
  assert.match(damaged.persistError(), /load failed/);

  const none = createEventLog({ storage: null, wallClock: () => 1 });
  none.record('x');
  assert.equal(none.persistError(), 'no storage');
});

test('event log: a repeating cycle folds instead of pushing older entries out', () => {
  let now = 0;
  const log = createEventLog({ storage: fakeStorage(), wallClock: () => now, capacity: 10, saveEveryMs: 0 });
  log.record('boot', 'the entry worth keeping');
  for (let i = 0; i < 300; i++) {
    now += 1000;
    log.record('audio', 'rebuild (clock-stalled) ok');
    log.record('audio', 'state running');
    log.record('audio', 'clock stalled: suspend/resume kick');
  }
  const e = log.entries();
  assert.equal(e.length, 4);
  assert.equal(e[0].detail, 'the entry worth keeping');
  assert.equal(e[1].n, 300);
});

test('event log: an event storm writes to storage at most once per interval, and flush() saves the rest', () => {
  let now = 10000;
  let writes = 0;
  const base = fakeStorage();
  const storage = { getItem: base.getItem, setItem: (k, v) => { writes++; base.setItem(k, v); } };
  const deferred = [];
  const log = createEventLog({ storage, wallClock: () => now, saveEveryMs: 2000, defer: (fn, ms) => deferred.push({ fn, ms }) });
  for (let i = 0; i < 600; i++) { now += 16; log.record('error', 'x is not defined @main.js:1 #' + (i % 50)); }
  assert.equal(writes, 1, 'first event is saved at once, the rest wait');
  assert.equal(deferred.length, 1, 'one timer, not one per event');
  log.flush();
  assert.equal(writes, 2);
  assert.equal(JSON.parse(base.getItem('hearth.eventLog.v1')).length, log.entries().length);
  deferred[0].fn();
  assert.equal(writes, 2, 'the timer has nothing left to do after a flush');
});

test('event log: damaged entries in storage are dropped on load, the rest is kept', () => {
  const stored = JSON.stringify([null, { t: 1, type: 'a', detail: 'ok' }, { type: 5 }, 'text']);
  const log = createEventLog({ storage: fakeStorage({ 'hearth.eventLog.v1': stored }), wallClock: () => 2, saveEveryMs: 0 });
  assert.equal(log.entries().length, 1);
  assert.match(log.persistError(), /dropped 3 damaged/);
  log.record('b', 'still works');
  assert.equal(log.entries().length, 2);
});

// ---------- fullscreen ----------

test('fullscreen exit on a touch display is always restored, however recent the last touch', () => {
  assert.equal(shouldRestoreFullscreen({ isTouchSession: true, msSinceInput: 50 }), true);
  assert.equal(shouldRestoreFullscreen({ isTouchSession: true, msSinceInput: 3600000 }), true);
});

test('fullscreen exit with mouse/keyboard: recent input means the user pressed Esc', () => {
  assert.equal(shouldRestoreFullscreen({ isTouchSession: false, msSinceInput: 500 }), false);
  assert.equal(shouldRestoreFullscreen({ isTouchSession: false, msSinceInput: 60000 }), true);
});

// ---------- boot / crash / reload policy ----------

test('boot: stable boots never earn a penalty', () => {
  const { record } = loadRecovery(fakeStorage());
  for (let i = 0; i < 10; i++) {
    assert.equal(planBoot(record, i * 1000, 4).tierPenalty, 0);
    markBootStable(record);
  }
});

test('boot: two boots in a row that never became stable start the third one lighter', () => {
  const storage = fakeStorage();
  let { record } = loadRecovery(storage);
  assert.equal(planBoot(record, 0, 4).tierPenalty, 0);
  saveRecovery(storage, record); // boot 1 dies
  ({ record } = loadRecovery(storage));
  assert.equal(planBoot(record, 1000, 4).tierPenalty, 0);
  saveRecovery(storage, record); // boot 2 dies
  ({ record } = loadRecovery(storage));
  const third = planBoot(record, 2000, 4);
  assert.equal(third.tierPenalty, 1);
  assert.match(third.reason, /never became stable/);
});

test('boot: penalty is capped and expires after a day', () => {
  const { record } = loadRecovery(fakeStorage());
  for (let i = 0; i < 40; i++) planBoot(record, i, 2);
  assert.equal(record.tierPenalty, 2);
  markBootStable(record);
  const later = planBoot(record, record.penaltyAt + 25 * 3600 * 1000, 2);
  assert.equal(later.tierPenalty, 0);
});

test('crash tier: only raises the penalty, clamps to the range', () => {
  const { record } = loadRecovery(fakeStorage());
  assert.equal(noteCrashTier(record, 1, 100, 4), true);
  assert.equal(noteCrashTier(record, 1, 200, 4), false);
  assert.equal(noteCrashTier(record, 0, 300, 4), false);
  assert.equal(noteCrashTier(record, 9, 400, 4), true);
  assert.equal(record.tierPenalty, 4);
});

test('fatal: reload delay grows with repeated failures and relaxes once they stop', () => {
  const { record } = loadRecovery(fakeStorage());
  let now = 0;
  const delays = [];
  for (let i = 0; i < 6; i++) { const d = planFatal(record, now).delayMs; delays.push(d); now += d + 1000; }
  assert.deepEqual(delays.slice(0, 4), [5000, 30000, 120000, 300000]);
  assert.equal(delays[5], 300000, 'never gives up, never faster than every 5 min');
  assert.equal(planFatal(record, now + 60 * 60 * 1000).delayMs, 5000, 'an hour of quiet resets the delay');
});

test('recovery record: damaged or unreadable storage yields a fresh record and a reason', () => {
  const damaged = loadRecovery(fakeStorage({ [RECOVERY_KEY]: '{"v":1,"pendingBoots":"many"}' }));
  assert.equal(damaged.record.pendingBoots, 0);
  assert.match(damaged.error, /damaged/);
  const unreadable = loadRecovery(brokenStorage);
  assert.equal(unreadable.record.tierPenalty, 0);
  assert.match(unreadable.error, /read failed/);
  assert.match(saveRecovery(brokenStorage, unreadable.record), /save failed/);
  assert.equal(saveRecovery(fakeStorage(), unreadable.record), '');
});

test('carry-over: read once, then gone; absent or damaged gives null', () => {
  const session = fakeStorage();
  assert.equal(takeCarryOver(session), null);
  assert.equal(saveCarryOver(session, { theme: 2, muted: true, wantsFullscreen: true }), '');
  assert.deepEqual(takeCarryOver(session), { theme: 2, muted: true, wantsFullscreen: true });
  assert.equal(takeCarryOver(session), null);
  assert.equal(takeCarryOver(fakeStorage({ 'hearth.carry.v1': 'not json' })), null);
  assert.equal(takeCarryOver(brokenStorage), null);
});

test('event log: a backward clock step does not postpone the save beyond one interval', () => {
  let now = 1000000;
  const deferred = [];
  const log = createEventLog({ storage: fakeStorage(), wallClock: () => now, saveEveryMs: 2000, defer: (fn, ms) => deferred.push(ms) });
  log.record('a', '1');
  now -= 3600000;
  log.record('a', '2');
  assert.equal(deferred.length, 1);
  assert.ok(deferred[0] <= 2000, `waits ${deferred[0]} ms`);
});
