// PokéBinder Service Worker — build-time versioned app shell & hashed assets cache.
// Never caches /api/, /uploads/ or external TCGdex prices so collection data & market prices stay live.
const VERSION = __POKEBINDER_BUILD__;
const SHELL = __POKEBINDER_SHELL__;
const ASSETS = __POKEBINDER_ASSETS__;

const SHELL_CACHE = 'pokebinder-shell-' + VERSION;
const ASSET_CACHE = 'pokebinder-assets';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('pokebinder-shell-') && name !== SHELL_CACHE) {
          await caches.delete(name);
        }
        if (!name.startsWith('pokebinder-')) {
          await caches.delete(name);
        }
      }
      const assets = await caches.open(ASSET_CACHE);
      const keep = new Set(ASSETS);
      for (const req of await assets.keys()) {
        if (!keep.has(new URL(req.url).pathname)) {
          await assets.delete(req);
        }
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('/', copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(async () => (await caches.match('/')) || Response.error())
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/card-visual-')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && res.type === 'basic') {
              const copy = res.clone();
              caches.open(ASSET_CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
            }
            return res;
          })
      )
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(async () => (await caches.match(req)) || Response.error()));
  }
});
