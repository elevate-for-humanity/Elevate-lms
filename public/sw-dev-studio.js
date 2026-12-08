// Service Worker — Elevate Dev Studio (dedicated standalone PWA)
// Scope: /studio/ (registered by components/pwa/AdminHostedPwaRegistration.tsx
// via CanonicalPwaRegistration with application 'dev-studio').
//
// This worker exists so Dev Studio no longer shares the Admin app's
// service-worker lifecycle: Admin deploys restamp and replace sw-admin.js,
// which used to be the only worker covering /studio, so the installed Dev
// Studio's registration, caches, and update cycle churned with every Admin
// release. Like Elevate Phone's worker, the cache name is deliberately NOT
// build-stamped — this file changes only when the Dev Studio shell itself
// changes, so an Admin release cannot reset the standalone app.
//
// Fetch policy: the worker never intercepts. Dev Studio pages are
// authenticated, privileged (super_admin / admin only), and render live
// repository and task state; /api/ calls and RSC payloads go straight to
// the network. A pass-through listener is registered only so the app stays
// installable. The only assets precached are the app's own manifest and
// icons — never a page, never task data.
const CACHE_NAME = 'elevate-dev-studio-v1';
const PRECACHE_ASSETS = [
  '/manifest-dev-studio.json',
  '/install/dev-studio-192.png',
  '/install/dev-studio-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE_ASSETS.map(async (asset) => {
          const response = await fetch(asset, { cache: 'reload', redirect: 'follow' });
          if (response && response.ok && response.status === 200) {
            await cache.put(asset, response.clone());
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('elevate-dev-studio-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

// Pass-through only: never respondWith. Dev Studio must behave exactly like
// the network for pages, APIs and media — it is a live engineering surface,
// not an offline app.
self.addEventListener('fetch', () => {});

self.addEventListener('message', (event) => {
  const { type } = event.data || {};
  if (type === 'SKIP_WAITING') self.skipWaiting();
});
