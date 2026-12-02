import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, sleep } from './lib/harness.mjs';
import { MOON } from '../../src/game/sceneAnchors.js';

let server;
let browser;
before(async () => {
  server = await startServer();
  browser = await launchBrowser();
});
after(async () => {
  if (browser) await browser.close();
  if (server) await server.close();
});

const READY = 'window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0';
const THEME = '__LIVE_BACKDROP__.state.targetTheme';
const moonXY = (page) => page.eval(`({ x: innerWidth * ${MOON.x}, y: innerHeight * ${1 - MOON.y} })`);

async function open(touch) {
  const page = await browser.newPage(`${server.origin}/index.html`);
  if (touch) await page.enableTouch();
  await page.waitFor(READY, 60000, 'first drawn frame');
  return page;
}

async function press(page, x, y, holdMs, moveTo) {
  const base = { button: 'left', clickCount: 1 };
  await page.cmd('Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed', x, y }, base));
  if (moveTo) await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: moveTo.x, y: moveTo.y, button: 'left', buttons: 1 });
  if (holdMs) await sleep(holdMs);
  const end = moveTo || { x, y };
  await page.cmd('Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased', x: end.x, y: end.y }, base));
}

test('a finger tap on the moon switches to the next scene, three taps come back to the first', async () => {
  const page = await open(true);
  try {
    const m = await moonXY(page);
    assert.equal(await page.eval(THEME), 0);
    await page.tap(m.x, m.y);
    await page.waitFor(`${THEME} === 1`, 5000, 'scene 1 after the first tap');
    // Not on the lit arc: the dark side of the disc and a little beyond it count too.
    await page.tap(m.x - 30, m.y - 20);
    await page.waitFor(`${THEME} === 2`, 5000, 'scene 2 after a tap beside the crescent');
    await page.tap(m.x, m.y);
    await page.waitFor(`${THEME} === 0`, 5000, 'back to scene 0');
    const log = await page.eval("__LIVE_BACKDROP__.eventLog.entries().filter((e) => e.type === 'theme').map((e) => e.detail).join(',')");
    assert.equal(log, '1 via moon,2 via moon,0 via moon');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('a mouse click on the moon switches the scene too', async () => {
  const page = await open(false);
  try {
    const m = await moonXY(page);
    await page.click(m.x, m.y);
    await page.waitFor(`${THEME} === 1`, 5000, 'scene 1 after the click');
  } finally {
    await page.close();
  }
});

test('the scene does not change for: a tap elsewhere, a right click, a long press, a drag, or while roasting', async () => {
  const page = await open(false);
  try {
    const m = await moonXY(page);
    await page.click(m.x - 200, m.y);
    await page.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: m.x, y: m.y, button: 'right', clickCount: 1 });
    await page.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: m.x, y: m.y, button: 'right', clickCount: 1 });
    await press(page, m.x, m.y, 600, null);
    await press(page, m.x, m.y, 0, { x: m.x + 40, y: m.y });
    await page.eval("__LIVE_BACKDROP__.state.roast.tool = 'marshmallow'");
    await page.click(m.x, m.y);
    await sleep(400);
    assert.equal(await page.eval(THEME), 0, 'none of the five switched the scene');
    await page.eval("__LIVE_BACKDROP__.state.roast.tool = 'none'");
    await page.click(m.x, m.y);
    await page.waitFor(`${THEME} === 1`, 5000, 'the same click works once roasting ended');
  } finally {
    await page.close();
  }
});
