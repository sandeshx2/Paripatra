import assert from 'node:assert/strict';
import test from 'node:test';
import { clearSearchDetailCache, fetchIpoFeed, fetchOfficialFeed, fetchSearchFeed } from '../server/proxy.ts';

async function withMockFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('fetchOfficialFeed routes updates and loksewa with query params and headers', async () => {
  const requests = [];
  await withMockFetch(async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ items: [{ id: '1' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }, async () => {
    const updates = await fetchOfficialFeed('updates', '?cursor=abc&limit=10');
    assert.equal(updates.status, 200);
    assert.equal(updates.contentType, 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(updates.body), { items: [{ id: '1' }] });

    const loksewa = await fetchOfficialFeed('loksewa', '?page=2');
    assert.equal(loksewa.status, 200);
  });

  assert.equal(requests[0].url, 'https://nepal.gov.np/api/updates?cursor=abc&limit=10');
  assert.equal(requests[0].init.headers.Accept, 'application/json');
  assert.ok(requests[0].init.signal instanceof AbortSignal);
  assert.equal(requests[1].url, 'https://nepal.gov.np/api/loksewa?page=2');
});

test('fetchOfficialFeed handles non-ok responses and missing content-type', async () => {
  await withMockFetch(async () => new Response('Upstream error', { status: 503 }), async () => {
    const loksewa = await fetchOfficialFeed('loksewa');
    assert.equal(loksewa.status, 503);
    assert.equal(loksewa.contentType, 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(loksewa.body), {
      error: 'The Public Service Commission feed is currently unavailable.',
    });

    const updates = await fetchOfficialFeed('updates');
    assert.equal(updates.status, 503);
    assert.equal(updates.body, 'Upstream error');
  });

  await withMockFetch(async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => '{"items":[]}',
  }), async () => {
    const updates = await fetchOfficialFeed('updates');
    assert.equal(updates.contentType, 'application/json');
    assert.equal(updates.body, '{"items":[]}');
  });
});

test('fetchOfficialFeed propagates network errors', async () => {
  await withMockFetch(async () => {
    throw new Error('ECONNRESET');
  }, async () => {
    await assert.rejects(() => fetchOfficialFeed('updates'), { message: 'ECONNRESET' });
  });
});

test('search batches share a deadline and respect private detail responses', async () => {
  const signals = new Set();
  const updates = Array.from({ length: 10 }, (_, i) => ({ id: String(i) }));
  await withMockFetch(async (url, init) => {
    if (String(url).includes('/api/search?')) return Response.json({ updates });
    signals.add(init.signal);
    return Response.json({ createdAt: '2026-11-06T09:30:07.143Z' }, {
      headers: { 'Cache-Control': String(url).endsWith('/0') ? 'private' : 'public' },
    });
  }, async () => {
    const result = await fetchSearchFeed('?q=batch');
    assert.equal(result.noStore, true);
    assert.equal(JSON.parse(result.body).updates.filter(hit => hit.createdAt).length, 10);
    assert.equal(signals.size, 1);
    assert.ok([...signals][0] instanceof AbortSignal);
  });
});

