import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameHeartbeat } from '../../src/app/frameHeartbeat.js';
import { shouldUseOfflineCache } from '../../src/app/offlineCache.js';
import { openStorage } from '../../src/app/safeStorage.js';

test('heartbeat: steady frames are ok; a stall is reported once, then stays "still-stalled"', () => {
  const hb = createFrameHeartbeat(15000);
  for (let t = 0; t <= 60000; t += 33) hb.beat(t);
  assert.equal(hb.check(60500, false), 'ok');
  assert.equal(hb.check(74000, false), 'ok');
  assert.equal(hb.check(76000, false), 'stalled');
  assert.equal(hb.check(81000, false), 'still-stalled');
  hb.beat(81500);
  assert.equal(hb.check(82000, false), 'ok');
});

test('heartbeat: hidden time never counts, and nothing is reported before the first check', () => {
  const hb = createFrameHeartbeat(15000);
  assert.equal(hb.check(100000, false), 'ok', 'no beat yet: the clock starts here');
  hb.beat(100100);
  for (let t = 101000; t < 900000; t += 5000) assert.equal(hb.check(t, true), 'ok');
  assert.equal(hb.check(905000, false), 'ok', 'just became visible');
  assert.equal(hb.check(921000, false), 'stalled');
});

test('offline cache: on for https, opt-in on localhost, off elsewhere', () => {
  const at = (href) => { const u = new URL(href); return { protocol: u.protocol, hostname: u.hostname, search: u.search }; };
  assert.equal(shouldUseOfflineCache(at('https://example.github.io/hearth/')), true);
  assert.equal(shouldUseOfflineCache(at('http://localhost:8000/?sw=1')), true);
  assert.equal(shouldUseOfflineCache(at('http://127.0.0.1:8000/?debug=1&sw=1')), true);
  assert.equal(shouldUseOfflineCache(at('http://localhost:8000/')), false);
  assert.equal(shouldUseOfflineCache(at('http://localhost:8000/?sw=10')), false);
  assert.equal(shouldUseOfflineCache(at('http://192.168.1.20/?sw=1')), false);
  assert.equal(shouldUseOfflineCache(at('file:///D:/hearth/standalone.html?sw=1')), false);
});

test('storage access: a throwing getter or a missing store gives null and a reason', () => {
  const store = { getItem() {}, setItem() {} };
  assert.equal(openStorage({ localStorage: store }, 'localStorage').storage, store);
  assert.match(openStorage({}, 'localStorage').error, /missing/);
  const blocked = {};
  Object.defineProperty(blocked, 'localStorage', { get() { throw new Error('SecurityError'); } });
  const r = openStorage(blocked, 'localStorage');
  assert.equal(r.storage, null);
  assert.match(r.error, /blocked: SecurityError/);
});
