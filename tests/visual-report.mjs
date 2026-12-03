// Captures the three scenes in the default and the embedded profile, saves PNGs, and prints luma
// statistics per region as JSON. Run before and after an art change and compare:
//   node tests/visual-report.mjs .tmp/shots/before
//   node tests/visual-report.mjs .tmp/shots/after .tmp/shots/before/report.json
// With a second argument it prints the change per region and marks regions outside the allowed drift.
import fs from 'node:fs';
import path from 'node:path';
import { startServer, launchBrowser, decodePng, sleep, REPO_ROOT } from './browser/lib/harness.mjs';
import { MOON } from '../src/game/sceneAnchors.js';

const THEMES = ['fireplace', 'aurora', 'beach'];
const MODES = [{ name: 'default', query: '?lift=0' }, { name: 'embedded', query: '?lowend=1&lift=0' }];
// Shadow lift is forced off: the scenes must hold up on their own light.

// Regions in screen fractions (x from left, y from TOP). Chosen to isolate one kind of surface each.
// The moon spot follows the anchor in sceneAnchors.js, so moving the moon does not leave it behind.
const MOON_SPOT = [MOON.x - 0.04, 1 - MOON.y - 0.06, MOON.x + 0.04, 1 - MOON.y + 0.06];
const REGIONS = {
  fireplace: { whole: [0, 0, 1, 1], wallLeft: [0.05, 0.15, 0.30, 0.55], painting: [0.38, 0.12, 0.62, 0.37], firebox: [0.38, 0.62, 0.62, 0.84], moonSpot: MOON_SPOT },
  aurora: { whole: [0, 0, 1, 1], sky: [0.25, 0.02, 0.75, 0.35], treesLeft: [0.01, 0.62, 0.19, 0.78], treesRight: [0.86, 0.62, 0.99, 0.78], mountains: [0.36, 0.60, 0.62, 0.70], snow: [0.25, 0.86, 0.75, 0.99], moonSpot: MOON_SPOT },
  beach: { whole: [0, 0, 1, 1], sky: [0.10, 0.02, 0.60, 0.40], sea: [0.10, 0.50, 0.90, 0.68], sand: [0.10, 0.82, 0.90, 0.98], moonSpot: MOON_SPOT }
};
const ALLOWED_DRIFT = 0.10;
const VIEW = { width: 1280, height: 720 };
const MOON_SCREEN = { x: MOON.x, y: 1 - MOON.y };

// Where the brightest pixels near the moon are, as an offset from the expected moon centre in
// fractions of the screen height. The lit crescent lies within one moon radius (about 0.02) of it.
function moonOffset(img) {
  const cx = MOON_SCREEN.x * img.width;
  const cy = MOON_SCREEN.y * img.height;
  const half = Math.round(0.05 * img.height);
  let sum = 0;
  let sx = 0;
  let sy = 0;
  for (let y = Math.round(cy) - half; y <= cy + half; y++) {
    for (let x = Math.round(cx) - half; x <= cx + half; x++) {
      const o = (y * img.width + x) * 4;
      const l = 0.2126 * img.pixels[o] + 0.7152 * img.pixels[o + 1] + 0.0722 * img.pixels[o + 2];
      if (l < 150) continue;
      sum += l;
      sx += l * (x - cx);
      sy += l * (y - cy);
    }
  }
  if (sum === 0) return null;
  return { dx: +(sx / sum / img.height).toFixed(4), dy: +(sy / sum / img.height).toFixed(4) };
}

function stats(img, r) {
  const v = [];
  const x0 = Math.floor(r[0] * img.width);
  const x1 = Math.floor(r[2] * img.width);
  const y0 = Math.floor(r[1] * img.height);
  const y1 = Math.floor(r[3] * img.height);
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const o = (y * img.width + x) * 4;
      v.push(0.2126 * img.pixels[o] + 0.7152 * img.pixels[o + 1] + 0.0722 * img.pixels[o + 2]);
    }
  }
  v.sort((a, b) => a - b);
  const at = (q) => +v[Math.min(v.length - 1, Math.floor(q * v.length))].toFixed(1);
  return { p10: at(0.10), p50: at(0.50), p90: at(0.90), p99: at(0.99) };
}

const outDir = path.resolve(REPO_ROOT, process.argv[2] || '.tmp/shots/current');
const baseline = process.argv[3] ? JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, process.argv[3]), 'utf8')) : null;
fs.mkdirSync(outDir, { recursive: true });

const server = await startServer();
const browser = await launchBrowser();
const report = {};
const moons = {};
try {
  for (const mode of MODES) {
    const page = await browser.newPage(`${server.origin}/index.html${mode.query}`);
    await page.cmd('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    await page.waitFor('window.__LIVE_BACKDROP__ && __LIVE_BACKDROP__.renderer.frameCount > 0 && innerHeight === 720', 90000, 'first frame');
    for (let t = 0; t < 3; t++) {
      await page.eval(`__LIVE_BACKDROP__.setThemeImmediate(${t})`);
      await page.waitFor(`(() => { const p = __LIVE_BACKDROP__.renderer.programs; return p.scene[${t}].linked && p.backdrop[${t}].linked && p.fire[${t}].linked; })()`, 120000, 'shaders');
      // Same aurora strength in every run, and time for the baked backdrop and the dock to settle.
      await page.eval(`__LIVE_BACKDROP__.state.auroraSubstorm = 0.5; document.getElementById('visual-dock').classList.add('hidden');`);
      await sleep(3500);
      const png = await page.screenshotPng();
      const key = `${THEMES[t]}-${mode.name}`;
      fs.writeFileSync(path.join(outDir, `${key}.png`), png);
      const img = decodePng(png);
      report[key] = {};
      for (const [name, r] of Object.entries(REGIONS[THEMES[t]])) report[key][name] = stats(img, r);
      moons[key] = moonOffset(img);
    }
    if (page.errors.length) console.log(`ERRORS in ${mode.name}: ${page.errors.join(' | ')}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));

for (const [key, regions] of Object.entries(report)) {
  for (const [name, s] of Object.entries(regions)) {
    let line = `${key.padEnd(20)} ${name.padEnd(11)} p10=${String(s.p10).padStart(5)} p50=${String(s.p50).padStart(5)} p90=${String(s.p90).padStart(5)} p99=${String(s.p99).padStart(5)}`;
    if (baseline && baseline[key] && baseline[key][name]) {
      const b = baseline[key][name];
      const d = (s.p50 - b.p50) / Math.max(b.p50, 4);
      line += `   p50 was ${b.p50} (${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}%)${Math.abs(d) > ALLOWED_DRIFT ? '  <-- CHANGED' : ''}`;
    }
    console.log(line);
  }
}
for (const [key, m] of Object.entries(moons)) {
  console.log(`${key.padEnd(20)} moon        ${m ? `bright pixels centred at dx=${m.dx} dy=${m.dy} of screen height from the anchor` : 'no bright pixels near the anchor'}`);
}
console.log(`saved to ${outDir}`);