test('fetchSearchFeed forwards only the trimmed q param, enriches dates, and validates upstream JSON', async () => {
  const requestedUrls = [];
  await withMockFetch(async (url, init) => {
    const href = String(url);
    requestedUrls.push({ url: href, init });
    if (href.includes('/api/updates/u1')) {
      return Response.json({ id: 'u1', createdAt: '2026-11-06T09:30:07.143Z' });
    }
    return Response.json({
      updates: [{ id: 'u1', title: 'बोलपत्र सूचना', description: 'Tender notice' }],
      suggestions: [],
      faqs: [],
    });
  }, async () => {
    const result = await fetchSearchFeed('?q=%20बोलपत्र%20&cursor=ignored');
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'application/json');
    assert.equal(result.noStore, false);
    const hit = JSON.parse(result.body).updates[0];
    assert.equal(hit.id, 'u1');
    assert.equal(hit.createdAt, '2026-11-06T09:30:07.143Z');
  });

  assert.equal(requestedUrls.length, 2);
  assert.equal(
    requestedUrls[0].url,
    'https://nepal.gov.np/api/search?q=%E0%A4%AC%E0%A5%8B%E0%A4%B2%E0%A4%AA%E0%A4%A4%E0%A5%8D%E0%A4%B0',
  );
  assert.equal(requestedUrls[0].init.headers.Accept, 'application/json');
  assert.equal(requestedUrls[1].url, 'https://nepal.gov.np/api/updates/u1');

  await withMockFetch(async (url) => {
    if (String(url).includes('/api/updates/')) {
      return new Response('unavailable', { status: 500 });
    }
    return Response.json({
      updates: [{ id: 'u2', title: 'Fallback', description: '' }],
    });
  }, async () => {
    const result = await fetchSearchFeed('?q=fallback');
    assert.equal(result.status, 200);
    assert.equal(result.noStore, true);
    assert.equal(JSON.parse(result.body).updates[0].id, 'u2');
    assert.equal(JSON.parse(result.body).updates[0].createdAt, undefined);
  });

  const missing = await fetchSearchFeed('?q=%20%20');
  assert.equal(missing.status, 400);
  assert.equal(missing.noStore, true);
  assert.match(JSON.parse(missing.body).error, /q/);

  const absent = await fetchSearchFeed();
  assert.equal(absent.status, 400);
  assert.equal(absent.noStore, true);

  const tooLong = await fetchSearchFeed(`?q=${'a'.repeat(201)}`);
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.noStore, true);
  assert.match(JSON.parse(tooLong.body).error, /200/);

  await withMockFetch(async () => Response.json({ items: [] }), async () => {
    await assert.rejects(() => fetchSearchFeed('?q=test'), { message: 'Invalid official search' });
  });

  await withMockFetch(async () => new Response('<html>error</html>', { status: 200 }), async () => {
    await assert.rejects(() => fetchSearchFeed('?q=test-html'), { message: 'Invalid official search' });
  });

  let coalescedFetches = 0;
  await withMockFetch(async (url) => {
    if (String(url).includes('/api/search?')) {
      coalescedFetches += 1;
      return Response.json({ updates: [{ id: 'c1', title: 'Hit', description: '' }] });
    }
    return Response.json({ id: 'c1', createdAt: '2026-11-05T03:16:43.397Z' });
  }, async () => {
    const [a, b] = await Promise.all([
      fetchSearchFeed('?q=tender'),
      fetchSearchFeed('?q=%20tender%20'),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(JSON.parse(a.body).updates[0].createdAt, '2026-11-05T03:16:43.397Z');
  });
  assert.equal(coalescedFetches, 1);
});

test('fetchIpoFeed forwards only cursor param and handles non-ok upstream status', async () => {
  const requestedUrls = [];
  await withMockFetch(async (url, init) => {
    requestedUrls.push({ url: String(url), headers: init.headers });
    return new Response('Rate limited', { status: 429 });
  }, async () => {
    const result = await fetchIpoFeed('?cursor=page2&evil=ignore');
    assert.equal(result.status, 429);
    assert.equal(result.contentType, 'application/json');
    assert.deepEqual(JSON.parse(result.body), { error: 'Sharesansar returned 429' });
  });

  assert.equal(requestedUrls.length, 1);
  assert.equal(requestedUrls[0].url, 'https://www.sharesansar.com/category/ipo-fpo-news?cursor=page2');
  assert.equal(requestedUrls[0].headers.Accept, 'text/html');
});

