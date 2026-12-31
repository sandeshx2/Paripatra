import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');
const origin = 'https://paripatra.test';
const key = request => new URL(request.url ?? request, origin).href;

function worker(stores = new Map()) {
  const handlers = {};
  const caches = {
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(request, { cacheName }) { return stores.get(cacheName)?.get(key(request))?.clone(); },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async keys() { return [...entries.keys()].map(url => new Request(url)); },
        async put(request, response) { entries.set(key(request), response); },
        async delete(request) { return entries.delete(key(request)); },
        async add(request) {
          const { pathname } = new URL(request.url);
          assert.equal(request.cache, pathname.startsWith('/assets/') ? 'default' : 'reload');
          assert.equal(request.redirect, 'error');
          entries.set(key(request), new Response(pathname));
        },
        async addAll(requests) { await Promise.all(requests.map(r => this.add(r))); },
      };
    },
  };
  const self = {
    location: { origin }, registration: {}, clients: { claim() {}, async matchAll() { return []; } }, skipWaiting() {},
    addEventListener(type, handler) { handlers[type] = handler; },
  };
  const env = { self, caches, URL, URLSearchParams, Request, Response, Headers, fetch: offline };
  runInNewContext(source, env);
  async function dispatch(type, request, preloadResponse) {
    const writes = [];
    let result;
    handlers[type]({
      request, preloadResponse, waitUntil(task) { writes.push(task); }, respondWith(task) { result = task; },
    });
    const response = await result;
    await Promise.all(writes);
    return response;
  }
  return {
    env, stores, dispatch,
    get(path, options = {}) {
      return dispatch('fetch', { url: origin + path, method: 'GET', headers: new Headers(), ...options });
    },
  };
}

function offline() { throw new Error('offline'); }
function headlines(policy = 'public', date = new Date()) {
  return new Response('{"items":[]}', {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': policy, Date: date.toUTCString() },
  });
}

test('offline topics remain separate from each other and from the general headlines', async () => {
  const { get, env } = worker();
  env.fetch = request => Response.json({ topic: new URL(request.url).searchParams.get('topic') });
  const feeds = ['/api/updates', '/api/updates?topic=banking', '/api/updates?topic=health'];
  for (const path of feeds) await get(path);
  env.fetch = offline;
  for (const path of feeds) {
    const response = await get(path);
    assert.ok(response.headers.has('X-Paripatra-Snapshot'));
    assert.equal((await response.json()).topic, new URL(path, origin).searchParams.get('topic'));
  }
  await assert.rejects(get('/api/updates?topic=safety'), /offline/);
});

