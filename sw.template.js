/*
 * Vite injects the files and revision of the offline shell. Each build can
 * install alongside the active shell without replacing its HTML mid-update.
 * Bump CACHE_VERSION for changes to the feed cache format or policy.
 */
const CACHE_VERSION = 'paripatra-v8';
const STATIC_CACHE = `${CACHE_VERSION}-static-__PWA_SHELL_REVISION__`;
const API_CACHE = `${CACHE_VERSION}-api`;
const MAX_EXTRA_PAGES = 24;
const MAX_SEARCH_ENTRIES = 12;
const PUBLICATIONS = ['/data/department-news.json', '/data/reports-index.json', '/data/reports-search.json', '/data/reports.json', '/data/statistics.json', '/data/statistics-index.json'];
const REPORT_META_RE = /^\/data\/reports-meta\/\d+\.json$/;
const FIRST_PAGES = new Set([
  ...PUBLICATIONS,
  ...['safety', 'banking', 'health', 'education', 'transport', 'energy', 'tech']
    .map(topic => '/api/updates?topic=' + topic),
  '/api/updates', '/api/updates?department=Tender', '/api/ipo', '/api/loksewa?page=1',
]);
const FEEDS = {
  '/api/updates': ['department', 'cursor', 'limit', 'topic'],
  '/api/ipo': ['cursor'],
  '/api/loksewa': ['page'],
  '/api/search': ['q'],
};

const OFFLINE_URL = '/offline.html';
const APP_SHELL_URL = '/news';
const BUILD_ASSETS = /*__PWA_BUILD_ASSETS__*/[];
const PRECACHE_URLS = [
  ...BUILD_ASSETS,
  APP_SHELL_URL,
  OFFLINE_URL,
  '/faq.html',
  '/tools.html',
  '/map.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon.svg',
  '/icon-180.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    const request = (path, mode = 'reload') =>
      new Request(new URL(path, self.location.origin), { cache: mode, redirect: 'error' });
    // A broken deploy must not replace the previous working shell.
    // Content-hashed build assets are immutable, so reuse the HTTP cache on reinstall.
    await cache.addAll([
      request(APP_SHELL_URL),
      ...BUILD_ASSETS.map((path) => request(path, 'default')),
    ]);
    await Promise.allSettled(PRECACHE_URLS
      .filter((path) => path !== APP_SHELL_URL && !BUILD_ASSETS.includes(path))
      .map((path) => cache.add(request(path))));
    await self.skipWaiting();
  })());
});

