import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, sleep } from './lib/harness.mjs';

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

const IN_FS = 'Boolean(document.fullscreenElement)';
const PENDING = '__LIVE_BACKDROP__.isFullscreenRestorePending()';
// document.fullscreenElement changes before the fullscreenchange event is delivered; the app reacts to the event.
const APP_SAW_EXIT = `__LIVE_BACKDROP__.eventLog.entries().some((e) => e.type === 'fullscreen' && e.detail === 'left')`;

async function open(touch) {
  const page = await browser.newPage(`${server.origin}/index.html`);
  if (touch) await page.enableTouch();
  await page.waitFor('window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0', 60000, 'first drawn frame');
  return page;
}

/** Opens the dock with the given input kind and presses the fullscreen button with a trusted event. */
async function pressFullscreenButton(page, kind) {
  await page.eval(`document.getElementById('visual-dock').classList.remove('hidden')`);
  await sleep(450);
  const c = await page.eval(`(() => { const r = document.getElementById('btn-fs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (kind === 'touch') await page.tap(c.x, c.y);
  else await page.click(c.x, c.y);
}

test('touch display: fullscreen that drops without the button comes back on the next touch, even right after a touch', async () => {
  const page = await open(true);
  try {
    await pressFullscreenButton(page, 'touch');
    await page.waitFor(IN_FS, 5000, 'fullscreen entered');

    // A touch 200 ms before the drop: the old rule read this as "the user pressed Esc" and gave up.
    await page.tap(640, 200);
    await sleep(200);
    await page.eval('document.exitFullscreen()');
    await page.waitFor(APP_SAW_EXIT, 5000, 'fullscreen dropped');
    assert.equal(await page.eval(PENDING), true, 'restore is armed');

    await page.tap(640, 200);
    await page.waitFor(IN_FS, 5000, 'fullscreen restored by the touch');
    assert.equal(await page.eval(PENDING), false);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('touch display: leaving with the fullscreen button is respected', async () => {
  const page = await open(true);
  try {
    await pressFullscreenButton(page, 'touch');
    await page.waitFor(IN_FS, 5000, 'fullscreen entered');
    await pressFullscreenButton(page, 'touch');
    await page.waitFor(APP_SAW_EXIT, 5000, 'fullscreen left');
    assert.equal(await page.eval(PENDING), false);
    await page.tap(640, 200);
    await sleep(800);
    assert.equal(await page.eval(IN_FS), false, 'a later touch does not force fullscreen back');
  } finally {
    await page.close();
  }
});

test('mouse and keyboard: an exit right after input is treated as Esc and respected', async () => {
  const page = await open();
  try {
    await pressFullscreenButton(page, 'mouse');
    await page.waitFor(IN_FS, 5000, 'fullscreen entered');
    await page.click(640, 200);
    await sleep(200);
    await page.eval('document.exitFullscreen()');
    await page.waitFor(APP_SAW_EXIT, 5000, 'fullscreen left');
    assert.equal(await page.eval(PENDING), false);
    await page.click(640, 200);
    await sleep(800);
    assert.equal(await page.eval(IN_FS), false);
  } finally {
    await page.close();
  }
});

test('automatic reload while fullscreen: the first touch afterwards restores fullscreen', async () => {
  const page = await open(true);
  try {
    await pressFullscreenButton(page, 'touch');
    await page.waitFor(IN_FS, 5000, 'fullscreen entered');
    await page.eval(`window.__beforeReload = true; (() => { const e = new Error('injected'); e.code = 'TEST_FATAL'; __LIVE_BACKDROP__.renderer.fatalError = e; })()`);
    await page.waitFor('!window.__beforeReload && window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0', 20000, 'reloaded');
    assert.equal(await page.eval(IN_FS), false, 'a reload always leaves fullscreen');
    assert.equal(await page.eval(PENDING), true, 'the wish to be fullscreen survived the reload');
    await page.tap(640, 200);
    await page.waitFor(IN_FS, 5000, 'fullscreen restored by the first touch');
  } finally {
    await page.close();
  }
});
