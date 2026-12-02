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

const READY = 'window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0';
const RECORD = `JSON.parse(localStorage.getItem('hearth.recovery.v1'))`;
const logText = (page) => page.eval(`__LIVE_BACKDROP__.eventLog.entries().map((e) => e.type + ' ' + e.detail).join('\\n')`);
const FATAL = `(() => { const e = new Error('injected render failure'); e.code = 'TEST_FATAL'; __LIVE_BACKDROP__.renderer.fatalError = e; })()`;

// Each test gets its own origin storage state: the profile is shared, so start from a clean record.
async function open(query, preload) {
  const page = await browser.newPage(`${server.origin}/index.html${query}`, { preload });
  await page.waitFor(READY, 60000, 'first drawn frame');
  return page;
}
const CLEAR_ONCE = `if (!sessionStorage.getItem('test.cleared')) { localStorage.clear(); sessionStorage.setItem('test.cleared', '1'); }`;

test('fatal render error: message with countdown, automatic reload, same scene and mute choice afterwards', async () => {
  const page = await open('', CLEAR_ONCE);
  try {
    await page.eval(`__LIVE_BACKDROP__.setThemeImmediate(1); document.getElementById('btn-mute').click(); window.__beforeReload = true;`);
    await page.eval(FATAL);
    await page.waitFor(`getComputedStyle(document.getElementById('fallback-msg')).display === 'flex'`, 3000, 'failure message');
    assert.match(await page.eval(`document.getElementById('fallback-msg').textContent`), /[1-5] 秒後自動重新載入/);

    await page.waitFor(`!window.__beforeReload && ${READY}`, 15000, 'page reloaded and drawing again');
    assert.equal(await page.eval('__LIVE_BACKDROP__.state.targetTheme'), 1, 'scene kept');
    assert.equal(await page.eval('__LIVE_BACKDROP__.audio.muted'), true, 'mute choice kept');
    const log = await logText(page);
    assert.match(log, /fatal TEST_FATAL: injected render failure; reload in 5 s/);
    assert.match(log, /boot after auto-reload: theme 1, muted/);
    assert.equal(await page.eval(`getComputedStyle(document.getElementById('fallback-msg')).display`), 'none');
  } finally {
    await page.close();
  }
});

test('?noreload=1: the failed page stays on screen', async () => {
  const page = await open('?noreload=1', CLEAR_ONCE);
  try {
    await page.eval('window.__beforeReload = true');
    await page.eval(FATAL);
    await page.waitFor(`getComputedStyle(document.getElementById('fallback-msg')).display === 'flex'`, 3000, 'failure message');
    await sleep(7000);
    assert.equal(await page.eval('window.__beforeReload'), true, 'no reload happened');
    assert.doesNotMatch(await page.eval(`document.getElementById('fallback-msg').textContent`), /秒後自動重新載入/);
  } finally {
    await page.close();
  }
});

test('two boots that never became stable: the next start is one tier lighter, unless ?quality= forces a tier', async () => {
  const seed = (pending) => `if (!sessionStorage.getItem('test.seeded')) { sessionStorage.setItem('test.seeded', '1');
    localStorage.clear();
    localStorage.setItem('hearth.recovery.v1', JSON.stringify({ v: 1, pendingBoots: ${pending}, tierPenalty: 0, penaltyAt: 0, reloads: [] })); }`;

  const crashed = await open('?lowend=1', seed(2));
  try {
    assert.equal(await crashed.eval('__LIVE_BACKDROP__.renderer.qualityTier'), 4, 'embedded start tier 3 + 1');
    assert.match(await logText(crashed), /boot start 1 tier\(s\) lighter \(previous boots never became stable\)/);
  } finally {
    await crashed.close();
  }

  const forced = await open('?lowend=1&quality=2', seed(2));
  try {
    assert.equal(await forced.eval('__LIVE_BACKDROP__.renderer.qualityTier'), 2, 'forced tier is exact');
  } finally {
    await forced.close();
  }

  const healthy = await open('?lowend=1', seed(1));
  try {
    assert.equal(await healthy.eval('__LIVE_BACKDROP__.renderer.qualityTier'), 3, 'one unfinished boot is not enough');
    await healthy.waitFor(`${RECORD}.pendingBoots === 0`, 30000, 'boot marked stable after enough drawn frames');
  } finally {
    await healthy.close();
  }
});

