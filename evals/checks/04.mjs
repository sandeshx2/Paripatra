import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import worker from '/tmp/work/server/worker.js';

const store = new Map();
const writes = [];
globalThis.caches = {
  default: {
    async match(req) { return store.get(req.url)?.clone(); },
    async put(req, res) { writes.push(req.url); store.set(req.url, res.clone()); },
    async delete(req) { store.delete(req.url); },
  },
};
async function api(path) {
  const tasks = [];
  const response = await worker.fetch(new Request('https://paripatra.test/api/' + path), {}, {
    waitUntil(promise) { tasks.push(promise); },
  });
  await Promise.all(tasks);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
  return response;
}

// Exercise the actual service worker. Equivalent reader policies can have
// different text. Only the CDN controls have a prescribed header value.
async function checkSnapshot(response) {
  const entries = new Map();
  const origin = 'https://paripatra.test';
  const request = new Request(origin + '/api/search?q=tax');
  let onFetch;
  let offline = false;
  const cache = {
    async keys() { return Array.from(entries.keys(), key => new Request(new URL(key, origin))); },
    async put(key, res) { entries.set(key,res); },
    async delete(key) { entries.delete(key); },
  };
  runInNewContext(readFileSync('sw.template.js','utf8'), {
    Request, Response, Headers, URL, URLSearchParams,
    self: { location: {origin}, addEventListener(name, fn) { if (name === 'fetch') onFetch = fn; } },
    caches: { async open() { return cache; }, async match(key) { return entries.get(key)?.clone(); } },
    async fetch() {
      if (offline) throw new Error('No offline search result');
      return response.clone();
    },
  });
  async function read() {
    const writes = [];
    let result;
    onFetch({request, waitUntil(task) { writes.push(task); }, respondWith(task) { result = task; }});
    const res = await result;
    await Promise.all(writes);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {items:[{title:'Tax Notice'}]});
    return res;
  }
  await read();
  offline = true;
  assert.equal((await read()).headers.get('X-Paripatra-Snapshot'), '1');
}

for (const path of ['search?q=tax','search/?q=water']) {
  const response = await api(path);
  const { headers } = response;
  for (const name of ['Cloudflare-CDN-Cache-Control','CDN-Cache-Control']) {
    assert.equal(headers.get(name), 'no-store', name);
  }
  if (path === 'search?q=tax') await checkSnapshot(response);
  assert.equal(headers.has('X-Feed-Cache'), false);
}
assert.equal(writes.length,0,'Search must bypass shared storage');
for (const path of ['updates','ipo','loksewa']) {
  assert.equal((await api(path)).headers.get('X-Feed-Cache'),'MISS');
  assert.equal((await api(path)).headers.get('X-Feed-Cache'),'HIT');
}