test('fetchIpoFeed parses Sharesansar HTML, decodes entities, filters external origins, deduplicates, and extracts nextCursor', async () => {
  const sampleHtml = `
    <html>
      <body>
        <div class="featured-news-list">
          <a href="/newsdetail/abc-ipo-1" title="ABC &amp; Co. &#39;IPO&#39; &quot;Open&quot; &lt;Today&gt;&#8217;s&#x2013;Notice&nbsp;">
            <h4>Ignored</h4>
          </a>
          <span class="text-org">Monday, December 1, 2026</span>
        </div><div class="clearfix"></div>

        <div class="featured-news-list">
          <a href="/newsdetail/abc-ipo-1" title="Duplicate URL should be ignored"></a>
          <span>Monday, December 1, 2026</span>
        </div><div class="clearfix"></div>

        <div class="featured-news-list">
          <a href="https://evil.example.com/newsdetail/phish" title="External origin must be rejected"></a>
          <span>Tuesday, December 2, 2026</span>
        </div><div class="clearfix"></div>

        <div class="featured-news-list">
          <a href="/newsdetail/second-ipo" title="Second   &lt;b&gt;IPO&lt;/b&gt;   Notice"></a>
          <span>Wednesday, December 3, 2026</span>
        </div><div class="clearfix"></div>

        <a href="/category/ipo-fpo-news?cursor=next-cursor-42" rel="next"> Next </a>
      </body>
    </html>
  `;

  await withMockFetch(async () => new Response(sampleHtml, { status: 200 }), async () => {
    const result = await fetchIpoFeed();
    assert.equal(result.status, 200);
    assert.equal(result.contentType, 'application/json; charset=utf-8');

    const payload = JSON.parse(result.body);
    assert.equal(payload.nextCursor, 'next-cursor-42');
    assert.equal(payload.items.length, 2);

    assert.deepEqual(payload.items[0], {
      id: 'https://www.sharesansar.com/newsdetail/abc-ipo-1',
      title: 'ABC & Co. \'IPO\' "Open" ’s–Notice',
      content: '',
      publishedDate: 'Monday, December 1, 2026',
      url: 'https://www.sharesansar.com/newsdetail/abc-ipo-1',
      source: 'Sharesansar',
    });

    assert.deepEqual(payload.items[1], {
      id: 'https://www.sharesansar.com/newsdetail/second-ipo',
      title: 'Second IPO Notice',
      content: '',
      publishedDate: 'Wednesday, December 3, 2026',
      url: 'https://www.sharesansar.com/newsdetail/second-ipo',
      source: 'Sharesansar',
    });
  });
});

test('fetchIpoFeed caps results at 30 items, supports alternate rel=next ordering, and handles empty HTML', async () => {
  const blocks = Array.from({ length: 35 }, (_, i) => `
    <div class="featured-news-list">
      <a href="/newsdetail/item-${i}" title="IPO Item ${i}"></a>
    </div><div class="clearfix"></div>
  `).join('\n');

  const htmlWithAltNext = `${blocks}<a rel="next" href="?cursor=page-3">Next</a>`;

  await withMockFetch(async () => new Response(htmlWithAltNext, { status: 200 }), async () => {
    const result = await fetchIpoFeed();
    const payload = JSON.parse(result.body);
    assert.equal(payload.items.length, 30);
    assert.equal(payload.nextCursor, 'page-3');
  });

  await withMockFetch(async () => new Response('<html><body>No news</body></html>', { status: 200 }), async () => {
    const result = await fetchIpoFeed();
    const payload = JSON.parse(result.body);
    assert.deepEqual(payload, { items: [], nextCursor: null });
  });
});

test('only concurrent reads of the same canonical feed share an upstream request', async () => {
  const calls = [];
  await withMockFetch(async url => {
    calls.push(String(url));
    return new Response('{"items":[]}');
  }, async () => {
    await Promise.all([
      fetchOfficialFeed('updates', '?cursor=abc&department=Tender&utm_source=x'),
      fetchOfficialFeed('updates', '?department=Tender&cursor=abc'),
      fetchOfficialFeed('updates', '?cursor=abc'),
      fetchOfficialFeed('loksewa', '?utm_source=x&page=4'),
    ]);
    await fetchOfficialFeed('updates', '?cursor=abc');
  });
  assert.deepEqual(calls, [
    'https://nepal.gov.np/api/updates?department=Tender&cursor=abc',
    'https://nepal.gov.np/api/updates?cursor=abc',
    'https://nepal.gov.np/api/loksewa?page=4',
    'https://nepal.gov.np/api/updates?cursor=abc',
  ]);
});

test('concurrent loksewa default and page=1 reads coalesce to one upstream request', async () => {
  const calls = [];
  await withMockFetch(async (url) => {
    calls.push(String(url));
    return new Response('{"items":[]}');
  }, async () => {
    const [withoutPage, emptyPage, pageOne] = await Promise.all([
      fetchOfficialFeed('loksewa'),
      fetchOfficialFeed('loksewa', '?page='),
      fetchOfficialFeed('loksewa', '?page=1'),
    ]);
    assert.equal(withoutPage.status, 200);
    assert.equal(emptyPage.status, 200);
    assert.equal(pageOne.status, 200);
  });
  assert.deepEqual(calls, ['https://nepal.gov.np/api/loksewa?page=1']);
});

