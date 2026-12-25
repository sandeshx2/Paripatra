import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  isCombinedFeedReady,
  resolveReadyFeedStatus,
  waitForAnyFeedSuccess,
} from '../src/feed-readiness.ts';
import { withFeedRequestTimeout } from '../src/feed-request.ts';
import { formatRelativeTime, normalizeFeedItem } from '../src/utils.ts';

test('relative dates retain their labels and formatted dates', () => {
  const originalNow = Date.now;
  const fixedNow = Date.parse('2026-12-06T12:00:00.000Z');
  Date.now = () => fixedNow;

  try {
    assert.deepEqual(formatRelativeTime(), {
      timeLabel: 'Recent',
      fullDate: 'Recently posted',
      timestamp: 0,
    });
    assert.deepEqual(formatRelativeTime('not-a-date'), {
      timeLabel: 'not-a-date',
      fullDate: 'not-a-date',
      timestamp: 0,
    });

    const justNow = new Date('2026-12-06T11:59:30.000Z');
    assert.equal(formatRelativeTime(justNow.toISOString()).timeLabel, 'Just now');

    const recent = new Date('2026-12-06T11:59:00.000Z');
    assert.deepEqual(formatRelativeTime(recent.toISOString()), {
      timeLabel: '1m ago',
      fullDate: new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(recent),
      timestamp: recent.getTime(),
    });

    assert.equal(
      formatRelativeTime('2026-12-06T11:00:00.000Z').timeLabel,
      '1h ago',
    );
    assert.equal(
      formatRelativeTime('2026-12-05T12:00:00.000Z').timeLabel,
      '1d ago',
    );
    assert.equal(
      formatRelativeTime('2026-11-29T12:00:00.000Z').timeLabel,
      '7d ago',
    );

    const eightDaysAgo = new Date('2026-11-28T12:00:00.000Z');
    assert.equal(
      formatRelativeTime(eightDaysAgo.toISOString()).timeLabel,
      new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
      }).format(eightDaysAgo),
    );

    const archived = new Date('2026-11-01T12:00:00.000Z');
    assert.deepEqual(formatRelativeTime(archived.toISOString()), {
      timeLabel: new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
      }).format(archived),
      fullDate: new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(archived),
      timestamp: archived.getTime(),
    });
  } finally {
    Date.now = originalNow;
  }
});

test('date formatters are reused across multiple feed items', async () => {
  const originalFormatter = Intl.DateTimeFormat;
  const originalNow = Date.now;
  Date.now = () => Date.parse('2026-12-06T12:00:00.000Z');
  let constructorCalls = 0;

  Intl.DateTimeFormat = class extends originalFormatter {
    constructor(...args) {
      constructorCalls += 1;
      super(...args);
    }
  };

  try {
    const cacheModule = await import(`../src/utils.ts?cache-test=${Math.random()}`);
    for (let index = 0; index < 4; index += 1) {
      cacheModule.formatRelativeTime('2026-12-05T12:00:00.000Z');
      cacheModule.formatRelativeTime('2026-11-01T12:00:00.000Z');
    }
    assert.equal(constructorCalls, 2);
  } finally {
    Intl.DateTimeFormat = originalFormatter;
    Date.now = originalNow;
  }
});

test('feed normalization keeps expected story fields', () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse('2026-12-06T12:00:00.000Z');

  try {
    const publishedDate = new Date('2026-12-06T10:00:00.000Z');
    const story = normalizeFeedItem(
      {
        id: 'notice-123',
        title: 'IPO issue opens for applications',
        content: 'Applications are open through MeroShare.',
        publishedDate: publishedDate.toISOString(),
        source: 'Sharesansar',
        attachments: [{ name: 'notice.pdf' }],
        likes: [{ id: 'like-1' }],
      },
      'ipo',
      0,
    );

    assert.equal(story.key, 'ipo:notice-123');
    assert.equal(story.topic, 'ipo');
    assert.equal(story.categoryLabel, 'IPO · Open');
    assert.equal(story.timeLabel, '2h ago');
    assert.equal(
      story.fullDate,
      new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(publishedDate),
    );
    assert.equal(story.attachmentsCount, 1);
    assert.equal(story.likesCount, 1);
    assert.equal(story.url, 'https://nepal.gov.np/updates/notice-123');
  } finally {
    Date.now = originalNow;
  }
});