test('GPU reset on the embedded profile: picture comes back, and the next start is remembered as lighter', async () => {
  const page = await open('?lowend=1', CLEAR_ONCE);
  try {
    await page.eval(`window.__lose = __LIVE_BACKDROP__.renderer.gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext();`);
    await page.waitFor('__LIVE_BACKDROP__.renderer.contextLost', 3000, 'context lost');
    await page.eval('window.__lose.restoreContext()');
    await page.waitFor('!__LIVE_BACKDROP__.renderer.contextLost && __LIVE_BACKDROP__.renderer.frameCount > 5', 60000, 'drawing again');
    assert.equal(await page.eval('__LIVE_BACKDROP__.renderer.qualityTier'), 4, 'came back one tier lighter');
    assert.equal(await page.eval(`${RECORD}.tierPenalty`), 1);
    assert.match(await logText(page), /webgl context lost[\s\S]*webgl context restored/);
    assert.equal(await page.eval('__LIVE_BACKDROP__.renderer.fatalError'), null);
  } finally {
    await page.close();
  }
});

test('GPU reset on a desktop GPU: picture comes back, no penalty is stored', async () => {
  const page = await open('', CLEAR_ONCE);
  try {
    await page.eval(`window.__lose = __LIVE_BACKDROP__.renderer.gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext();`);
    await page.waitFor('__LIVE_BACKDROP__.renderer.contextLost', 3000, 'context lost');
    await page.eval('window.__lose.restoreContext()');
    await page.waitFor('!__LIVE_BACKDROP__.renderer.contextLost && __LIVE_BACKDROP__.renderer.frameCount > 5', 60000, 'drawing again');
    assert.equal(await page.eval(`${RECORD}.tierPenalty`), 0);
  } finally {
    await page.close();
  }
});

test('GPU reset that is never restored: the page reloads itself', async () => {
  const page = await open('', CLEAR_ONCE);
  try {
    await page.eval(`window.__beforeReload = true; __LIVE_BACKDROP__.renderer.gl.getExtension('WEBGL_lose_context').loseContext();`);
    await page.waitFor(`!window.__beforeReload && ${READY}`, 40000, 'reload after the 12 s wait and the 5 s countdown');
    assert.match(await logText(page), /fatal CONTEXT_LOST/);
  } finally {
    await page.close();
  }
});

test('offline copy: after one online visit, a reload with the server down still starts the page', async () => {
  // Own server: this test shuts it down.
  const own = await startServer();
  let closed = false;
  const page = await browser.newPage(`${own.origin}/index.html?sw=1`);
  try {
    await page.waitFor(READY, 60000, 'first drawn frame');
    await page.waitFor('navigator.serviceWorker.controller !== null', 15000, 'service worker in control');
    await page.waitFor(`caches.open('hearth-offline-v1').then((c) => c.keys()).then((k) => k.some((r) => r.url.endsWith('/src/main.js')) && k.some((r) => r.url.endsWith('/src/shaders/scene.glsl.js')) && k.some((r) => r.url.endsWith('/index.html')))`,
      15000, 'page files cached');
    await own.close();
    closed = true;

    await page.eval('window.__beforeReload = true');
    await page.reload();
    await page.waitFor(`!window.__beforeReload && ${READY}`, 30000, 'page started from the offline copy');
    assert.deepEqual(page.errors.filter((e) => !/favicon/.test(e)), []);
  } finally {
    await page.close();
    if (!closed) await own.close();
  }
});

test('offline copy is off on localhost without ?sw=1', async () => {
  const page = await open('', '');
  try {
    await sleep(1500);
    assert.equal(await page.eval('navigator.serviceWorker.getRegistrations().then((r) => r.length)'), 0);
  } finally {
    await page.close();
  }
});