test('stale topic fallbacks preserve offline cache while genuine no-store/private purge it', async () => {
  const { get, env } = worker();
  const topicPath = '/api/updates?topic=banking';
  const generalPath = '/api/updates';
  env.fetch = () => Response.json({ source: 'live', items: [] }, {
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
  await get(topicPath);
  await get(generalPath);

  // Transient upstream failure returns a 200 fallback with no-store and X-Paripatra-Fallback: 1.
  // The worker prefers the reader's saved live copy and leaves it cached for offline use.
  env.fetch = () => Response.json({ source: 'fallback', stale: true, items: [] }, {
    headers: { 'Cache-Control': 'no-store', 'X-Paripatra-Fallback': '1' },
  });
  const staleRes = await get(topicPath);
  assert.equal(staleRes.headers.get('X-Paripatra-Snapshot'), '1');
  assert.equal((await staleRes.json()).source, 'live');
  // Non-topic feeds still purge on no-store even if fallback header is set.
  await get(generalPath);

  env.fetch = offline;
  const kept = await get(topicPath);
  assert.ok(kept.headers.has('X-Paripatra-Snapshot'));
  assert.equal((await kept.json()).source, 'live');
  await assert.rejects(get(generalPath), /offline/);

  // With no saved copy yet, a fallback passes straight through without writing to cache.
  const coldTopic = '/api/updates?topic=health';
  env.fetch = () => Response.json({ source: 'fallback', stale: true, items: [] }, {
    headers: { 'Cache-Control': 'no-store', 'X-Paripatra-Fallback': '1' },
  });
  const coldRes = await get(coldTopic);
  assert.equal(coldRes.headers.has('X-Paripatra-Snapshot'), false);
  assert.equal((await coldRes.json()).source, 'fallback');
  env.fetch = offline;
  await assert.rejects(get(coldTopic), /offline/);

  // Genuine upstream no-store / private on a topic (even if JSON says stale: true) must purge.
  for (const [policy, body] of [
    ['no-store', { items: [], stale: false }],
    ['no-store', { items: [], stale: true }],
    ['private', { items: [] }],
  ]) {
    env.fetch = () => Response.json({ source: 'live', items: [] }, {
      headers: { 'Cache-Control': 'public, max-age=300' },
    });
    await get(topicPath);
    env.fetch = () => Response.json(body, { headers: { 'Cache-Control': policy } });
    await get(topicPath);
    env.fetch = offline;
    await assert.rejects(get(topicPath), /offline/, `purges on ${policy}`);
  }
});

test('worker installs a versioned shell without accumulating URLs or deleting unrelated caches', async () => {
  const { dispatch, get, env, stores } = worker();
  const lifecycle = [];
  env.self.skipWaiting = () => lifecycle.push('skipWaiting');
  env.self.clients.claim = () => lifecycle.push('claim');
  await env.caches.open('another-app');
  await env.caches.open('paripatra-v4-runtime');
  await dispatch('install');
  await dispatch('activate');
  assert.deepEqual(lifecycle, ['skipWaiting', 'claim']);
  assert.ok(stores.has('another-app'));
  assert.ok(!stores.has('paripatra-v4-runtime'));
  const shell = [...stores.values()].find(cache => cache.has(origin + '/news'));
  for (const path of ['/offline.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']) {
    assert.ok(shell.has(origin + path), `precaches ${path}`);
  }
  assert.ok(![...shell.keys()].some(url => new URL(url).pathname.startsWith('/api/')));
  const size = shell.size;
  env.fetch = () => new Response('online');
  for (let i = 0; i < 50; i++) {
    await get('/?sort=top&ref=' + i, { mode: 'navigate' });
  }
  assert.equal(shell.size, size);
  env.fetch = offline;
  assert.equal(await (await get('/?sort=latest', { mode: 'navigate' })).text(), '/news');
  // A newly added standalone entry must not silently fall back to News.
  const pages = (await readdir(new URL('../', import.meta.url)))
    .filter(name => name.endsWith('.html') && !['index.html', 'feed-frame.html'].includes(name));
  for (const file of pages) {
    const clean = '/' + file.slice(0, -5);
    for (const path of [clean, clean + '/', '/' + file]) {
      assert.equal(await (await get(path, { mode: 'navigate' })).text(), '/' + file, path);
    }
  }
  assert.equal(await get('/api/pdf?file=big'), undefined);
  assert.equal(await get('/unrelated'), undefined);
});

test('open apps can load the previous Reports chunk after an update, even after worker restart', async () => {
  const { dispatch, env, stores } = worker();
  const oldName = 'paripatra-v8-static-0000000000000001';
  const previousName = 'paripatra-v8-static-0000000000000002';
  const chunk = '/assets/ReportsSection-previous.js';
  const oldest = await env.caches.open(oldName);
  await oldest.put('/news', new Response('oldest HTML'));
  const previous = await env.caches.open(previousName);
  await previous.put(chunk, new Response('previous reports'));
  await previous.put('/news', new Response('old HTML'));
  await previous.put('/data/reports.json', new Response('old data'));
  await env.caches.open('paripatra-v8-static-incomplete');
  await dispatch('install');
  await dispatch('activate');
  assert.ok(!stores.has(oldName));
  assert.ok(!stores.has('paripatra-v8-static-incomplete'));
  assert.ok(stores.has(previousName));

  // Restart with only Cache Storage persisted.
  const restarted = worker(stores);
  const { get } = restarted;
  assert.equal(await (await get(chunk)).text(), 'previous reports');
  assert.equal(await (await get('/news', { mode: 'navigate' })).text(), '/news');
  await assert.rejects(get('/data/reports.json'), /offline/);
  assert.equal(await get(chunk + '?preview'), undefined);
  restarted.env.fetch = () => new Response('network');
  assert.equal(await (await get('/assets/ReportsSection-unknown.js')).text(), 'network');
});

test('worker serves recent headlines on 5xx, respects explicit errors and ignores non-cacheable responses', async () => {
  const { get, env } = worker();
  env.fetch = () => headlines();
  await get('/api/updates?utm_source=ref');
  await get('/api/search?q=tender&utm_source=ref');
  await get('/api/ipo');
  env.fetch = () => headlines('no-store');
  await get('/api/ipo');
  env.fetch = () => headlines('public', new Date(0));
  await get('/api/loksewa?page=1');
  env.fetch = () => new Response('<html>error</html>');
  await get('/api/updates');
  env.fetch = () => new Response('error', { status: 503 });
  const fallback = await get('/api/updates');
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get('X-Paripatra-Snapshot'), '1');
  assert.equal(fallback.headers.get('Cache-Control'), 'no-store');
  assert.equal((await get('/api/loksewa?page=1')).status, 503);
  assert.equal((await get('/api/ipo')).status, 503);
  env.fetch = () => new Response('error', { status: 404 });
  assert.equal((await get('/api/updates')).status, 404);
  env.fetch = offline;
  await assert.rejects(get('/api/ipo'), /offline/);
  assert.equal((await get('/api/loksewa?page=1')).status, 200);
  assert.equal((await get('/api/search?q=tender')).status, 200);
  assert.equal((await get('/api/search?q=%20tender%20')).status, 200);
  assert.deepEqual(await (await get('/api/updates')).json(), { items: [] });
});

test('cursor eviction preserves first pages and search cache stays separate', async () => {
  const { get, env, stores } = worker();
  env.fetch = () => headlines();
  const first = ['/api/updates', '/api/updates?department=Tender', '/api/ipo', '/api/loksewa?page=1'];
  for (const path of first) await get(path);
  for (let i = 0; i < 100; i++) await get('/api/updates?cursor=' + i);
  for (let i = 0; i < 20; i++) await get('/api/search?q=term' + i);
  const cache = [...stores.values()][0];
  assert.equal(cache.size, 24 + 12 + first.length);
  env.fetch = offline;
  for (const path of first) assert.equal((await get(path)).status, 200);
  await assert.rejects(get('/api/updates?cursor=0'), /offline/);
  assert.equal((await get('/api/updates?cursor=99')).status, 200);
  await assert.rejects(get('/api/search?q=term0'), /offline/);
  assert.equal((await get('/api/search?q=term19')).status, 200);
  env.caches.open = async () => { throw new Error('quota'); };
  env.fetch = () => headlines();
  assert.equal((await get('/api/ipo')).status, 200);
});

test('offline navigation uses a direct shell and skips redirected responses', async () => {
  const { dispatch, get, env, stores } = worker();
  const { redirects, rewrites } = JSON.parse(await readFile('server/routes.json', 'utf8'));
  await dispatch('install');
  const cache = [...stores.values()][0];
  assert.ok(cache.has(origin + '/news'));
  assert.ok(!cache.has(origin + '/'));
  assert.ok(!redirects.some(rule => rule.source === '/news'));
  assert.ok(rewrites.some(rule => rule.source === '/news' && rule.destination === '/index.html' && !rule.has));
  const preloaded = new Response('preloaded');
  const request = { url: origin + '/news', method: 'GET', mode: 'navigate', headers: new Headers() };
  assert.equal(await dispatch('fetch', request, Promise.resolve(preloaded)), preloaded);
  env.fetch = () => new Response('outage', { status: 503 });
  assert.equal(await (await get('/reports', { mode: 'navigate' })).text(), '/offline.html');
  env.fetch = offline;
  cache.set(origin + '/news', { clone: () => ({ redirected: true }) });
  assert.equal(await (await get('/reports', { mode: 'navigate' })).text(), '/offline.html');
});

test('offline reader navigation restores its own previously visited HTML', async () => {
  const { dispatch, get, env } = worker();
  await dispatch('install');
  env.fetch = () => new Response('<h1>Nepal statistics</h1>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  const route = { url: origin + '/statistics', method: 'GET', mode: 'navigate', headers: new Headers() };
  await dispatch('fetch', route);
  env.fetch = offline;
  assert.equal(await (await get('/statistics/', { mode: 'navigate' })).text(), '<h1>Nepal statistics</h1>');
  assert.equal(await (await get('/reports', { mode: 'navigate' })).text(), '/offline.html');
});

test('report and department snapshots remain available offline after cursor eviction', async () => {
  const { dispatch, get, env } = worker();
  await dispatch('install');
  env.self.clients.matchAll = async () => [{ url: origin + '/reports/' }, { url: origin + '/statistics/' }];
  const warmed = [];
  env.fetch = (req) => {
    warmed.push(new URL(req instanceof Request ? req.url : req).pathname);
    return Response.json([{ title: 'Initial' }]);
  };
  await dispatch('activate');
  assert.deepEqual(warmed.sort(), ['/data/reports-index.json', '/data/statistics-index.json']);
  env.fetch = offline;
  assert.deepEqual(await (await get('/data/reports-index.json')).json(), [{ title: 'Initial' }]);
  assert.deepEqual(await (await get('/data/statistics-index.json')).json(), [{ title: 'Initial' }]);
  const path = '/data/reports.json';
  env.fetch = () => Response.json([{ title: 'Updated' }], { headers: { Date: new Date().toUTCString() } });
  await get(path);
  await get('/data/statistics.json');
  await get('/data/statistics-index.json');
  await get('/data/department-news.json');
  for (let i = 0; i < 30; i++) await get('/api/updates?cursor=' + i);
  env.fetch = () => new Response('outage', { status: 503 });
  assert.deepEqual(await (await get(path)).json(), [{ title: 'Updated' }]);
  env.fetch = offline;
  for (const url of [path, '/data/statistics.json', '/data/statistics-index.json', '/data/department-news.json']) {
    assert.deepEqual(await (await get(url)).json(), [{ title: 'Updated' }]);
  }
  assert.equal(await get('/data/other.json'), undefined);
  assert.equal(await get(path + '?preview'), undefined);
});

test('precache hits use install keys even when module requests include Origin', async () => {
  const { dispatch, get, env } = worker();
  await dispatch('install');
  const match = env.caches.match;
  env.caches.match = async (request, options) => {
    if (request.headers?.has('Origin')) return undefined; // Vary: Origin
    return match(request, options);
  };
  const path = source.match(/"(\/assets\/main-[^"]+\.js)"/)[1];
  const result = await get(path, { mode: 'cors', headers: new Headers({ Origin: origin }) });
  assert.equal(await result.text(), path);
});
