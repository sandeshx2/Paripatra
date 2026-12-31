import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isCombinedFeedReady,
  resolveReadyFeedStatus,
  waitForAnyFeedSuccess,
} from '../src/feed-readiness.ts';
import { FEED_REQUEST_TIMEOUT_MS, withFeedRequestTimeout } from '../src/feed-request.ts';

test('combined feed waits for the government attempt even when IPO stories arrive first', () => {
  const cases = [
    { hasStories: false, govAttempted: false, ipoAttempted: false, expected: false },
    { hasStories: false, govAttempted: true, ipoAttempted: false, expected: false },
    { hasStories: false, govAttempted: false, ipoAttempted: true, expected: false },
    { hasStories: false, govAttempted: true, ipoAttempted: true, expected: true },
    { hasStories: true, govAttempted: false, ipoAttempted: false, expected: false },
    { hasStories: true, govAttempted: true, ipoAttempted: false, expected: true },
    { hasStories: true, govAttempted: false, ipoAttempted: true, expected: false },
    { hasStories: true, govAttempted: true, ipoAttempted: true, expected: true },
  ];

  for (const { hasStories, govAttempted, ipoAttempted, expected } of cases) {
    assert.equal(
      isCombinedFeedReady({ hasStories, govAttempted, ipoAttempted }),
      expected,
    );
  }
});

test('resolveReadyFeedStatus covers every status and error combination', () => {
  assert.equal(resolveReadyFeedStatus('loading', false), 'success');
  assert.equal(resolveReadyFeedStatus('loading', true), 'error');
  assert.equal(resolveReadyFeedStatus('error', false), 'success');
  assert.equal(resolveReadyFeedStatus('error', true), null);
  assert.equal(resolveReadyFeedStatus('refreshing', false), null);
  assert.equal(resolveReadyFeedStatus('refreshing', true), null);
  assert.equal(resolveReadyFeedStatus('success', false), null);
  assert.equal(resolveReadyFeedStatus('success', true), null);
});

test('waitForAnyFeedSuccess handles empty arrays, rejections, and partial success', async () => {
  // An unresolved sibling must not hold up the first successful feed.
  assert.equal(await waitForAnyFeedSuccess([new Promise(() => {}), Promise.resolve(true)]), true);
  assert.equal(await waitForAnyFeedSuccess([Promise.resolve(false), Promise.resolve(false)]), false);
  assert.equal(await waitForAnyFeedSuccess([]), false);
  assert.equal(
    await waitForAnyFeedSuccess([
      Promise.reject(new Error('network down')),
      Promise.resolve(true),
    ]),
    true,
  );
  assert.equal(
    await waitForAnyFeedSuccess([
      Promise.reject(new Error('network down')),
      Promise.resolve(false),
    ]),
    false,
  );
});

test('withFeedRequestTimeout exposes 20s default, resolves cleanly, and propagates request errors', async () => {
  assert.equal(FEED_REQUEST_TIMEOUT_MS, 20_000);

  let capturedSignal;
  const result = await withFeedRequestTimeout(async (signal) => {
    capturedSignal = signal;
    assert.equal(signal.aborted, false);
    return 'ok';
  }, 500);
  assert.equal(result, 'ok');
  assert.equal(capturedSignal.aborted, false);

  await assert.rejects(
    withFeedRequestTimeout(async () => {
      throw new Error('bad gateway');
    }, 500),
    { message: 'bad gateway' },
  );
});

test('refresh keeps loaded pages, shifted boundary notices and the next unvisited cursor', async () => {
  const { refreshPage } = await import('../src/feed-pages.ts');
  const rows = (...keys) => keys.map(key => ({ key, url: '/' + key }));
  const previous = { stories: rows('a', 'b', 'c', 'd'), paged: true, cursor: 'page3' };
  const fresh = { stories: rows('new', 'a'), cursor: 'page2' };
  const result = refreshPage(previous, fresh);
  assert.deepEqual(result.stories, rows('new', 'a', 'b', 'c', 'd'));
  assert.equal(result.stories[1], fresh.stories[1]);
  assert.equal(result.cursor, 'page3');
  assert.deepEqual(refreshPage(result, fresh), result);
  assert.equal(refreshPage({ ...previous, paged: false }, fresh), fresh);
  assert.equal(refreshPage({ ...previous, cursor: null }, fresh).cursor, null);
  for (const reset of [
    { stories: [], cursor: null },
    { stories: rows('different'), cursor: 'other' },
    { stories: rows('a'), cursor: null },
  ]) assert.equal(refreshPage(previous, reset), reset);
});

