import assert from 'node:assert/strict';
import test from 'node:test';
import './register-ts.mjs';

const [
  { default: updatesHandler },
  { default: loksewaHandler },
  { default: ipoHandler },
  { default: searchHandler },
] = await Promise.all([
  import('../api/updates.ts'),
  import('../api/loksewa.ts'),
  import('../api/ipo.ts'),
  import('../api/search.ts'),
]);

function createMockPagesResponse() {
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

test('Pages API handlers forward requests, set cache headers, and return upstream payloads', async () => {
  const seenUrls = [];
  await withMockFetch(async (url) => {
    seenUrls.push(String(url));
    if (String(url).includes('sharesansar.com')) {
      return new Response('<div class="featured-news-list"><a href="/newsdetail/test" title="Test IPO"></a></div><div class="clearfix"></div>', {
        status: 200,
      });
    }
    if (String(url).includes('/api/search?')) {
      return new Response(JSON.stringify({ updates: [{ id: 'hit', title: 'Tender', description: 'Summary' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    if (String(url).includes('/api/updates/hit')) {
      return new Response(JSON.stringify({ id: 'hit', createdAt: '2026-11-06T09:30:07.143Z' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    return new Response(JSON.stringify({ items: [{ id: 'ok' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }, async () => {
    const updatesRes = createMockPagesResponse();
    await updatesHandler({ url: '/api/updates?cursor=c1', headers: { host: 'example.com' } }, updatesRes);
    assert.equal(updatesRes.snapshot.statusCode, 200);
    assert.equal(updatesRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');
    assert.equal(updatesRes.snapshot.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(updatesRes.snapshot.sentBody), { items: [{ id: 'ok' }] });

    const loksewaRes = createMockPagesResponse();
    await loksewaHandler({ url: '/api/loksewa?page=3', headers: { host: 'example.com' } }, loksewaRes);
    assert.equal(loksewaRes.snapshot.statusCode, 200);
    assert.equal(loksewaRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');

    const ipoRes = createMockPagesResponse();
    await ipoHandler({ url: '/api/ipo?cursor=p2', headers: { host: 'example.com' } }, ipoRes);
    assert.equal(ipoRes.snapshot.statusCode, 200);

    const searchRes = createMockPagesResponse();
    await searchHandler({ url: '/api/search?q=tender', headers: { host: 'example.com' } }, searchRes);
    assert.equal(searchRes.snapshot.statusCode, 200);
    assert.equal(JSON.parse(searchRes.snapshot.sentBody).updates[0].id, 'hit');
    assert.equal(JSON.parse(searchRes.snapshot.sentBody).updates[0].createdAt, '2026-11-06T09:30:07.143Z');
    for (const result of [updatesRes, loksewaRes, ipoRes, searchRes]) {
      assert.equal(result.snapshot.headers['cloudflare-cdn-cache-control'], 'public, max-age=240, stale-while-revalidate=60');
    }
    assert.equal(ipoRes.snapshot.headers['cache-control'], 'public, max-age=300, s-maxage=300');
    assert.equal(JSON.parse(ipoRes.snapshot.sentBody).items.length, 1);
  });

  assert.deepEqual(seenUrls, [
    'https://nepal.gov.np/api/updates?cursor=c1',
    'https://nepal.gov.np/api/loksewa?page=3',
    'https://www.sharesansar.com/category/ipo-fpo-news?cursor=p2',
    'https://nepal.gov.np/api/search?q=tender',
    'https://nepal.gov.np/api/updates/hit',
  ]);
});

test('Pages API handlers return 502 JSON on upstream failure', async () => {
  await withMockFetch(async () => {
    throw new Error('Upstream timeout');
  }, async () => {
    for (const [handler, url] of [
      [updatesHandler, '/api/updates'],
      [loksewaHandler, '/api/loksewa'],
      [ipoHandler, '/api/ipo'],
      [searchHandler, '/api/search?q=tender'],
    ]) {
      const res = createMockPagesResponse();
      await handler({ url, headers: { host: 'example.com' } }, res);
      assert.equal(res.snapshot.statusCode, 502);
      assert.equal(res.snapshot.headers['cache-control'], 'no-store');
      assert.equal(res.snapshot.headers['cloudflare-cdn-cache-control'], undefined);
      assert.deepEqual(res.snapshot.jsonBody, { error: 'Upstream timeout' });
    }
  });

  await withMockFetch(async () => {
    throw 'non-error rejection';
  }, async () => {
    const res = createMockPagesResponse();
    await updatesHandler({ url: '/api/updates', headers: { host: 'example.com' } }, res);
    assert.equal(res.snapshot.statusCode, 502);
    assert.equal(res.snapshot.jsonBody.error, 'Unable to reach the official updates feed.');
  });
});

test('Pages API handlers do not long-cache upstream error statuses', async () => {
  await withMockFetch(async () => {
    return new Response(JSON.stringify({ error: 'upstream down' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }, async () => {
    for (const [handler, url] of [
      [updatesHandler, '/api/updates'],
      [loksewaHandler, '/api/loksewa'],
      [ipoHandler, '/api/ipo'],
      [searchHandler, '/api/search?q=tender'],
    ]) {
      const res = createMockPagesResponse();
      await handler({ url, headers: { host: 'example.com' } }, res);
      assert.equal(res.snapshot.statusCode, 503);
      assert.equal(res.snapshot.headers['cache-control'], 'no-store');
    }
  });
});

test('unexpected successful HTML or a malformed feed cannot replace the cached headlines', async () => {
  for (const body of ['<html>Temporarily unavailable</html>', '{"error":"upstream down"}']) {
    await withMockFetch(async () => new Response(body), async () => {
      for (const [handler, url] of [[updatesHandler, '/api/updates'], [loksewaHandler, '/api/loksewa'], [ipoHandler, '/api/ipo'], [searchHandler, '/api/search?q=tender']]) {
        const res = createMockPagesResponse();
        await handler({ url, headers: { host: 'example.com' } }, res);
        assert.equal(res.snapshot.statusCode, 502);
        assert.equal(res.snapshot.headers['cache-control'], 'no-store');
      }
    });
  }
});

test('the API keeps private upstream responses out of shared caches', async () => {
  await withMockFetch(async () => new Response('{"items":[]}', {
    headers: { 'Cache-Control': 'private, no-store' },
  }), async () => {
    const res = createMockPagesResponse();
    await updatesHandler({ url: '/api/updates', headers: { host: 'example.com' } }, res);
    assert.equal(res.snapshot.statusCode, 200);
    assert.equal(res.snapshot.headers['cache-control'], 'no-store');
    assert.equal(res.snapshot.headers['cloudflare-cdn-cache-control'], undefined);
  });
});
