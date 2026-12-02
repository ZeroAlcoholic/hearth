import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, lumaStats, sleep } from './lib/harness.mjs';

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

// Makes the float render-target extension unavailable, which forces the 8-bit fallback path.
const NO_FLOAT = `(() => {
  const real = WebGL2RenderingContext.prototype.getExtension;
  WebGL2RenderingContext.prototype.getExtension = function (name) {
    return name === 'EXT_color_buffer_float' ? null : real.call(this, name);
  };
})();`;

const MODES = [
  { name: 'default', query: '', preload: '' },
  { name: 'embedded profile', query: '?lowend=1', preload: '' },
  { name: '8-bit fallback', query: '?lowend=1', preload: NO_FLOAT }
];
const THEMES = ['fireplace', 'aurora', 'beach'];

for (const mode of MODES) {
  test(`renders all three scenes without errors: ${mode.name}`, async () => {
    const page = await browser.newPage(`${server.origin}/index.html${mode.query}`, { preload: mode.preload });
    try {
      await page.waitFor('window.__LIVE_BACKDROP__ && window.__LIVE_BACKDROP__.renderer.frameCount > 0', 60000, 'first drawn frame');
      if (mode.preload) assert.equal(await page.eval('__LIVE_BACKDROP__.renderer.useFloatHDR'), false, 'fallback path is active');

      for (let t = 0; t < THEMES.length; t++) {
        await page.eval(`__LIVE_BACKDROP__.setThemeImmediate(${t})`);
        // The embedded profile compiles the other scenes' shaders on demand.
        await page.waitFor(
          `(() => { const p = __LIVE_BACKDROP__.renderer.programs; return p.scene[${t}].linked && p.backdrop[${t}].linked && p.fire[${t}].linked; })()`,
          90000, `${THEMES[t]} shaders`);
        await sleep(1500);

        const s = lumaStats(await page.screenshot());
        const where = `${THEMES[t]} / ${mode.name}: luma p10=${s.p10.toFixed(1)} p50=${s.p50.toFixed(1)} p90=${s.p90.toFixed(1)} p99=${s.p99.toFixed(1)}`;
        assert.ok(s.p99 > 40, `picture has highlights (not black) - ${where}`);
        assert.ok(s.p50 < 200, `picture is not washed out - ${where}`);
        assert.ok(s.p90 - s.p10 > 6, `picture is not a flat colour - ${where}`);

        const st = await page.eval(`(() => { const r = __LIVE_BACKDROP__.renderer;
          return { gl: r.gl.getError(), fatal: r.fatalError ? String(r.fatalError.message) : '', lost: r.contextLost }; })()`);
        assert.deepEqual(st, { gl: 0, fatal: '', lost: false }, where);
      }
      assert.deepEqual(page.errors, [], 'no uncaught error and no console.error');
      assert.equal(await page.eval(`getComputedStyle(document.getElementById('fallback-msg')).display`), 'none', 'no failure message on screen');
    } finally {
      await page.close();
    }
  });
}
