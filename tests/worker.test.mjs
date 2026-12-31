import test from 'node:test';
import assert from 'node:assert/strict';
import './register-ts.mjs';

const { default: worker } = await import('../server/worker.js');
const onRequest = context => worker.fetch(context.request, context.env, context);

const env = { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } };
const read = path => onRequest({ request: new Request('https://example.org' + path), env });

test('The Worker serves clean routes, feed metadata and direct offline shell responses', async () => {
  const root = await read('/?source=test');
  assert.equal(root.status, 307);
  assert.equal(root.headers.get('location'), 'https://example.org/news?source=test');
  for (const [url, asset] of Object.entries({
    '/news': '/index.html', '/news/?feed=ipo': '/ipo.html', '/news?feed=loksewa': '/loksewa.html',
    '/news?department=Tender': '/tender.html', '/reports/': '/reports.html', '/statistics': '/statistics.html', '/statistics/': '/statistics.html', '/calander': '/calendar.html',
    '/news/?topic=banking': '/banking.html', '/news?sort=top&topic=health': '/health.html',
    '/news?topic=unknown': '/index.html', '/news?topic=banking&feed=ipo': '/ipo.html',
    '/map': '/map.html', '/map/': '/map.html', '/map.html': '/map.html',
    '/faq.html': '/faq.html', '/tools.html': '/tools.html', '/offline.html': '/offline.html',
  })) {
    const response = await read(url);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), asset);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('The Worker API rejects invalid requests and excludes them from indexing', async () => {
  for (const path of ['/api/pdf?file=invalid', '/api/search', '/api/unknown']) {
    const response = await read(path);
    assert.equal(response.status, path.endsWith('unknown') ? 404 : 400);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
  }
});

test('HTML revalidates on clean routes, their aliases and feed variants only', async () => {
  for (const page of ['news', 'faq', 'tools', 'map', 'calendar', 'calander', 'reports', 'statistics']) {
    for (const suffix of ['', '/']) {
      const url = '/' + page + suffix;
      const response = await read(url);
      assert.equal(response.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate', url);
    }
  }
  for (const query of ['feed=ipo', 'feed=loksewa', 'department=Tender', 'topic=banking']) {
    const response = await read('/news/?' + query);
    assert.equal(response.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
    assert.match(response.headers.get('Link'), /llms\.txt/);
  }
  assert.equal((await read('/offline.html')).headers.get('Cache-Control'), 'public, max-age=300');
  for (const path of ['/', '/unknown', '/api/unknown']) {
    assert.equal((await read(path)).headers.has('Cache-Control'), false, path);
  }
});

test('edge feeds isolate query variants, refresh near expiry and retire private results', async t => {
  const entries = new Map();
  const tasks = [];
  const cache = {
    async match(key) { return entries.get(key.url)?.clone(); },
    async put(key, value) { entries.set(key.url, value); },
    async delete(key) { entries.delete(key.url); },
  };
  const original = globalThis.caches;
  globalThis.caches = { default: cache };
  t.after(() => { if (original) globalThis.caches = original; else delete globalThis.caches; });
  let calls = 0;
  let policy = 'public';
  let upstreamStatus = 200;
  t.mock.method(globalThis, 'fetch', async url => Response.json(
    String(url).includes('/api/search?') ? { updates: [] } : { items: [++calls] },
    { status: upstreamStatus, headers: { 'Cache-Control': policy } }));
  async function get(path, headers) {
    const request = new Request('https://example.org/api/' + path, { headers });
    const result = await onRequest({ request, env, waitUntil: task => tasks.push(task) });
    await Promise.all(tasks.splice(0));
    return result;
  }
  const key = 'https://example.org/api/updates?limit=2';
  assert.equal((await get('updates?limit=2')).headers.get('X-Feed-Cache'), 'MISS');
  assert.equal((await get('updates?utm=x&limit=2')).headers.get('X-Feed-Cache'), 'HIT');
  assert.equal((await get('updates?limit=3')).headers.get('X-Feed-Cache'), 'MISS');
  assert.equal(calls, 2);
  entries.get(key).headers.set('X-Feed-Stored', String(Date.now() - 250000));
  const stale = await get('updates?limit=2');
  assert.deepEqual(await stale.json(), { items: [1] });
  assert.ok(Number(stale.headers.get('Age')) >= 250);
  assert.deepEqual(await (await get('updates?limit=2')).json(), { items: [3] });
  policy = 'private';
  await get('updates?limit=2', { 'Cache-Control': 'no-cache' });
  assert.ok(!entries.has(key));
  await get('updates?limit=4', { Authorization: 'Bearer test' });
  policy = 'public';
  const search = await get('search?q=water');
  assert.equal(search.status, 200);
  assert.equal(search.headers.get('Cloudflare-CDN-Cache-Control'), 'no-store');
  assert.equal(search.headers.get('CDN-Cache-Control'), 'no-store');
  assert.match(search.headers.get('Cache-Control') ?? '', /^public,/);
  policy = 'private';
  assert.equal((await get('search?q=private')).headers.get('Cache-Control'), 'no-store');
  assert.equal(search.headers.has('X-Feed-Cache'), false);
  await get('pdf?file=unknown');
  assert.equal(entries.size, 1);
  policy = 'public';
  for (const path of ['updates', 'updates?topic=banking', 'updates?topic=health']) {
    assert.equal((await get(path)).headers.get('X-Feed-Cache'), 'MISS');
  }
  assert.equal((await get('updates?topic=banking&utm=feed')).headers.get('X-Feed-Cache'), 'HIT');
  const banking = 'https://example.org/api/updates?topic=banking';
  upstreamStatus = 503;
  const fallback = await get('updates?topic=banking', { 'Cache-Control': 'no-cache' });
  assert.equal(fallback.headers.get('X-Paripatra-Fallback'), '1');
  assert.ok(entries.has(banking), 'temporary topic fallback preserves the edge copy');
  upstreamStatus = 200;
  policy = 'private';
  const restricted = await get('updates?topic=banking', { 'Cache-Control': 'no-cache' });
  assert.equal(restricted.headers.has('X-Paripatra-Fallback'), false);
  assert.ok(!entries.has(banking), 'genuine private upstream result retires the edge copy');
});