test('a failed in-flight scrape is released for retry', async () => {
  let calls = 0;
  await withMockFetch(async () => {
    calls++;
    throw new Error('offline');
  }, async () => {
    const results = await Promise.allSettled([fetchIpoFeed(), fetchIpoFeed('?ref=1')]);
    assert.ok(results.every(r => r.status === 'rejected'));
    assert.equal(calls, 1);
    await assert.rejects(fetchIpoFeed(), /offline/);
    assert.equal(calls, 2);
  });
});

test('repeated search queries reuse cached detail dates', async () => {
  clearSearchDetailCache();
  const detailCalls = new Map();
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/search?')) {
      return Response.json({ updates: [{ id: 'cache-a' }, { id: 'cache-b' }] });
    }
    const id = href.split('/').pop();
    detailCalls.set(id, (detailCalls.get(id) ?? 0) + 1);
    return Response.json({ id, createdAt: `2026-11-06T09:30:07.143Z` });
  }, async () => {
    const first = await fetchSearchFeed('?q=prefix-t');
    const second = await fetchSearchFeed('?q=prefix-te');
    assert.equal(first.noStore, false);
    assert.equal(second.noStore, false);
    assert.equal(JSON.parse(first.body).updates[0].createdAt, '2026-11-06T09:30:07.143Z');
    assert.equal(JSON.parse(second.body).updates[0].createdAt, '2026-11-06T09:30:07.143Z');
  });
  assert.equal(detailCalls.get('cache-a'), 1);
  assert.equal(detailCalls.get('cache-b'), 1);
});

test('concurrent overlapping searches coalesce detail fetches for shared IDs', async () => {
  clearSearchDetailCache();
  const detailCalls = new Map();
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/search?')) {
      return Response.json({ updates: [{ id: 'coalesce-1' }, { id: 'coalesce-2' }] });
    }
    const id = href.split('/').pop();
    detailCalls.set(id, (detailCalls.get(id) ?? 0) + 1);
    return Response.json({ id, publishedDate: '2026-11-05' });
  }, async () => {
    const results = await Promise.all([
      fetchSearchFeed('?q=overlap-t'),
      fetchSearchFeed('?q=overlap-te'),
      fetchSearchFeed('?q=overlap-ten'),
    ]);
    for (const result of results) {
      assert.equal(result.noStore, false);
      assert.deepEqual(
        JSON.parse(result.body).updates.map((hit) => hit.publishedDate),
        ['2026-11-05', '2026-11-05'],
      );
    }
  });
  assert.equal(detailCalls.get('coalesce-1'), 1);
  assert.equal(detailCalls.get('coalesce-2'), 1);
});

test('failed and private detail responses are not cached and preserve noStore', async () => {
  clearSearchDetailCache();
  const detailCalls = new Map();
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/search?')) {
      return Response.json({
        updates: [{ id: 'ok-1' }, { id: 'fail-1' }, { id: 'priv-1' }, { id: 'nostore-1' }],
      });
    }
    const id = href.split('/').pop();
    detailCalls.set(id, (detailCalls.get(id) ?? 0) + 1);
    if (id === 'fail-1') return new Response('boom', { status: 500 });
    if (id === 'priv-1') {
      return Response.json({ id, createdAt: '2026-11-06T09:30:07.143Z' }, {
        headers: { 'Cache-Control': 'private' },
      });
    }
    if (id === 'nostore-1') {
      return Response.json({ id, createdAt: '2026-11-06T09:30:07.143Z' }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    return Response.json({ id, createdAt: '2026-11-06T09:30:07.143Z' });
  }, async () => {
    const first = await fetchSearchFeed('?q=partial-1');
    const second = await fetchSearchFeed('?q=partial-2');
    assert.equal(first.noStore, true);
    assert.equal(second.noStore, true);
    const secondHits = JSON.parse(second.body).updates;
    assert.equal(secondHits.find((h) => h.id === 'ok-1').createdAt, '2026-11-06T09:30:07.143Z');
    assert.equal(secondHits.find((h) => h.id === 'fail-1').createdAt, undefined);
    assert.equal(secondHits.find((h) => h.id === 'priv-1').createdAt, '2026-11-06T09:30:07.143Z');
    assert.equal(secondHits.find((h) => h.id === 'nostore-1').createdAt, '2026-11-06T09:30:07.143Z');
  });
  assert.equal(detailCalls.get('ok-1'), 1);
  assert.equal(detailCalls.get('fail-1'), 2);
  assert.equal(detailCalls.get('priv-1'), 2);
  assert.equal(detailCalls.get('nostore-1'), 2);
});