test('error thrown every frame outside the renderer: logged once (folded), then the page reloads itself', async () => {
  // Embedded profile on purpose: 30 fps on a 60 Hz display, so every other callback is a skipped frame.
  const page = await open('?lowend=1', CLEAR_ONCE);
  try {
    await page.eval(`window.__beforeReload = true; __LIVE_BACKDROP__.audio.update = () => { throw new Error('injected step failure'); };`);
    await page.waitFor(`!window.__beforeReload && ${READY}`, 20000, 'reload after repeated frame errors');
    const entries = await page.eval(`__LIVE_BACKDROP__.eventLog.entries().filter((e) => e.type === 'frame-error')`);
    assert.equal(entries.length, 1, 'one folded entry, not one per frame');
    assert.ok(entries[0].n >= 30, `counted ${entries[0].n} failures`);
    assert.match(await logText(page), /fatal RENDER: injected step failure/);
  } finally {
    await page.close();
  }
});

test('server unreachable and no offline copy: the page stays, postpones the reload and says why', async () => {
  const own = await startServer();
  let closed = false;
  const page = await browser.newPage(`${own.origin}/index.html`);
  try {
    await page.waitFor(READY, 60000, 'first drawn frame');
    await page.eval('window.__beforeReload = true');
    await own.close();
    closed = true;
    await page.eval(FATAL);
    await page.waitFor(`__LIVE_BACKDROP__.eventLog.entries().some((e) => e.type === 'recovery' && /reload postponed, page not reachable/.test(e.detail))`, 15000, 'postponed reload in the log');
    assert.equal(await page.eval('window.__beforeReload'), true, 'still on the original page, not on a browser error page');
  } finally {
    await page.close();
    if (!closed) await own.close();
  }
});

test('WebGL refused at start: message with countdown, reload, and the page works once WebGL is back', async () => {
  // Refuses WebGL on the first two loads of this tab, then allows it.
  const refuseTwice = `${CLEAR_ONCE}
    (() => { const n = Number(sessionStorage.getItem('test.loads') || 0) + 1; sessionStorage.setItem('test.loads', String(n));
      if (n > 1) return;
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, attrs) { return /webgl/.test(kind) ? null : real.call(this, kind, attrs); }; })();`;
  const page = await browser.newPage(`${server.origin}/index.html`, { preload: refuseTwice });
  try {
    await page.waitFor(`getComputedStyle(document.getElementById('fallback-msg')).display === 'flex'`, 15000, 'failure message');
    assert.match(await page.eval(`document.getElementById('fallback-msg').textContent`), /無法初始化 WebGL2[\s\S]*秒後自動重新載入/);
    await page.waitFor(READY, 30000, 'working page after the automatic reload');
    assert.match(await logText(page), /fatal NO_WEBGL/);
  } finally {
    await page.close();
  }
});

test('missed "visible" event leaves the loop stopped: the heartbeat restarts picture and sound without a reload', async () => {
  const page = await open('', CLEAR_ONCE);
  try {
    await page.click(640, 300);
    await page.waitFor(`__LIVE_BACKDROP__.audio.initialized && __LIVE_BACKDROP__.audio.ctx.state === 'running'`, 10000, 'audio running');
    // The page is told it is hidden, then becomes visible again without the event.
    await page.eval(`window.__beforeReload = true;
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;`);
    await sleep(1500);
    const stoppedAt = await page.eval('__LIVE_BACKDROP__.renderer.frameCount');
    await sleep(1500);
    assert.equal(await page.eval('__LIVE_BACKDROP__.renderer.frameCount'), stoppedAt, 'the loop really is stopped');

    await page.waitFor(`__LIVE_BACKDROP__.renderer.frameCount > ${stoppedAt} + 10`, 30000, 'frames again');
    await page.waitFor(`__LIVE_BACKDROP__.audio.ctx.state === 'running'`, 6000, 'audio running again');
    assert.match(await logText(page), /frames none for 15 s while visible \(loop not scheduled: restarted\)/);
    assert.equal(await page.eval('window.__beforeReload'), true, 'no reload was needed');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('?debug=1: the panel shows device readings and the event log', async () => {
  const page = await open('?debug=1&lowend=1', CLEAR_ONCE);
  try {
    await page.click(640, 300);
    await page.waitFor(`[...document.querySelectorAll('body > div')].some((d) => /tier=3[\\s\\S]*audioRebuilds=0[\\s\\S]*audio started/.test(d.textContent))`, 8000, 'debug panel content');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});
