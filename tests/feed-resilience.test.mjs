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