// An open News tab can request its first lazy Reports chunk after an update.
// Check newest first, skipping empty caches left by failed installations.
async function previousBuild(names, path) {
  for (const name of names.slice().reverse()) {
    if (name === STATIC_CACHE || !name.startsWith(`${CACHE_VERSION}-static-`)) continue;
    const cached = await match(name, path);
    if (cached) return { name, cached };
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    // The shell and its modules were installed atomically with addAll.
    const previous = await previousBuild(cacheNames, APP_SHELL_URL);
    await Promise.all(cacheNames
      .filter((name) => /^paripatra-v\d+-/.test(name) &&
        name !== STATIC_CACHE && name !== previous?.name && name !== API_CACHE)
      .map((name) => caches.delete(name)));
    if (self.registration.navigationPreload) {
      try {
        await self.registration.navigationPreload.enable();
      } catch {
        // Navigation preload is a progressive enhancement only.
      }
    }
    await self.clients.claim();
    // A direct first visit can fetch the directory before a worker controls it.
    // Reuse the HTTP cache for that visit without fetching reports for News.
    const clients = await self.clients.matchAll({ type: 'window' });
    const paths = new Set();
    for (const client of clients) {
      const section = new URL(client.url).pathname.match(/^\/(reports|statistics)\/?$/)?.[1];
      if (section) paths.add('/data/' + section + '-index.json');
    }
    await Promise.allSettled([...paths].map(async path => {
      if (await match(API_CACHE, path)) return;
      const response = await fetch(new URL(path, self.location.origin));
      await storePublicJson(path, response);
    }));
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function match(cacheName, path) {
  return caches.match(path, { cacheName }).catch(() => undefined);
}

async function putSafely(key, response) {
  try {
    const cache = await caches.open(API_CACHE);
    if (!response) {
      await cache.delete(key);
      return;
    }
    await cache.put(key, response);
    if (FIRST_PAGES.has(key)) return;
    const isSearchKey = key.startsWith('/api/search');
    const bucket = (await cache.keys()).filter(({ url }) => {
      const { pathname, search } = new URL(url);
      const entryKey = pathname + search;
      if (FIRST_PAGES.has(entryKey)) return false;
      return isSearchKey ? pathname === '/api/search' : pathname !== '/api/search';
    });
    const limit = isSearchKey ? MAX_SEARCH_ENTRIES : MAX_EXTRA_PAGES;
    await Promise.all(bucket.slice(0, -limit).map((request) => cache.delete(request)));
  } catch {
    // Quota, storage permissions and Vary:* must never block the network result.
  }
}

function snapshot(cached) {
  const headers = new Headers(cached.headers);
  headers.set('X-Paripatra-Snapshot', '1');
  headers.set('Cache-Control', 'no-store');
  return new Response(cached.body, { headers });
}

async function feedResponse(event, key) {
  let response;
  try {
    response = await fetch(event.request);
  } catch (error) {
    const cached = await match(API_CACHE, key);
    if (cached) return snapshot(cached);
    throw error;
  }
  if (response.status >= 500) {
    const cached = await match(API_CACHE, key);
    // Brief outages can use recent headlines. Only show older snapshots offline.
    if (cached && Date.now() - Date.parse(cached.headers.get('date')) < 86_400_000) return snapshot(cached);
  }
  if (isTopicKey(key) && response.headers.get('x-paripatra-fallback') === '1') {
    const cached = await match(API_CACHE, key);
    // Prefer the reader's saved live topic copy over a temporary indexed fallback.
    if (cached) return snapshot(cached);
    return response;
  }
  event.waitUntil(storePublicJson(key, response));
  return response;
}

function isTopicKey(key) {
  const url = new URL(key, self.location.origin);
  return url.pathname === '/api/updates' && url.searchParams.has('topic');
}

async function storePublicJson(key, response) {
  const policy = response.headers.get('cache-control') || '';
  if (response.status === 200 && !response.redirected &&
      /^application\/json\b/i.test(response.headers.get('content-type') || '')) {
    // A formerly public feed may now forbid storage. Retire its old snapshot,
    // except stale indexed topic fallbacks emitted on transient upstream errors.
    const restricted = /\b(no-store|private|no-cache)\b/i.test(policy);
    if (restricted) {
      if (isTopicKey(key) && response.headers.get('x-paripatra-fallback') === '1') return;
      await putSafely(key, null);
      return;
    }
    await putSafely(key, response.clone());
  }
}

async function navigationResponse(event, pathname) {
  const reader = pathname.match(/^\/(reports|statistics|calendar|calander)\/?$/);
  const readerShell = reader ? '/' + (reader[1] === 'calander' ? 'calendar' : reader[1]) + '.html' : null;
  let response;
  try {
    response = (await event.preloadResponse?.catch(() => undefined)) || await fetch(event.request);
    if (response.status < 500) {
      if (readerShell && response.status === 200 &&
          /^text\/html\b/i.test(response.headers.get('content-type') || '') &&
          !response.headers.has('set-cookie') &&
          !/\b(no-store|private)\b/i.test(response.headers.get('cache-control') || '')) {
        const copy = response.clone();
        event.waitUntil(caches.open(STATIC_CACHE)
          .then(cache => cache.put(readerShell, copy)).catch(() => {}));
      }
      return response;
    }
  } catch {
    // Fall through to the installed shell when offline.
  }
  const page = pathname.match(/^\/(faq|tools|map)(?:\.html|\/)?$/);
  const shell = page ? `/${page[1]}.html` : readerShell || APP_SHELL_URL;
  const cached = await match(STATIC_CACHE, shell);
  if (cached && !cached.redirected) return cached;
  if (readerShell) {
    const offlinePage = await match(STATIC_CACHE, OFFLINE_URL);
    if (offlinePage && !offlinePage.redirected) return offlinePage;
  }
  return response || (await match(STATIC_CACHE, OFFLINE_URL)) ||
    new Response('You are offline.', { status: 503 });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.cache === 'no-store' ||
      /\bno-store\b/i.test(request.headers.get('cache-control') || '')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    // Only public feeds are eligible. PDF scans and other APIs bypass Cache Storage.
    const fields = FEEDS[url.pathname];
    if (!fields || request.headers.has('authorization')) return;
    const params = new URLSearchParams();
    for (const field of fields) {
      const raw = url.searchParams.get(field);
      const value = url.pathname === '/api/search' && field === 'q' ? raw?.trim() : raw;
      if (value) params.set(field, value);
    }
    const key = url.pathname + (params.size ? '?' + params : '');
    event.respondWith(feedResponse(event, key));
  } else if (!url.search && (PUBLICATIONS.includes(url.pathname) || REPORT_META_RE.test(url.pathname)) && !request.headers.has('authorization')) {
    event.respondWith(feedResponse(event, url.pathname));
  } else if (request.mode === 'navigate') {
    event.respondWith(navigationResponse(event, url.pathname));
  } else if (!url.search && PRECACHE_URLS.includes(url.pathname)) {
    // Match the same URL-only request used during install. A module's Origin
    // header can differ from the install fetch on hosts serving Vary: Origin.
    event.respondWith(match(STATIC_CACHE, url.pathname).then((cached) => cached || fetch(request)));
  } else if (!url.search && /^\/assets\/[^/]+-[\w-]+\.(js|css)$/.test(url.pathname)) {
    // Match only the exact hashed asset. Never mix modules from different
    // builds or fall back to old HTML, data or unversioned files.
    event.respondWith((async () => {
      const previous = await previousBuild(await caches.keys().catch(() => []), url.pathname);
      return previous?.cached || fetch(request);
    })());
  }
});
