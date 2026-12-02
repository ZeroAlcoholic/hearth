import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioSupervisor } from '../../src/audio/audioSupervisor.js';

/** Drives a supervisor through simulated time. `world(t)` returns the observation fields for time t. */
function run(sup, world, fromMs, toMs, stepMs = 500) {
  const actions = [];
  for (let t = fromMs; t <= toMs; t += stepMs) {
    const d = sup.observe(Object.assign({ nowMs: t, hidden: false, hasContext: true, state: 'running', peak: 0.05, muted: false }, world(t)), false);
    if (d.action !== 'none') actions.push({ t, action: d.action, reason: d.reason });
    if (d.action === 'rebuild') sup.noteRebuild(t);
  }
  return actions;
}

const healthyClock = (t) => ({ audioTime: t / 1000 });
const frozenClock = () => ({ audioTime: 1.0 });

test('healthy context: no action, ever', () => {
  const sup = new AudioSupervisor();
  assert.deepEqual(run(sup, healthyClock, 0, 120000), []);
  assert.equal(sup.clockHealthy, true);
});

test('frozen clock: one soft kick first, then a rebuild', () => {
  const sup = new AudioSupervisor();
  const actions = run(sup, frozenClock, 0, 7000);
  assert.equal(actions[0].action, 'kick');
  assert.equal(actions[1].action, 'rebuild');
  assert.equal(actions[1].reason, 'clock-stalled');
  assert.ok(actions[1].t - actions[0].t >= 2500, 'the kick gets a full window before the rebuild');
});

test('frozen clock stops one-shots quickly, and a brief hiccup triggers nothing', () => {
  const sup = new AudioSupervisor();
  run(sup, healthyClock, 0, 2000);
  // 1 s hiccup: below the kick threshold.
  const hiccup = run(sup, () => ({ audioTime: 2.0 }), 2500, 3500);
  assert.deepEqual(hiccup, []);
  assert.equal(sup.clockHealthy, false, 'one-shots are held back during the hiccup');
  run(sup, healthyClock, 4000, 5000);
  assert.equal(sup.clockHealthy, true);
});

test('sink that stays dead: rebuild gaps grow up to one per minute (no rebuild storm)', () => {
  const sup = new AudioSupervisor();
  const rebuilds = run(sup, frozenClock, 0, 10 * 60 * 1000).filter((a) => a.action === 'rebuild').map((a) => a.t);
  const gaps = rebuilds.slice(1).map((t, i) => t - rebuilds[i]);
  assert.ok(rebuilds.length >= 5);
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] >= gaps[i - 1], `gap ${i} must not shrink: ${gaps}`);
  assert.ok(gaps[gaps.length - 1] >= 60000, `settles at >= 60 s, got ${gaps[gaps.length - 1]}`);
  assert.ok(rebuilds.length <= 16, `at most ~1/min over 10 min, got ${rebuilds.length}`);
});

test('backoff resets after the context has been healthy for a while', () => {
  const sup = new AudioSupervisor();
  run(sup, frozenClock, 0, 60000);
  const before = sup.rebuildCount;
  run(sup, (t) => ({ audioTime: 100 + t / 1000 }), 60500, 60500 + 40000);
  // A new stall after recovery starts from the short gaps again. Without the reset the second
  // rebuild would wait the full 60 s.
  const again = run(sup, () => ({ audioTime: 500 }), 101000, 125000).filter((a) => a.action === 'rebuild').map((a) => a.t);
  assert.ok(again.length >= 2, `two rebuilds within 24 s, got ${again.length}`);
  assert.ok(again[1] - again[0] < 10000, `second rebuild follows quickly: ${again[1] - again[0]} ms`);
  assert.ok(sup.rebuildCount > before);
});

test('muted context is still watched: a clock that dies while muted is rebuilt while muted', () => {
  const sup = new AudioSupervisor();
  const actions = run(sup, () => ({ audioTime: 1.0, muted: true, peak: 0 }), 0, 8000);
  assert.ok(actions.some((a) => a.action === 'rebuild'));
});

test('silence: rebuilt when unmuted and silent, never because of silence while muted', () => {
  const silent = new AudioSupervisor();
  const a = run(silent, (t) => ({ audioTime: t / 1000, peak: 0 }), 0, 9000);
  assert.equal(a[0].action, 'rebuild');
  assert.equal(a[0].reason, 'output-silent');
  assert.ok(a[0].t >= 6000);

  const muted = new AudioSupervisor();
  assert.deepEqual(run(muted, (t) => ({ audioTime: t / 1000, peak: 0, muted: true }), 0, 60000), []);

  const unmeasurable = new AudioSupervisor();
  assert.deepEqual(run(unmeasurable, (t) => ({ audioTime: t / 1000, peak: null }), 0, 60000), []);
});

test('NaN output is rebuilt at once, also while muted', () => {
  const sup = new AudioSupervisor();
  const a = run(sup, (t) => ({ audioTime: t / 1000, peak: NaN, muted: true }), 0, 1000);
  assert.equal(a[0].action, 'rebuild');
  assert.equal(a[0].reason, 'output-nan');
  assert.equal(a[0].t, 0);
});

