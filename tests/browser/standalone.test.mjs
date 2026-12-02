import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startServer, launchBrowser, lumaStats, sleep, REPO_ROOT } from './lib/harness.mjs';

// standalone.html is a build product of build.ps1. This test catches a stale or broken build:
// a module missing from the bundler's list, or src/ changed without rebuilding.
// Same fingerprint as Get-SourcesHash in build.ps1. File times are not used: a fresh checkout gives
// every file the same time, whether or not the build is current.
function sourcesHash() {
  const rels = ['index.html', 'build.ps1'];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${dir}/${e.name}`);
      else if (e.name.endsWith('.js')) rels.push(`${dir}/${e.name}`);
    }
  };
  walk('src');
  rels.sort();
  let all = '';
  for (const rel of rels) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/^\uFEFF/, '').replace(/\r/g, '');
    all += `${rel}\n${text}\n`;
  }
  return crypto.createHash('sha256').update(all, 'utf8').digest('hex');
}

test('standalone.html is built from the current sources, starts, draws and logs', async () => {
  const built = /\/\/ sources-sha256: ([0-9a-f]{64})/.exec(fs.readFileSync(path.join(REPO_ROOT, 'standalone.html'), 'utf8'));
  assert.ok(built, 'standalone.html carries no source fingerprint: run  powershell -ExecutionPolicy Bypass -File build.ps1');
  assert.equal(built[1], sourcesHash(), 'sources changed after the last build: run  powershell -ExecutionPolicy Bypass -File build.ps1');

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
