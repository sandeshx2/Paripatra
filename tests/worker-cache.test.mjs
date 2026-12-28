import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');
const origin = 'https://paripatra.test';
const key = request => new URL(request.url ?? request, origin).href;

function worker() {
  const handlers = {};
  const stores = new Map();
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
          assert.equal(request.cache, 'reload');
          entries.set(key(request), new Response(new URL(request.url).pathname));
        },
        async addAll(requests) { await Promise.all(requests.map(r => this.add(r))); },
      };
    },
  };
  const self = {
    location: { origin }, registration: {}, clients: { claim() {} }, skipWaiting() {},
    addEventListener(type, handler) { handlers[type] = handler; },
  };
  const env = { self, caches, URL, URLSearchParams, Request, Response, Headers, fetch: offline };
  runInNewContext(source, env);
  async function dispatch(type, request) {
    const writes = [];
    let result;
    handlers[type]({
      request, waitUntil(task) { writes.push(task); }, respondWith(task) { result = task; },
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

test('worker installs a versioned shell without accumulating URLs or deleting unrelated caches', async () => {
  const { dispatch, get, env, stores } = worker();
  await env.caches.open('another-app');
  await env.caches.open('paripatra-v4-runtime');
  await dispatch('install');
  await dispatch('activate');
  assert.ok(stores.has('another-app'));
  assert.ok(!stores.has('paripatra-v4-runtime'));
  const shell = [...stores.values()].find(cache => cache.has(origin + '/'));
  const size = shell.size;
  env.fetch = () => new Response('online');
  for (let i = 0; i < 50; i++) {
    await get('/?sort=top&ref=' + i, { mode: 'navigate' });
  }
  assert.equal(shell.size, size);
  env.fetch = offline;
  assert.equal(await (await get('/?sort=latest', { mode: 'navigate' })).text(), '/');
  assert.equal(await (await get('/faq', { mode: 'navigate' })).text(), '/faq.html');
  assert.equal(await get('/api/pdf?file=big'), undefined);
  assert.equal(await get('/unrelated'), undefined);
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
