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

/**
 * Fault injection for the audio output, controlled through window.__audioFault:
 *   refuse        new AudioContext() throws (browser out of audio contexts / policy refusal)
 *   freezeUpTo    contexts with serial <= this report a frozen clock (dead hardware stream)
 *   freezeAll     every context, also new ones, reports a frozen clock (sink stays dead)
 */
const AUDIO_FAULTS = `(() => {
  const Real = window.AudioContext;
  const fault = window.__audioFault = { refuse: false, freezeUpTo: 0, freezeAll: false, constructed: 0, builtAt: [] };
  class FaultyAudioContext extends Real {
    constructor(opts) {
      if (fault.refuse) throw new DOMException('injected: no audio context available', 'NotSupportedError');
      super(opts);
      this.__serial = ++fault.constructed;
      fault.builtAt.push(performance.now());
      this.__frozenAt = -1;
    }
    get currentTime() {
      const real = super.currentTime;
      if (fault.freezeAll || this.__serial <= fault.freezeUpTo) {
        if (this.__frozenAt < 0) this.__frozenAt = real;
        return this.__frozenAt;
      }
      return real;
    }
  }
  window.AudioContext = FaultyAudioContext;
  window.webkitAudioContext = FaultyAudioContext;
})();`;

const AUDIO = '__LIVE_BACKDROP__.audio';
const audioLog = (page) => page.eval(`__LIVE_BACKDROP__.eventLog.entries().filter((e) => e.type === 'audio').map((e) => ({ t: e.t, d: e.detail }))`);

async function openStarted() {
  const page = await browser.newPage(`${server.origin}/index.html`, { preload: AUDIO_FAULTS });
  await page.waitFor('window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0', 60000, 'first drawn frame');
  await page.click(640, 300);
  await page.waitFor(`${AUDIO}.initialized && ${AUDIO}.ctx.state === 'running' && ${AUDIO}.ctx.currentTime > 0.2`, 10000, 'audio running');
  return page;
}

test('healthy audio: no rebuild in 12 s (the supervisor does not disturb a working context)', async () => {
  const page = await openStarted();
  try {
    await sleep(12000);
    assert.equal(await page.eval('__audioFault.constructed'), 1);
    assert.equal(await page.eval(`${AUDIO}.supervisor.rebuildCount`), 0);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('dead audio clock: the context is rebuilt, and a sink that stays dead is retried with growing gaps', async () => {
  const page = await openStarted();
  try {
    await page.eval('__audioFault.freezeAll = true');
    // With backoff the rebuilds land near 5 s, 10 s and 19 s, and the fourth not before 38 s.
    // Without backoff there is one about every 5.5 s, so five or more in this window.
    await sleep(32000);
    // Rebuild times come from the audio contexts themselves: identical log lines are folded.
    const times = await page.eval('__audioFault.builtAt.slice(1)');
    assert.equal(times.length, 3, `three rebuilds in 32 s, got ${times.length}`);
    const gaps = [times[1] - times[0], times[2] - times[1]];
    assert.ok(gaps[1] >= gaps[0] + 1500, `second gap is clearly longer: ${gaps.map(Math.round).join(', ')} ms`);

    // The sink comes back: sound returns without any touch.
    await page.eval('__audioFault.freezeAll = false');
    await page.waitFor(`${AUDIO}.initialized && ${AUDIO}.ctx.state === 'running' && ${AUDIO}.supervisor.clockHealthy`, 5000, 'healthy clock again');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('muted: a context that dies while muted is replaced while still muted', async () => {
  const page = await openStarted();
  try {
    await page.eval(`document.getElementById('btn-mute').click()`);
    assert.equal(await page.eval(`${AUDIO}.muted`), true);
    await page.eval('__audioFault.freezeUpTo = __audioFault.constructed');
    await page.waitFor('__audioFault.constructed >= 2', 9000, 'replacement context while muted');
    assert.equal(await page.eval(`${AUDIO}.muted`), true, 'still muted');
    assert.equal(await page.eval(`${AUDIO}.masterGain.gain.value`), 0, 'replacement context is silent');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('unmute onto a dead context: sound is back within 1.5 s', async () => {
  const page = await openStarted();
  try {
    await page.eval(`document.getElementById('btn-mute').click()`);
    await sleep(300);
    // Kill the context and unmute in the same task, before the periodic check could repair it.
    const elapsed = await page.eval(`(async () => {
      const a = ${AUDIO};
      __audioFault.freezeUpTo = __audioFault.constructed;
      const dead = a.ctx;
      const t0 = performance.now();
      document.getElementById('btn-mute').click();
      for (;;) {
        await new Promise((r) => setTimeout(r, 25));
        const alive = a.ctx && a.ctx !== dead && a.ctx.state === 'running' && a.ctx.currentTime > 0.05 && a.masterGain.gain.value > 0;
        if (alive) return performance.now() - t0;
        if (performance.now() - t0 > 8000) return -1;
      }
    })()`);
    assert.ok(elapsed >= 0, 'a working context replaced the dead one');
    assert.ok(elapsed <= 1500, `took ${Math.round(elapsed)} ms`);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});

test('browser refuses an audio context: touch still works, nothing is thrown, sound starts once it is allowed', async () => {
  const page = await browser.newPage(`${server.origin}/index.html`, { preload: `${AUDIO_FAULTS}\n__audioFault.refuse = true;` });
  try {
    await page.waitFor('window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0', 60000, 'first drawn frame');
    const themeBefore = await page.eval('__LIVE_BACKDROP__.state.targetTheme');
    await page.click(640, 300);
    await sleep(400);
    await page.eval(`document.getElementById('btn-theme').click()`);
    assert.notEqual(await page.eval('__LIVE_BACKDROP__.state.targetTheme'), themeBefore, 'the scene button still responds');
    assert.equal(await page.eval(`${AUDIO}.initialized`), false);
    assert.ok((await audioLog(page)).some((e) => /build failed: .*injected/.test(e.d)), 'the refusal is in the event log');
    assert.deepEqual(page.errors, [], 'no uncaught error');

    await page.eval('__audioFault.refuse = false');
    await sleep(1200);
    await page.click(640, 300);
    await page.waitFor(`${AUDIO}.initialized && ${AUDIO}.ctx.state === 'running'`, 5000, 'audio after the refusal ended');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.close();
  }
});
