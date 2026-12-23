// Service Worker — Admin Domain
// elevate-admin-b19949c20245 replaced at build time by scripts/stamp-sw.mjs.
const CACHE_VERSION = 'elevate-admin-b19949c20245';
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const PRECACHE_ASSETS = [
  '/offline.html',
  '/manifest-admin.json',
  '/icon-192.png',
  '/icon-512.png',
];

// Only these account-independent install files may serve a document offline.
const WORKSPACE_FILES = new Map([
  ['/install/dev-studio.html', 'text/html'],
  ['/install/course-builder.html', 'text/html'],
  ['/install/workspace.js', 'javascript'],
  ['/install/workspace.css', 'text/css'],
]);

async function workspaceFile(path) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(path);
  if (cached) return cached;
  const response = await fetch(path, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!isCacheableResponse(response) ||
      !response.headers.get('content-type')?.includes(WORKSPACE_FILES.get(path))) {
    throw new Error('Unexpected workspace asset: ' + path);
  }
  await cache.put(path, response.clone());
  return response;
}

function isCacheableResponse(response) {
  return Boolean(
    response &&
      response.status === 200 &&
      response.ok &&
      !response.redirected &&
      response.type !== 'opaqueredirect',
  );
}

async function safeCachePut(cache, request, response) {
  if (!isCacheableResponse(response)) return;
  try {
    await cache.put(request, response.clone());
  } catch (error) {
    console.warn('[SW-admin] Cache put skipped:', error?.message || String(error));
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await Promise.allSettled([...WORKSPACE_FILES.keys()].map(workspaceFile));
      const results = await Promise.allSettled(
        PRECACHE_ASSETS.map(async (asset) => {
          const req = new Request(asset, { cache: 'reload', redirect: 'follow' });
          const res = await fetch(req);
          if (!isCacheableResponse(res)) return;
          await safeCachePut(cache, req, res);
        }),
      );
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length) console.warn('[SW-admin] Optional precache failures:', failures.length);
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
          .filter((name) => name.startsWith('elevate-admin-') && !name.startsWith(CACHE_VERSION))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then(async (response) => {
      await safeCachePut(cache, request, response);
      return response;
    })
    .catch(() => null);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (WORKSPACE_FILES.has(url.pathname)) {
    event.respondWith(workspaceFile(url.pathname).catch(() => new Response(
      'Open the app while connected to prepare it for offline use.',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    )));
    return;
  }

  // Admin pages are authenticated and may contain sensitive records. Do not
  // intercept document navigation: if both the network request and optional
  // offline cache fail, respondWith can resolve without a Response and Android
  // Chromium displays ERR_FAILED. Let the browser own redirects, retry, and
  // its native offline handling instead.
  if (request.mode === 'navigate') return;

  if (
    request.headers.has('range') ||
    request.headers.get('RSC') === '1' ||
    url.searchParams.has('_rsc') ||
    url.pathname.startsWith('/api/') ||
    /\/(?:login|logout|unauthorized)(?:\/|$)/.test(url.pathname)
  ) {
    return;
  }

  if (/^\/_next\/(?:static|data)\//.test(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-store', redirect: 'follow' }));
    return;
  }

  const isStaticAsset =
    /\.(?:woff2?|ttf|eot|png|jpe?g|webp|avif|gif|svg|ico)$/i.test(url.pathname) ||
    url.pathname.startsWith('/images/') ||
    url.pathname.startsWith('/icons/');

  if (!isStaticAsset) return;
  event.respondWith(staleWhileRevalidate(request).then((response) => response || fetch(request)));
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Elevate Admin', body: event.data.text() };
  }

  // Call-wake pushes (lib/phone/call-wake.ts) carry data.type 'incoming_call'.
  // They are not ordinary notifications: the phone must buzz hard, the alert
  // must stay on screen until tapped, and the click must land on the phone
  // page in wake mode so the call can be answered.
  const payload = data && typeof data.data === 'object' && data.data ? data.data : {};
  const isCallWake = payload.type === 'incoming_call' || data.type === 'incoming_call';

  if (isCallWake) {
    const callId = typeof payload.callId === 'string' ? payload.callId : '';
    const options = {
      body: data.body || 'Tap to open your phone and answer.',
      icon: '/icon-192.png',
      badge: '/icon-96.png',
      vibrate: data.vibrate || [400, 200, 400, 200, 400, 200, 400],
      tag: data.tag || (callId ? `incoming-call-${callId}` : 'incoming-call'),
      renotify: true,
      requireInteraction: true,
      data: {
        url: data.url || '/phone/dial-pad?wake=1',
        type: 'incoming_call',
        callId,
        extension: typeof payload.extension === 'string' ? payload.extension : '',
        caller: typeof payload.caller === 'string' ? payload.caller : '',
      },
    };
    event.waitUntil(
      (async () => {
        // The wake goes to every device of the owner; a device whose phone
        // window is already focused rings in-app and needs no second alert.
        // The install page has no call receiver, so it never suppresses.
        const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        const phoneFocused = windowClients.some((client) => {
          try {
            const pathname = new URL(client.url).pathname;
            return client.focused && client.visibilityState === 'visible' && pathname.startsWith('/phone/') && pathname !== '/phone/install';
          } catch {
            return false;
          }
        });
        if (phoneFocused) return;
        await self.registration.showNotification(data.title || 'Incoming call', options);
      })(),
    );
    return;
  }

  const options = {
    body: data.body || 'You have a new notification',
    silent: data.silent === true,
    icon: '/icon-192.png',
    badge: '/icon-96.png',
    ...(data.silent === true ? {} : { vibrate: data.vibrate || [100, 50, 100] }),
    tag: data.tag || 'elevate-admin',
    renotify: true,
    requireInteraction: data.requireInteraction === true || data.important === true,
    data: { url: data.url || '/', type: data.type },
    actions: data.actions || [],
  };

  event.waitUntil(self.registration.showNotification(data.title || 'Elevate Admin', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  event.waitUntil(
    (async () => {
      // Fastest path to the call: focus an app window that is already open
      // and navigate it straight to the target (for a call wake, the phone
      // page in wake mode) instead of cold-opening a new window.
      const targetUrl = new URL(target, self.location.origin);
      const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windowClients) {
        if (new URL(client.url).origin !== targetUrl.origin) continue;
        try {
          await client.focus();
        } catch {
          continue;
        }
        if ('navigate' in client) {
          try {
            await client.navigate(targetUrl.href);
          } catch {
            // The focused window is already usable; navigation is a shortcut.
          }
        }
        return;
      }
      await clients.openWindow(targetUrl.href);
    })(),
  );
});

self.addEventListener('message', (event) => {
  const { type } = event.data || {};
  if (type === 'PREPARE_WORKSPACE' && event.ports[0]) {
    event.waitUntil(Promise.all([...WORKSPACE_FILES.keys()].map(workspaceFile))
      .then(() => event.ports[0].postMessage({ ready: true }))
      .catch(() => event.ports[0].postMessage({ ready: false })));
  }
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'GET_CACHE_SIZE') {
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.keys())
      .then((keys) => {
        event.source?.postMessage({ type: 'CACHE_SIZE', payload: { static: keys.length } });
      });
  }
});
