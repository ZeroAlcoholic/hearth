// Breaks one thing at a time and checks that the matching browser test goes red. Always restores the file.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const MUTATIONS = [
  {
    name: 'fullscreen: touch uses the old 3 s rule',
    file: 'src/ui/fullscreenPolicy.js',
    from: 'if (input.isTouchSession) return true;', to: '',
    test: 'tests/browser/fullscreen.test.mjs', expectFail: /comes back on the next touch/
  },
  {
    name: 'audio: no rebuild backoff',
    file: 'src/audio/audioSupervisor.js',
    from: /rebuildBackoffMs: \[0, 3000, 8000, 20000, 60000\]/, to: 'rebuildBackoffMs: [0, 0, 0, 0, 0]',
    test: 'tests/browser/audio.test.mjs', expectFail: /retried with growing gaps/
  },
  {
    name: 'audio: unmute does not ask for a fast check',
    file: 'src/audio/audioSupervisor.js',
    from: /requestFastCheck\(\) \{\n    this\._fast = true;/, to: 'requestFastCheck() {\n    this._fast = false;',
    test: 'tests/browser/audio.test.mjs', expectFail: /sound is back within 1\.5 s/
  },
  {
    name: 'recovery: GPU reset is not remembered',
    file: 'src/main.js',
    from: /recovery\.noteCrash\(qualityTier \+ 1 - p\.baseTier\)/, to: 'void 0',
    test: 'tests/browser/recovery.test.mjs', expectFail: /remembered as lighter/
  }
];

let bad = 0;
MUTATIONS.push(
  {
    name: 'frame loop: errors are not counted',
    file: 'src/main.js',
    from: 'if (++frameErrorCount >= MAX_FRAME_ERRORS) stopLoopFatal(err);', to: '',
    test: 'tests/browser/recovery.test.mjs', expectFail: /error thrown every frame/
  },
  {
    name: 'reload without checking the page is reachable',
    file: 'src/app/recoveryController.js',
    from: "if (win.location.protocol === 'file:') {", to: 'if (true) {',
    test: 'tests/browser/recovery.test.mjs', expectFail: /server unreachable/
  },
  {
    name: 'heartbeat does not restart the loop',
    file: 'src/main.js',
    from: 'if (!scheduled) {\n    lastFrameTime = 0;', to: 'if (false) {\n    lastFrameTime = 0;',
    test: 'tests/browser/recovery.test.mjs', expectFail: /heartbeat restarts/
  },
  {
    name: 'fullscreen wish is not carried over a reload',
    file: 'src/main.js',
    from: 'if (recovery.carry.wantsFullscreen) {', to: 'if (false) {',
    test: 'tests/browser/fullscreen.test.mjs', expectFail: /automatic reload while fullscreen/
  }
);
MUTATIONS.push({
  name: 'frame loop: a skipped frame clears the error count',
  file: 'src/main.js',
  from: 'if (frameBody(now)) frameErrorCount = 0;', to: 'frameBody(now); frameErrorCount = 0;',
  test: 'tests/browser/recovery.test.mjs', expectFail: /error thrown every frame/
});
MUTATIONS.push(
  {
    name: 'moon: the tap switches the scene while roasting',
    file: 'src/main.js',
    from: "canSwitch: () => state.roast.tool === 'none',", to: 'canSwitch: () => true,',
    test: 'tests/browser/moon.test.mjs', expectFail: /while roasting/
  },
  {
    name: 'moon: any tap on the picture switches the scene',
    file: 'src/game/moonHotspot.js',
    from: 'if (!isMoonHit(e.clientX, e.clientY, win.innerWidth, win.innerHeight, hooks.getParallax())) return;', to: '',
    test: 'tests/browser/moon.test.mjs', expectFail: /does not change/
  },
  {
    name: 'moon: a long press counts as a tap',
    file: 'src/game/moonHotspot.js',
    from: 'return nowMs - a.t <= TAP_MAX_MS;', to: 'return true;',
    test: 'tests/browser/moon.test.mjs', expectFail: /does not change/
  }
);
// Run a subset with:  MUTATION_FILTER=<text in the name> npm run test:mutation
const only = process.env.MUTATION_FILTER;
for (const m of MUTATIONS.filter((x) => !only || x.name.includes(only))) {
  const original = fs.readFileSync(m.file, 'utf8');
  let mutated;
  if (m.keepFirst) {
    // Keep the parameter declaration, change the uses.
    let seen = 0;
    mutated = original.replace(m.from, (x) => (seen++ === 0 ? x : m.to));
  } else {
    mutated = original.replace(m.from, m.to);
  }
  if (mutated === original) {
    console.log(`SETUP ERROR  ${m.name}: pattern not found`);
    bad++;
    continue;
  }
  fs.writeFileSync(m.file, mutated);
  let out = '';
  try {
    const r = spawnSync(process.execPath, ['--test', m.test], { encoding: 'utf8', timeout: 400000 });
    out = r.stdout || '';
  } finally {
    fs.writeFileSync(m.file, original);
  }
  const failed = out.split('\n').filter((l) => /^not ok /.test(l));
  const hit = failed.some((l) => m.expectFail.test(l));
  console.log(`${hit ? 'CAUGHT ' : 'MISSED '} ${m.name}\n    red tests: ${failed.map((l) => l.replace(/^not ok \d+ - /, '').slice(0, 70)).join(' | ') || 'none'}`);
  if (!hit) bad++;
}
process.exit(bad ? 1 : 0);