test('detail cache evicts least-recently-used entries past max size', async () => {
  clearSearchDetailCache();
  const detailCalls = new Map();
  const ids = Array.from({ length: 500 }, (_, i) => `lru-${i}`);
  let currentIds = ids;
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/search?')) {
      return Response.json({ updates: currentIds.map((id) => ({ id })) });
    }
    const id = href.split('/').pop();
    detailCalls.set(id, (detailCalls.get(id) ?? 0) + 1);
    return Response.json({ id, createdAt: '2026-11-06T09:30:07.143Z' });
  }, async () => {
    // Fill 500 entries (lru-0 oldest .. lru-499 newest) across batches of 20.
    for (let i = 0; i < ids.length; i += 20) {
      currentIds = ids.slice(i, i + 20);
      await fetchSearchFeed(`?q=fill-${i}`);
    }
    // Touch lru-0 so lru-1 becomes the least recently used entry.
    currentIds = ['lru-0'];
    await fetchSearchFeed('?q=touch-0');
    // Insert lru-500, which should evict lru-1.
    currentIds = ['lru-500'];
    await fetchSearchFeed('?q=insert-500');
    // Query lru-0 (should hit cache) and lru-1 (should refetch).
    currentIds = ['lru-0', 'lru-1'];
    await fetchSearchFeed('?q=check-lru');
  });
  assert.equal(detailCalls.get('lru-0'), 1);
  assert.equal(detailCalls.get('lru-1'), 2);
  assert.equal(detailCalls.get('lru-500'), 1);
  clearSearchDetailCache();
});

test('updates feed seeds search detail cache so matching hits skip extra detail requests', async () => {
  clearSearchDetailCache();
  const detailCalls = [];
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/updates?')) {
      return Response.json({ items: [{ id: 'seeded-1', createdAt: '2026-12-01T10:00:00.000Z' }] });
    }
    if (href.includes('/api/search?')) {
      return Response.json({ updates: [{ id: 'seeded-1', title: 'Hit' }] });
    }
    detailCalls.push(href);
    return Response.json({ id: 'unexpected', createdAt: '2026-12-02T10:00:00.000Z' });
  }, async () => {
    await fetchOfficialFeed('updates', '?cursor=seed');
    const result = await fetchSearchFeed('?q=seeded');
    assert.equal(result.noStore, false);
    assert.equal(JSON.parse(result.body).updates[0].createdAt, '2026-12-01T10:00:00.000Z');
  });
  assert.equal(detailCalls.length, 0);
  clearSearchDetailCache();
});

test('duplicate search hit IDs fetch once and large result sets cap detail subrequests', async () => {
  clearSearchDetailCache();
  const detailCalls = [];
  await withMockFetch(async (url) => {
    const href = String(url);
    if (href.includes('/api/search?q=dup')) {
      return Response.json({ updates: [{ id: 'dup-1' }, { id: 'dup-1' }, { id: 'dup-2' }] });
    }
    if (href.includes('/api/search?q=many')) {
      return Response.json({ updates: Array.from({ length: 30 }, (_, i) => ({ id: `cap-${i}` })) });
    }
    detailCalls.push(href);
    return Response.json({ createdAt: '2026-12-01T10:00:00.000Z' });
  }, async () => {
    const dup = await fetchSearchFeed('?q=dup');
    assert.equal(detailCalls.length, 2);
    assert.equal(JSON.parse(dup.body).updates.filter((h) => h.createdAt).length, 3);
    detailCalls.length = 0;

    const many = await fetchSearchFeed('?q=many');
    assert.equal(detailCalls.length, 20, 'caps detail lookups to stay well under Workers 50-subrequest limit');
    assert.equal(many.noStore, true, 'truncated enrichment is marked noStore');
    assert.equal(JSON.parse(many.body).updates.filter((h) => h.createdAt).length, 20);
  });
  clearSearchDetailCache();
});

