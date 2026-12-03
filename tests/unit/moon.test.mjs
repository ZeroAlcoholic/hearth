import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOON, FIRE, anchorDefines } from '../../src/game/sceneAnchors.js';
import { isMoonHit, moonCenterPx, moonHitRadiusPx, createTapRecognizer, TAP_MAX_MS, TAP_MAX_MOVE_PX } from '../../src/game/moonHotspot.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

test('moon hit zone: the whole disc and a generous margin count, not just the lit arc', () => {
  const W = 3840;
  const H = 2160;
  const c = moonCenterPx(W, H, null);
  assert.equal(Math.round(c.x), Math.round(MOON.x * W));
  assert.equal(Math.round(c.y), Math.round((1 - MOON.y) * H));
  const r = moonHitRadiusPx(H);
  assert.ok(r >= 120, `on a 4K wall display the zone is at least 120 px in radius, got ${r}`);
  assert.equal(isMoonHit(c.x, c.y, W, H, null), true, 'dark centre of the disc');
  assert.equal(isMoonHit(c.x - r * 0.95, c.y, W, H, null), true, 'far side from the lit arc');
  assert.equal(isMoonHit(c.x, c.y + r * 0.95, W, H, null), true);
  assert.equal(isMoonHit(c.x + r * 1.05, c.y, W, H, null), false, 'just outside');
  assert.equal(isMoonHit(W * 0.5, H * 0.8, W, H, null), false, 'the fire is not the moon');
});

test('moon hit zone: never smaller than 48 px, and it follows the parallax shift', () => {
  assert.equal(moonHitRadiusPx(400), 48);
  const a = moonCenterPx(1000, 1000, { x: 0, y: 0 });
  const b = moonCenterPx(1000, 1000, { x: 1, y: -1 });
  // The shader samples the backdrop at uv + parallax * 0.011, so the picture moves the other way:
  // positive parallax x moves the moon left; negative parallax y (uv is bottom-up) moves it up the screen.
  assert.ok(Math.abs((a.x - b.x) - 11) < 0.5, `moon moves left by 1.1%: ${a.x - b.x}`);
  assert.ok(Math.abs((a.y - b.y) - 11) < 0.5, `moon moves up by 1.1%: ${a.y - b.y}`);
});

test('tap recognizer: a short still press is a tap', () => {
  const tap = createTapRecognizer();
  tap.down(1, 100, 100, 0);
  tap.move(1, 104, 103);
  assert.equal(tap.up(1, 105, 102, 200), true);
});

test('tap recognizer: drags, long presses, other pointers and cancelled presses are not taps', () => {
  const tap = createTapRecognizer();

  tap.down(1, 100, 100, 0);
  tap.move(1, 100 + TAP_MAX_MOVE_PX + 5, 100);
  tap.move(1, 100, 100);
  assert.equal(tap.up(1, 100, 100, 100), false, 'moved away and came back');

  tap.down(1, 100, 100, 0);
  assert.equal(tap.up(1, 100, 100, TAP_MAX_MS + 1), false, 'long press');

  tap.down(1, 100, 100, 0);
  assert.equal(tap.up(1, 100 + TAP_MAX_MOVE_PX + 1, 100, 100), false, 'released somewhere else');

  tap.down(1, 100, 100, 0);
  assert.equal(tap.up(2, 100, 100, 100), false, 'another pointer');

  tap.down(1, 100, 100, 0);
  tap.down(2, 300, 300, 50);
  assert.equal(tap.up(1, 100, 100, 100), false, 'two fingers');

  tap.down(1, 100, 100, 0);
  tap.cancel();
  assert.equal(tap.up(1, 100, 100, 100), false, 'cancelled by the browser');

  assert.equal(tap.up(1, 100, 100, 100), false, 'release without a press');
});

test('scene anchors: shader defines are valid GLSL floats and match the JavaScript values', () => {
  const d = anchorDefines();
  assert.match(d, new RegExp(`#define MOON_POS vec2\\(${MOON.x}, ${MOON.y}\\)`));
  for (let i = 0; i < FIRE.length; i++) assert.match(d, new RegExp(`#define FIRE_POS_${i} vec2\\(\\d+\\.\\d+, \\d+\\.\\d+\\)`));
  assert.doesNotMatch(d, /vec2\(\d+,|, \d+\)/, 'no integer literal where GLSL needs a float');
});

test('scene anchors: fire and moon coordinates are not typed by hand anywhere else', () => {
  // The y values are distinctive enough to search for. A hit outside sceneAnchors.js is a duplicate.
  const needles = [...FIRE.map((f) => String(f.y)), `vec2(${MOON.x.toFixed(2)}, ${MOON.y.toFixed(2)})`, `moonX = ${MOON.x.toFixed(2)}`];
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (e.name === 'sceneAnchors.js') continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      lines.forEach((line, i) => {
        // Only a coordinate pair counts: "vec2(0.54, 0.132)" or "(1.0 - 0.132)". Colours contain other numbers.
        for (const n of needles) {
          const asFireY = new RegExp(`vec2\\(0\\.5\\d*, ${n.replace('.', '\\.')}\\)|\\(1\\.0 - ${n.replace('.', '\\.')}\\)`);
          if (n.startsWith('vec2') || n.startsWith('moonX') ? line.includes(n) : asFireY.test(line)) offenders.push(`${path.relative(SRC, p)}:${i + 1}: ${line.trim().slice(0, 90)}`);
        }
      });
    }
  };
  walk(SRC);
  assert.deepEqual(offenders, []);
});

test('tap recognizer: two fingers together are not a tap; a held or lost press does not block later taps', () => {
  const tap = createTapRecognizer();
  tap.down(1, 100, 100, 0);
  tap.down(2, 300, 300, 50);
  assert.equal(tap.up(2, 300, 300, 100), false, 'second finger of a two-finger touch');
  // Finger 1 was never released (lost event). A new tap much later still works.
  tap.down(3, 200, 200, 5000);
  assert.equal(tap.up(1, 100, 100, 5010), false, 'the release of another pointer is ignored');
  assert.equal(tap.up(3, 200, 200, 5060), true, 'and it does not cancel the press in progress');
});