test('feed normalization assigns government, tender, and Loksewa topics', () => {
  const cases = [
    { origin: 'government', department: 'Ministry of Finance', topic: 'government' },
    { origin: 'tender', department: 'Public Procurement', topic: 'tender' },
    { origin: 'loksewa', department: 'Public Service Commission', topic: 'loksewa' },
  ];

  cases.forEach(({ origin, department, topic }, index) => {
    const story = normalizeFeedItem(
      {
        id: `story-${index}`,
        title: `Notice ${index}`,
        publishedDate: '2026-12-06T10:00:00.000Z',
        author: { department },
      },
      origin,
      index,
    );
    assert.equal(story.topic, topic);
  });
});

test('combined feed shows the first source with stories while waiting for its sibling', () => {
  assert.equal(
    isCombinedFeedReady({
      hasStories: true,
      govAttempted: true,
      ipoAttempted: false,
    }),
    true,
  );
  assert.equal(
    isCombinedFeedReady({
      hasStories: false,
      govAttempted: true,
      ipoAttempted: false,
    }),
    false,
  );
  assert.equal(
    isCombinedFeedReady({
      hasStories: false,
      govAttempted: true,
      ipoAttempted: true,
    }),
    true,
  );
});

test('combined feed data readiness resolves on first success and waits when all fail', async () => {
  let resolveGov;
  let resolveIpo;
  const govRequest = new Promise((resolve) => {
    resolveGov = resolve;
  });
  const ipoRequest = new Promise((resolve) => {
    resolveIpo = resolve;
  });
  const readiness = waitForAnyFeedSuccess([govRequest, ipoRequest]);

  resolveGov(true);
  assert.equal(await readiness, true);
  resolveIpo(false);

  assert.equal(
    await waitForAnyFeedSuccess([Promise.resolve(false), Promise.resolve(false)]),
    false,
  );
});

test('a recovered feed clears a stale error status', () => {
  assert.equal(resolveReadyFeedStatus('error', false), 'success');
  assert.equal(resolveReadyFeedStatus('error', true), null);
  assert.equal(resolveReadyFeedStatus('loading', true), 'error');
  assert.equal(resolveReadyFeedStatus('loading', false), 'success');
  assert.equal(resolveReadyFeedStatus('refreshing', false), null);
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

test('production HTML and assets do not request or reference the Material Symbols font', async () => {
  const distDirectory = new URL('../dist/', import.meta.url);
  const assetDirectory = new URL('../dist/assets/', import.meta.url);
  const [distFiles, assets] = await Promise.all([
    readdir(distDirectory),
    readdir(assetDirectory),
  ]);
  const productionFiles = [
    ...distFiles.filter((name) => name.endsWith('.html')).map((name) => new URL(name, distDirectory)),
    ...assets
      .filter((name) => /\.(?:js|css)$/.test(name))
      .map((name) => new URL(name, assetDirectory)),
  ];
  const productionSource = (await Promise.all(
    productionFiles.map((file) => readFile(file, 'utf8')),
  )).join('\n');

  assert.doesNotMatch(
    productionSource,
    /Material(?:\+|%20|\s|-)Symbols|material[-_]?symbols/i,
  );
});

test('production JavaScript and CSS remain within gzip budgets', async () => {
  const assetDirectory = new URL('../dist/assets/', import.meta.url);
  const assets = await readdir(assetDirectory);
  const javascriptFiles = assets.filter((name) => name.endsWith('.js'));
  const cssFiles = assets.filter((name) => name.endsWith('.css'));

  assert.ok(javascriptFiles.length > 0, 'production JavaScript assets exist');
  assert.ok(cssFiles.length > 0, 'production CSS assets exist');

  const javascriptBytes = await Promise.all(
    javascriptFiles.map(async (name) =>
      gzipSync(await readFile(new URL(name, assetDirectory))).byteLength,
    ),
  );
  const cssBytes = await Promise.all(
    cssFiles.map(async (name) =>
      gzipSync(await readFile(new URL(name, assetDirectory))).byteLength,
    ),
  );

  assert.ok(
    javascriptBytes.reduce((total, bytes) => total + bytes, 0) < 100 * 1024,
    'all production JavaScript stays below 100 KiB gzipped',
  );
  assert.ok(
    cssBytes.reduce((total, bytes) => total + bytes, 0) < 10 * 1024,
    'all production CSS stays below 10 KiB gzipped',
  );
});
