import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, launchBrowser, lumaStats, sleep, REPO_ROOT } from './lib/harness.mjs';

// standalone.html is a build product of build.ps1. This test catches a stale or broken build:
// a module missing from the bundler's list, or src/ changed without rebuilding.
test('standalone.html is newer than every source file, starts, draws and logs', async () => {
  const builtAt = fs.statSync(path.join(REPO_ROOT, 'standalone.html')).mtimeMs;
  const stale = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (fs.statSync(p).mtimeMs > builtAt) stale.push(path.relative(REPO_ROOT, p));
    }
  };
  walk(path.join(REPO_ROOT, 'src'));
  if (fs.statSync(path.join(REPO_ROOT, 'index.html')).mtimeMs > builtAt) stale.push('index.html');
  assert.deepEqual(stale, [], 'changed after the last build: run  powershell -ExecutionPolicy Bypass -File build.ps1');

  const server = await startServer();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage(`${server.origin}/standalone.html`);
    await page.waitFor('window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 30', 60000, 'drawn frames');
    await sleep(1000);
    const s = lumaStats(await page.screenshot());
    assert.ok(s.p99 > 40 && s.p90 - s.p10 > 6, `picture on screen: p10=${s.p10.toFixed(1)} p90=${s.p90.toFixed(1)} p99=${s.p99.toFixed(1)}`);
    assert.ok(await page.eval('__LIVE_BACKDROP__.eventLog.entries().length') > 0, 'event log is recording');
    assert.equal(typeof await page.eval('__LIVE_BACKDROP__.audio.supervisor.rebuildCount'), 'number');
    assert.deepEqual(page.errors, []);
    await page.close();
  } finally {
    await browser.close();
    await server.close();
  }
});