test('earlier caller abort does not cancel a coalesced detail request for a newer caller', async t => {
  clearSearchDetailCache();
  t.after(clearSearchDetailCache);
  const firstDeadline = new AbortController();
  const sharedDetail = Promise.withResolvers();
  const originalTimeout = AbortSignal.timeout;
  let deadlines = 0;
  t.mock.method(AbortSignal, 'timeout', ms => {
    if (ms === 4_000 && ++deadlines === 1) return firstDeadline.signal;
    return originalTimeout.call(AbortSignal, ms);
  });

  const signals = [];
  await withMockFetch(async (url, init) => {
    if (String(url).includes('/api/search?')) {
      return Response.json({ updates: [{ id: 'slow-shared' }] });
    }
    signals.push(init.signal);
    await sharedDetail.promise;
    return Response.json({ id: 'slow-shared', createdAt: '2026-11-06T09:30:07.143Z' });
  }, async () => {
    const firstRequest = fetchSearchFeed('?q=slow-1');
    const secondRequest = fetchSearchFeed('?q=slow-2');
    // Drain both mocked search responses while the detail fetch is blocked.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(deadlines, 2);
    assert.equal(signals.length, 1);
    firstDeadline.abort();
    const first = await firstRequest;
    assert.equal(first.noStore, true);
    assert.equal(JSON.parse(first.body).updates[0].createdAt, undefined);
    assert.equal(signals[0].aborted, false);

    sharedDetail.resolve();
    const second = await secondRequest;
    assert.equal(second.noStore, false);
    assert.equal(JSON.parse(second.body).updates[0].createdAt, '2026-11-06T09:30:07.143Z');
  });
});

test('cancels discarded non-ok upstream response bodies without buffering', async () => {
  clearSearchDetailCache();
  const makeTrackedStream = ({ rejectOnCancel = false } = {}) => {
    const state = { bytesPulled: 0, cancelled: false, cancelCompleted: false };
    const chunk = new Uint8Array(1024).fill(65);
    let sent = 0;
    const stream = new ReadableStream(
      {
        pull(controller) {
          if (sent >= 100) {
            controller.close();
            return;
          }
          sent += 1;
          state.bytesPulled += chunk.byteLength;
          controller.enqueue(chunk);
        },
        async cancel() {
          state.cancelled = true;
          await Promise.resolve();
          state.cancelCompleted = true;
          if (rejectOnCancel) throw new Error('stream already errored');
        },
      },
      { highWaterMark: 0 },
    );
    return { stream, state };
  };

  try {
    const ipo = makeTrackedStream();
    await withMockFetch(async () => new Response(ipo.stream, { status: 429 }), async () => {
      const result = await fetchIpoFeed('?cursor=cancel-check');
      assert.equal(result.status, 429);
      assert.equal(result.contentType, 'application/json');
      assert.deepEqual(JSON.parse(result.body), { error: 'Sharesansar returned 429' });
    });
    assert.equal(ipo.state.bytesPulled, 0);
    assert.equal(ipo.state.cancelled, true);
    assert.equal(ipo.state.cancelCompleted, true);

    const loksewa = makeTrackedStream();
    await withMockFetch(async () => new Response(loksewa.stream, { status: 503 }), async () => {
      const result = await fetchOfficialFeed('loksewa', '?page=cancel-check');
      assert.equal(result.status, 503);
    });
    assert.equal(loksewa.state.bytesPulled, 0);
    assert.equal(loksewa.state.cancelled, true);
    assert.equal(loksewa.state.cancelCompleted, true);

    const loksewaReject = makeTrackedStream({ rejectOnCancel: true });
    await withMockFetch(async () => new Response(loksewaReject.stream, { status: 503 }), async () => {
      const result = await fetchOfficialFeed('loksewa', '?page=cancel-reject');
      assert.equal(result.status, 503);
    });
    assert.equal(loksewaReject.state.cancelled, true);
    assert.equal(loksewaReject.state.cancelCompleted, true);

    const detail = makeTrackedStream();
    await withMockFetch(async (url) => {
      if (String(url).includes('/api/search?')) {
        return Response.json({ updates: [{ id: 'cancel-detail-1' }] });
      }
      return new Response(detail.stream, { status: 500 });
    }, async () => {
      const result = await fetchSearchFeed('?q=cancel-detail');
      assert.equal(result.status, 200);
      assert.equal(result.noStore, true);
      assert.equal(JSON.parse(result.body).updates[0].createdAt, undefined);
    });
    assert.equal(detail.state.bytesPulled, 0);
    assert.equal(detail.state.cancelled, true);
    assert.equal(detail.state.cancelCompleted, true);
  } finally {
    clearSearchDetailCache();
  }
});