test('fast check after unmute: a dead context is rebuilt within a second, a live one is left alone', () => {
  const dead = new AudioSupervisor();
  run(dead, healthyClock, 0, 1000);
  dead.requestFastCheck();
  const a = run(dead, () => ({ audioTime: 1.0 }), 1100, 2100, 100);
  assert.equal(a[0].action, 'rebuild', 'no kick in fast mode');
  assert.ok(a[0].t - 1000 <= 1000, `decided in ${a[0].t - 1000} ms`);

  const alive = new AudioSupervisor();
  run(alive, healthyClock, 0, 1000);
  alive.requestFastCheck();
  assert.deepEqual(run(alive, healthyClock, 1100, 5000, 100), []);
});

test('suspended context: resume is retried at a bounded rate, a forced call resumes immediately', () => {
  const sup = new AudioSupervisor();
  const actions = run(sup, () => ({ state: 'suspended', audioTime: 0 }), 0, 10000);
  assert.ok(actions.every((a) => a.action === 'resume'));
  assert.ok(actions.length >= 4 && actions.length <= 6, `~1 per 2 s, got ${actions.length}`);
  // A gesture between two timer attempts resumes at once instead of waiting for the next slot.
  const fresh = new AudioSupervisor();
  const obs = (t) => ({ nowMs: t, hidden: false, hasContext: true, state: 'suspended', audioTime: 0, peak: null, muted: false });
  assert.equal(fresh.observe(obs(0), false).action, 'resume');
  assert.equal(fresh.observe(obs(300), false).action, 'none');
  assert.equal(fresh.observe(obs(600), true).action, 'resume');
});

test('hidden page: nothing happens, and the hidden time does not count as a stall afterwards', () => {
  const sup = new AudioSupervisor();
  run(sup, healthyClock, 0, 1000);
  assert.deepEqual(run(sup, () => ({ hidden: true, audioTime: 1.0 }), 1500, 600000), []);
  const after = run(sup, () => ({ audioTime: 1.0 }), 600500, 602000);
  assert.deepEqual(after, [], 'no action within the first 2 s after becoming visible');
});

test('refused context: retried with backoff; a user gesture retries at once but not in a tight loop', () => {
  const sup = new AudioSupervisor();
  const noCtx = () => ({ hasContext: false, state: 'closed', audioTime: 0, peak: null });
  const rebuilds = run(sup, noCtx, 0, 5 * 60 * 1000).map((a) => a.t);
  const gaps = rebuilds.slice(1).map((t, i) => t - rebuilds[i]);
  assert.ok(gaps[gaps.length - 1] >= 60000);

  const t = 5 * 60 * 1000 + 5000; // inside the 60 s backoff window
  const obs = Object.assign({ nowMs: t, hidden: false, muted: false }, noCtx());
  assert.equal(sup.observe(obs, false).action, 'none', 'timer tick respects the backoff');
  assert.equal(sup.observe(obs, true).action, 'rebuild', 'a gesture retries now');
  sup.noteRebuild(t);
  assert.equal(sup.observe(Object.assign({}, obs, { nowMs: t + 200 }), true).action, 'none', 'second gesture 200 ms later does not');
});

test('page frozen for an hour (timers stopped, state still "running"): no kick and no rebuild on wake-up', () => {
  const stillClock = new AudioSupervisor();
  run(stillClock, healthyClock, 0, 5000);
  // First observation after the freeze: the clock value has not moved yet.
  assert.deepEqual(run(stillClock, () => ({ audioTime: 5.0 }), 3600000, 3600000), []);
  // It then runs normally.
  assert.deepEqual(run(stillClock, (t) => ({ audioTime: 5.0 + (t - 3600000) / 1000 }), 3600500, 3610000), []);

  const silentFirst = new AudioSupervisor();
  run(silentFirst, healthyClock, 0, 5000);
  assert.deepEqual(run(silentFirst, (t) => ({ audioTime: t / 1000, peak: 0 }), 3600000, 3600000), [], 'one silent reading after a freeze is not 6 s of silence');

  // Two-sided: a clock that stays dead after the wake-up is still repaired.
  const reallyDead = new AudioSupervisor();
  run(reallyDead, healthyClock, 0, 5000);
  const a = run(reallyDead, () => ({ audioTime: 5.0 }), 3600000, 3608000);
  assert.ok(a.some((x) => x.action === 'rebuild'));
});

test('context stuck in "suspended": timer ticks only resume; a touch after 5 s rebuilds, an early touch only resumes', () => {
  const suspended = (t) => ({ nowMs: t, hidden: false, hasContext: true, state: 'suspended', audioTime: 0, peak: null, muted: false });
  const sup = new AudioSupervisor();
  const unattended = run(sup, () => ({ state: 'suspended', audioTime: 0 }), 0, 120000);
  assert.ok(unattended.every((a) => a.action === 'resume'), 'no unattended rebuild: a new context would start suspended too');

  const early = new AudioSupervisor();
  early.observe(suspended(0), false);
  assert.equal(early.observe(suspended(2000), true).action, 'resume');

  const late = new AudioSupervisor();
  for (let t = 0; t <= 6000; t += 500) late.observe(suspended(t), false);
  const d = late.observe(suspended(6100), true);
  assert.equal(d.action, 'rebuild');
  assert.equal(d.reason, 'stuck-suspended');
});
