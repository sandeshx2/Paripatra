import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      specifier.endsWith('.js') &&
      context.parentURL?.startsWith('file://')
    ) {
      const tsUrl = new URL(specifier.slice(0, -3) + '.ts', context.parentURL);
      if (existsSync(fileURLToPath(tsUrl))) {
        return nextResolve(tsUrl.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const [
  { default: vercelUpdates },
  { default: vercelLoksewa },
  { default: vercelIpo },
  { onRequest: cfUpdates },
  { onRequest: cfLoksewa },
  { onRequest: cfIpo },
] = await Promise.all([
  import('../api/updates.ts'),
  import('../api/loksewa.ts'),
  import('../api/ipo.ts'),
  import('../functions/api/updates.ts'),
  import('../functions/api/loksewa.ts'),
  import('../functions/api/ipo.ts'),
]);

function createMockVercelResponse() {
  const headers = new Map();
  let statusCode = 200;
  let sentBody = null;
  let jsonBody = null;

  const res = {
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    status(code) {
      statusCode = code;
      return res;
    },
    send(body) {
      sentBody = body;
    },
    json(body) {
      jsonBody = body;
    },
    get snapshot() {
      return {
        statusCode,
        headers: Object.fromEntries(headers),
        sentBody,
        jsonBody,
      };
    },
  };
  return res;
}

async function withMockFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('Vercel API handlers forward requests, set cache headers, and return upstream payloads', async () => {
  const seenUrls = [];
  await withMockFetch(async (url) => {
    seenUrls.push(String(url));
    if (String(url).includes('sharesansar.com')) {
      return new Response('<div class="featured-news-list"><a href="/newsdetail/test" title="Test IPO"></a></div><div class="clearfix"></div>', {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ items: [{ id: 'ok' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }, async () => {
    const updatesRes = createMockVercelResponse();
    await vercelUpdates({ url: '/api/updates?cursor=c1', headers: { host: 'example.com' } }, updatesRes);
    assert.equal(updatesRes.snapshot.statusCode, 200);
    assert.equal(updatesRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');
    assert.equal(updatesRes.snapshot.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(updatesRes.snapshot.sentBody), { items: [{ id: 'ok' }] });

    const loksewaRes = createMockVercelResponse();
    await vercelLoksewa({ url: '/api/loksewa?page=3', headers: { host: 'example.com' } }, loksewaRes);
    assert.equal(loksewaRes.snapshot.statusCode, 200);
    assert.equal(loksewaRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');

    const ipoRes = createMockVercelResponse();
    await vercelIpo({ url: '/api/ipo?cursor=p2', headers: { host: 'example.com' } }, ipoRes);
    assert.equal(ipoRes.snapshot.statusCode, 200);
    assert.equal(ipoRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');
    assert.equal(JSON.parse(ipoRes.snapshot.sentBody).items.length, 1);
  });

  assert.deepEqual(seenUrls, [
    'https://nepal.gov.np/api/updates?cursor=c1',
    'https://nepal.gov.np/api/loksewa?page=3',
    'https://www.sharesansar.com/category/ipo-fpo-news?cursor=p2',
  ]);
});

test('Vercel API handlers return 502 JSON on upstream failure', async () => {
  await withMockFetch(async () => {
    throw new Error('Upstream timeout');
  }, async () => {
    for (const [handler, url] of [
      [vercelUpdates, '/api/updates'],
      [vercelLoksewa, '/api/loksewa'],
      [vercelIpo, '/api/ipo'],
    ]) {
      const res = createMockVercelResponse();
      await handler({ url, headers: { host: 'example.com' } }, res);
      assert.equal(res.snapshot.statusCode, 502);
      assert.deepEqual(res.snapshot.jsonBody, { error: 'Upstream timeout' });
    }
  });

  await withMockFetch(async () => {
    throw 'non-error rejection';
  }, async () => {
    const res = createMockVercelResponse();
    await vercelUpdates({ url: '/api/updates', headers: { host: 'example.com' } }, res);
    assert.equal(res.snapshot.statusCode, 502);
    assert.equal(res.snapshot.jsonBody.error, 'Unable to reach the official updates feed.');
  });
});

test('Cloudflare Pages Functions handlers forward requests, set cache headers, and return 502 on error', async () => {
  await withMockFetch(async (url) => {
    if (String(url).includes('sharesansar.com')) {
      return new Response('<html></html>', { status: 200 });
    }
    return new Response('{"items":[]}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }, async () => {
    for (const [onRequest, url] of [
      [cfUpdates, 'https://example.com/api/updates?cursor=1'],
      [cfLoksewa, 'https://example.com/api/loksewa?page=1'],
      [cfIpo, 'https://example.com/api/ipo?cursor=2'],
    ]) {
      const response = await onRequest({ request: new Request(url) });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300, s-maxage=300');
    }
  });

  await withMockFetch(async () => {
    throw new Error('DNS failure');
  }, async () => {
    for (const [onRequest, url] of [
      [cfUpdates, 'https://example.com/api/updates'],
      [cfLoksewa, 'https://example.com/api/loksewa'],
      [cfIpo, 'https://example.com/api/ipo'],
    ]) {
      const response = await onRequest({ request: new Request(url) });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: 'DNS failure' });
    }
  });
});
