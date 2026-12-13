/*
 * Paripatra service worker TEMPLATE — makes the site installable (PWA)
 * and usable offline after the first visit.
 *
 * The Vite plugin `pwaServiceWorker` in vite.config.ts replaces the
 * BUILD_ASSETS token below with this build's hashed JS/CSS files and
 * emits the result as dist/sw.js (in dev it serves the template as-is
 * with an empty asset list). Precaching the build assets — not just the
 * stable shell URLs — is what lets a first visit work fully offline.
 *
 * Bump CACHE_VERSION whenever this file's logic changes; activation
 * deletes every cache that is not in CURRENT_CACHES.
 *
 * Strategies:
 *   - Navigations: network-first (fresh index.html after each deploy),
 *     falling back to the cached app shell, then /offline.html.
 *   - /assets/* (Vite content-hashed, immutable): cache-first.
 *   - /api/* (live feeds): network-first, falling back to the last
 *     successful response so headlines stay readable offline.
 *   - Other same-origin GETs (icons, manifest, images): cache-first.
 *   - Non-GET and cross-origin requests are left to the browser.
 */
const CACHE_VERSION = 'paripatra-v4';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const API_CACHE = `${CACHE_VERSION}-api`;
const CURRENT_CACHES = [STATIC_CACHE, RUNTIME_CACHE, API_CACHE];

const OFFLINE_URL = '/offline.html';
const APP_SHELL_URL = '/';
// Replaced at build time with this build's hashed /assets/*.js|css files.
const BUILD_ASSETS = /*__PWA_BUILD_ASSETS__*/[];
const PRECACHE_URLS = [
  ...BUILD_ASSETS,
  APP_SHELL_URL,
  OFFLINE_URL,
  '/faq.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon.svg',
  '/icon-180.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // Precache individually so one failed URL never blocks installation.
      await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
        } catch {
          // Navigation preload is a progressive enhancement only.
        }
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isCacheable(response) {
  return response && response.ok && (response.type === 'basic' || response.type === 'default');
}

// A failed cache write (quota, a Vary:* response, ...) must never turn a
// successful network response into an error the page sees.
async function putSafely(cache, request, response) {
  if (!isCacheable(response)) return;
  try {
    await cache.put(request, response.clone());
  } catch {
    // Caching is best-effort; the network response is returned regardless.
  }
}

async function networkFirst(request, cacheName, fallbackRequest, networkPromise) {
  const cache = await caches.open(cacheName);
  try {
    const preloaded = networkPromise ? await networkPromise : undefined;
    const response = preloaded || (await fetch(request));
    await putSafely(cache, request, response);
    return response;
  } catch (error) {
    const cached =
      (await cache.match(request)) ||
      (fallbackRequest ? await cache.match(fallbackRequest) : undefined);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheNames) {
  for (const cacheName of cacheNames) {
    const cached = await caches.match(request, { cacheName });
    if (cached) return cached;
  }
  const response = await fetch(request);
  await putSafely(await caches.open(RUNTIME_CACHE), request, response);
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(request, API_CACHE));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const preload = event.preloadResponse
            ? event.preloadResponse.catch(() => undefined)
            : undefined;
          return await networkFirst(request, STATIC_CACHE, APP_SHELL_URL, preload);
        } catch {
          const offline = await caches.match(OFFLINE_URL, { cacheName: STATIC_CACHE });
          return (
            offline || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } })
          );
        }
      })(),
    );
    return;
  }

  // Vite assets under /assets/ are content-hashed and immutable; icons and
  // the manifest are precached above. Cache-first is safe for both.
  event.respondWith(cacheFirst(request, [STATIC_CACHE, RUNTIME_CACHE]));
});
