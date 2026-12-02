/**
 * Registers sw.js so an automatic reload still finds the page when the network is down.
 * Without it, a reload while offline ends on the browser's error page and nothing can recover.
 *
 * Active on https. On localhost only with ?sw=1, because a service worker on a shared dev port
 * keeps serving this page to whatever project uses the port next.
 */
export function shouldUseOfflineCache(loc) {
  if (loc.protocol === 'https:') return true;
  const local = loc.hostname === 'localhost' || loc.hostname === '127.0.0.1';
  return loc.protocol === 'http:' && local && /[?&]sw=1(?:&|$)/.test(loc.search || '');
}

export function registerOfflineCache(env) {
  const win = env.window;
  const log = env.log;
  const nav = win.navigator;
  if (!nav.serviceWorker || !shouldUseOfflineCache(win.location)) return;

  // The list of files to keep is what this page actually loaded, not a hand-written list.
  const loadedUrls = () => {
    const urls = [win.location.origin + win.location.pathname];
    for (const e of win.performance.getEntriesByType('resource')) {
      if (e.name.indexOf(win.location.origin + '/') === 0) urls.push(e.name.split('#')[0]);
    }
    return Array.from(new Set(urls));
  };

  const start = () => {
    nav.serviceWorker.register('./sw.js').then(() => nav.serviceWorker.ready).then((reg) => {
      if (reg.active) reg.active.postMessage({ type: 'precache', urls: loadedUrls() });
    }).catch((err) => {
      log.record('offline-cache', `not available: ${(err && err.message) || err}`);
    });
  };
  if (win.document.readyState === 'complete') start();
  else win.addEventListener('load', start, { once: true });
}
