/*
 * Hearth offline copy. Network first: a normal load always gets the newest files. The cached copy is
 * used only when the network fails, answers with a server error, or does not answer in time.
 * Cache keys ignore the query string, so ?debug=1 and friends share one copy.
 */
const CACHE = 'hearth-offline-v1';
const NETWORK_TIMEOUT_MS = 8000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function keyOf(url) {
  const u = new URL(url);
  return u.origin + u.pathname;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network timeout')), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

async function respond(request) {
  const key = keyOf(request.url);
  let cache;
  let cached;
  try {
    cache = await caches.open(CACHE);
    cached = await cache.match(key);
  } catch (err) {
    // Cache storage itself is broken: behave as if this worker were not installed.
    console.warn('hearth sw: cache unavailable', err);
    return fetch(request);
  }
  let response;
  try {
    // Without a cached copy there is nothing to fall back to, so wait for the network as usual.
    response = await (cached ? withTimeout(fetch(request), NETWORK_TIMEOUT_MS) : fetch(request));
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
  if (response.ok) {
    // Keeping a copy is best effort. A full disk must not turn a good network answer into a failure.
    try {
      await cache.put(key, response.clone());
    } catch (err) {
      console.warn('hearth sw: could not cache', key, err);
    }
    return response;
  }
  return (cached && response.status >= 500) ? cached : response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'precache' || !Array.isArray(data.urls)) return;
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all(data.urls.map(async (url) => {
    if (new URL(url).origin !== self.location.origin) return;
    const key = keyOf(url);
    if (await cache.match(key)) return;
    const response = await fetch(key, { cache: 'no-cache' });
    if (response.ok) await cache.put(key, response);
  }))));
});
