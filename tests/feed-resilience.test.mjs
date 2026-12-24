import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isCombinedFeedReady,
  resolveReadyFeedStatus,
  waitForAnyFeedSuccess,
} from '../src/feed-readiness.ts';
import { FEED_REQUEST_TIMEOUT_MS, withFeedRequestTimeout } from '../src/feed-request.ts';

test('isCombinedFeedReady satisfies full truth table', () => {
  const cases = [
    { hasStories: false, govAttempted: false, ipoAttempted: false, expected: false },
    { hasStories: false, govAttempted: true, ipoAttempted: false, expected: false },
    { hasStories: false, govAttempted: false, ipoAttempted: true, expected: false },
    { hasStories: false, govAttempted: true, ipoAttempted: true, expected: true },
    { hasStories: true, govAttempted: false, ipoAttempted: false, expected: true },
    { hasStories: true, govAttempted: true, ipoAttempted: false, expected: true },
    { hasStories: true, govAttempted: false, ipoAttempted: true, expected: true },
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
