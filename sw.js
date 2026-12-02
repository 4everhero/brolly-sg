// Service worker: cache the app shell so the page opens even when signal is bad.
// Wah lau, service worker again. I really not good at this one leh, but try lor.
const CACHE = 'brolly-sg-v3'; // bumped so the old cache gets thrown away
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
// Review fix: network-first with NO timeout meant a "one bar of signal" connection hangs for ages before the
// cache kicks in, which is exactly when this service worker is supposed to help. Now give network 3 sec only.
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Only touch our own files. API calls go straight to the network (app.js does its own caching).
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  e.respondWith((async () => {
    // Network first so updates show up. Only keep good responses (no caching 404 pages lah).
    const network = fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    });
    network.catch(() => {}); // if we already answered from cache, don't let a late failure complain

    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
    } catch { /* offline, fall through to cache */ }

    const cached = await caches.match(e.request);
    if (cached) return cached;
    // Only a page navigation may fall back to the app shell. Review fix: before, a missing script or icon
    // also got index.html back, and the browser tried to run HTML as JavaScript. Aiyo.
    if (e.request.mode === 'navigate') {
      const shell = await caches.match('index.html');
      if (shell) return shell;
    }
    return network; // nothing cached, so just keep waiting for the network
  })());
});