test('feed pages request the right cursor, revalidate on refresh, and reject malformed data', async t => {
  const { fetchPage } = await import('../src/feed-pages.ts');
  const requests = [];
  let body = { items: [{ id: 'ok' }, { id: 'pending', status: 'PENDING' }], nextCursor: 'next/+' };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options.cache]);
    return Response.json(body);
  });
  const page = await fetchPage('gov', null, true);
  assert.equal(page.stories.length, 1);
  await fetchPage('tender', page.cursor);
  await fetchPage('ipo', page.cursor);
  body = { notices: [{ fileUrl: 'https://psc.gov.np/site_uploads/files/n.pdf' }], hasMore: true };
  const loksewa = await fetchPage('loksewa');
  assert.equal(loksewa.cursor, '2');
  assert.equal(loksewa.stories[0].topic, 'loksewa');
  body = { items: [], hasMore: false };
  assert.equal((await fetchPage('loksewa', loksewa.cursor)).cursor, null);
  assert.deepEqual(requests, [
    ['/api/updates', 'no-cache'],
    ['/api/updates?department=Tender&cursor=next%2F%2B', 'default'],
    ['/api/ipo?cursor=next%2F%2B', 'default'],
    ['/api/loksewa?page=1', 'default'],
    ['/api/loksewa?page=2', 'default'],
  ]);
  body = { error: 'unavailable' };
  await assert.rejects(fetchPage('loksewa'), /Unexpected loksewa response/);
});

test('subject pages request only their topic and can sort matches from the entire snapshot', async t => {
  const { fetchPage, sliceKeys, sortStories } = await import('../src/feed-pages.ts');
  for (const sort of ['top', 'latest']) {
    assert.deepEqual(sliceKeys(sort, 'all'), ['gov', 'ipo']);
    assert.deepEqual(sliceKeys(sort, 'government'), ['gov']);
    for (const topic of ['banking', 'health', 'education', 'transport', 'energy', 'tech', 'safety']) {
      assert.deepEqual(sliceKeys(sort, topic), [topic]);
    }
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/updates?topic=banking');
    assert.equal(options.cache, 'no-cache');
    return Response.json({ stale: true, items: [
      { id: 'other', tags: ['health'] },
      { id: 'new', title: 'New deposit rates', tags: ['banking'], createdAt: '2026-12-31' },
      { id: 'old', title: 'Bond sale', tags: ['banking'], createdAt: '2026-10-01', likesCount: 20 },
    ] });
  });
  const page = await fetchPage(sliceKeys('latest', 'banking')[0], null, true);
  assert.equal(page.stale, true);
  assert.equal(page.cursor, null);
  assert.equal(page.stories.length, 2);
  assert.equal(sortStories(page.stories, 'top')[0].title, 'Bond sale');
  assert.equal(sortStories(page.stories, 'latest')[0].title, 'New deposit rates');
});

test('searchOfficialUpdates requests the search endpoint, normalizes hits, and forwards abort signal', async () => {
  const { searchOfficialUpdates } = await import('../src/feed-pages.ts');
  const requests = [];
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({ url, signal: init?.signal });
      return Response.json({
        updates: [
          null,
          'bad-entry',
          { id: 'u1', title: 'बोलपत्र सूचना', description: 'Tender summary', createdAt: '2026-11-06T09:30:07.143Z' },
          { id: 'u1', title: 'Duplicate', description: 'Ignored' },
        ],
        suggestions: [],
        faqs: [],
      });
    };
    const controller = new AbortController();
    const stories = await searchOfficialUpdates('  बोलपत्र  ', controller.signal);
    assert.equal(requests[0].url, '/api/search?q=%E0%A4%AC%E0%A5%8B%E0%A4%B2%E0%A4%AA%E0%A4%A4%E0%A5%8D%E0%A4%B0');
    assert.equal(requests[0].signal.aborted, false);
    assert.equal(stories.length, 1);
    assert.equal(stories[0].topic, 'government');
    assert.equal(stories[0].content, 'Tender summary');
    assert.equal(stories[0].url, 'https://nepal.gov.np/updates/u1');
    assert.notEqual(stories[0].timeLabel, 'Recent');
    assert.notEqual(stories[0].fullDate, 'Recently posted');
    assert.ok(stories[0].timestamp > 0);

    const abortController = new AbortController();
    globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      abortController.abort();
    });
    await assert.rejects(() => searchOfficialUpdates('cancel-me', abortController.signal), /aborted/);

    globalThis.fetch = async () => Response.json({ items: [] });
    await assert.rejects(() => searchOfficialUpdates('test'), /Unexpected search response/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stalled feed requests abort and reject after their timeout', async () => {
  await assert.rejects(
    withFeedRequestTimeout(
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      5,
    ),
    { name: 'AbortError' },
  );
});

test('combined feed reserves at most one IPO per four unique government notices', async () => {
  const { combinedStories } = await import('../src/feed-pages.ts');
  const stories = (topic, offset) => Array.from({ length: 10 }, (_, i) => ({
    topic, url: '/' + topic + i, timestamp: offset + i, likesCount: offset + i,
  }));
  const news = stories('government', 0);
  const ipo = stories('ipo', 100);
  const top = combinedStories([...news, news[0], news[1]], ipo, 'top');
  assert.deepEqual(top.map(row => row.topic === 'ipo' ? row.url : '').filter(Boolean), ['/ipo9', '/ipo8']);
  assert.equal(top[4], ipo[9]);
  assert.equal(top[9], ipo[8]);
  const latest = combinedStories(news, ipo, 'latest');
  assert.equal(latest.length, 12);
  assert.deepEqual(latest, latest.toSorted((a, b) => b.timestamp - a.timestamp));
  assert.equal(combinedStories(news.slice(0, 3), ipo, 'top').length, 3);
  assert.equal(combinedStories([], ipo, 'top').length, ipo.length);
  assert.equal(ipo[0].url, '/ipo0', 'the IPO feed keeps its own order');
});
