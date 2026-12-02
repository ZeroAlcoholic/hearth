/**
 * Browser test harness with no npm dependencies: a static file server, and a Chrome/Edge instance
 * driven over the DevTools protocol through Node's built-in WebSocket.
 *
 * The browser is the one already installed on this machine. Set HEARTH_BROWSER to use another binary.
 * Each launch uses a throw-away profile under .tmp/, so no service worker or storage leaks between runs.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TMP_DIR = path.join(REPO_ROOT, '.tmp');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serves the repo root on a free localhost port. */
export async function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch (_) {
      res.writeHead(400).end();
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(REPO_ROOT, '.' + rel);
    if (file !== REPO_ROOT && !file.startsWith(REPO_ROOT + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  return {
    origin: `http://localhost:${port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); })
  };
}

function findBrowser() {
  const candidates = [
    process.env.HEARTH_BROWSER,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`No Chrome/Edge found. Set HEARTH_BROWSER to the browser binary. Looked in:\n${candidates.join('\n')}`);
  return found;
}

/** Launches a headless browser. Returns { newPage(url, opts), close() }. */
export async function launchBrowser() {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const profile = fs.mkdtempSync(path.join(TMP_DIR, 'browser-profile-'));
  const proc = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    '--enable-unsafe-swiftshader', '--window-size=1280,720', 'about:blank'
  ], { stdio: 'ignore' });

  const portFile = path.join(profile, 'DevToolsActivePort');
  let wsUrl = '';
  for (let i = 0; i < 150 && !wsUrl; i++) {
    await sleep(100);
    if (proc.exitCode !== null) throw new Error(`browser exited during startup (code ${proc.exitCode})`);
    if (!fs.existsSync(portFile)) continue;
    const lines = fs.readFileSync(portFile, 'utf8').split('\n');
    if (lines.length >= 2 && lines[1].trim()) wsUrl = `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`;
  }
  if (!wsUrl) {
    proc.kill();
    throw new Error('browser did not publish its DevTools port within 15 s');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('cannot connect to the DevTools port')), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const sessions = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.sessionId && sessions.has(msg.sessionId)) {
      sessions.get(msg.sessionId)(msg);
    }
  });
  const send = (method, params, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params: params || {}, sessionId }));
  });

  /**
   * opts.preload: script source that runs in the page before any page script (for fault injection).
   * The page object collects uncaught exceptions and console.error calls in `page.errors`.
   */
  async function newPage(url, opts) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (method, params) => send(method, params, sessionId);
    const errors = [];
    sessions.set(sessionId, (msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(`uncaught: ${(d.exception && d.exception.description) || d.text}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(`console.error: ${msg.params.args.map((a) => a.description || a.value).join(' ')}`);
      }
    });
    await cmd('Page.enable');
    await cmd('Runtime.enable');
    if (opts && opts.preload) await cmd('Page.addScriptToEvaluateOnNewDocument', { source: opts.preload });
    await cmd('Page.navigate', { url });

    const page = {
      errors,
      cmd,
      /** Evaluates an expression in the page and returns its value (promises are awaited). */
      async eval(expression) {
        const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) {
          const d = r.exceptionDetails;
          throw new Error(`page eval failed: ${(d.exception && d.exception.description) || d.text}\n  in: ${expression.slice(0, 200)}`);
        }
        return r.result.value;
      },
      /** Polls until the expression is truthy. Evaluation errors count as "not yet" (page still loading). */
      async waitFor(expression, timeoutMs, label) {
        const deadline = Date.now() + timeoutMs;
        let lastError = '';
        for (;;) {
          try {
            const v = await page.eval(expression);
            if (v) return v;
          } catch (err) {
            lastError = err.message;
          }
          if (Date.now() > deadline) {
            throw new Error(`timed out after ${timeoutMs} ms waiting for ${label || expression}${lastError ? `\n  last error: ${lastError}` : ''}\n  page errors: ${errors.join(' | ') || 'none'}`);
          }
          await sleep(100);
        }
      },
      /** A real (trusted) mouse click at CSS pixel coordinates. */
      async click(x, y) {
        const base = { x, y, button: 'left', clickCount: 1 };
        // Sent together for the same reason as in tap(): the release must not wait for a busy page.
        const down = cmd('Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed' }, base));
        const up = cmd('Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased' }, base));
        await down;
        await up;
      },
      /** Makes the page a touch device, so taps produce touch pointer events and clicks. */
      async enableTouch() {
        await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      },
      /** A real (trusted) finger tap at CSS pixel coordinates: pointer events arrive with pointerType "touch". */
      async tap(x, y) {
        // Both are sent before the first is answered. Otherwise a busy page (shader compile on the
        // software renderer) delays the release, and the tap turns into a long press.
        const down = cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        const up = cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await down;
        await up;
      },
      async reload() {
        await cmd('Page.reload');
      },
      /** Screenshot as a PNG file buffer. */
      async screenshotPng() {
        const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
        return Buffer.from(data, 'base64');
      },
      /** Screenshot as { width, height, pixels } with RGBA bytes. */
      async screenshot() {
        const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
        return decodePng(Buffer.from(data, 'base64'));
      },
      async close() {
        sessions.delete(sessionId);
        await send('Target.closeTarget', { targetId });
      }
    };
    return page;
  }

  async function close() {
    try {
      await send('Browser.close');
    } catch (_) {
      // The socket can close before the reply arrives; the process check below is what matters.
    }
    for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100);
    if (proc.exitCode === null) proc.kill();
    // The profile is this run's own temp folder. Windows can hold file locks briefly after exit.
    for (let i = 0; i < 10; i++) {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
        break;
      } catch (err) {
        if (i === 9) console.warn(`could not remove ${profile}: ${err.message}`);
        await sleep(300);
      }
    }
  }

  return { newPage, close };
}

/** Minimal PNG decoder: 8-bit RGB or RGBA, non-interlaced (what Chrome's screenshot produces). */
export function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const color = body[9];
      if (depth !== 8 || (color !== 2 && color !== 6) || body[12] !== 0) {
        throw new Error(`unsupported PNG (depth ${depth}, colour type ${color}, interlace ${body[12]})`);
      }
      channels = color === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      idat.push(body);
    }
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8Array(raw.buffer, raw.byteOffset + y * (stride + 1) + 1, stride).slice();
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let add;
      if (filter === 0) add = 0;
      else if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      } else throw new Error(`unknown PNG filter ${filter}`);
      line[i] = (line[i] + add) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      pixels[o] = line[x * channels];
      pixels[o + 1] = line[x * channels + 1];
      pixels[o + 2] = line[x * channels + 2];
      pixels[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    prev = line;
  }
  return { width, height, pixels };
}

/** Luma percentiles (0-255) over the whole image, sampled on a grid. */
export function lumaStats(img) {
  const values = [];
  const step = 4;
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const o = (y * img.width + x) * 4;
      values.push(0.2126 * img.pixels[o] + 0.7152 * img.pixels[o + 1] + 0.0722 * img.pixels[o + 2]);
    }
  }
  values.sort((a, b) => a - b);
  const at = (q) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return { p10: at(0.10), p50: at(0.50), p90: at(0.90), p99: at(0.99) };
}
