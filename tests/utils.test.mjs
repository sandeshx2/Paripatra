import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatRelativeTime,
  loadSavedStories,
  normalizeFeedItem,
  persistSavedStories,
} from '../src/utils.ts';

function withFixedNow(isoString, fn) {
  const originalNow = Date.now;
  Date.now = () => Date.parse(isoString);
  try {
    return fn();
  } finally {
    Date.now = originalNow;
  }
}

function createMemoryStorage(overrides = {}) {
  const store = new Map();
  return {
    getItem(key) {
      if (overrides.getItem) return overrides.getItem(key);
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (overrides.setItem) return overrides.setItem(key, value);
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function withMockLocalStorage(storage, fn) {
  const original = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  try {
    return fn(storage);
  } finally {
    if (original === undefined) {
      delete globalThis.localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: original,
        configurable: true,
        writable: true,
      });
    }
  }
}

test('formatRelativeTime handles boundary intervals and future timestamps', () => {
  withFixedNow('2026-12-06T12:00:00.000Z', () => {
    assert.equal(formatRelativeTime('2026-12-06T12:05:00.000Z').timeLabel, 'Just now');
    assert.equal(formatRelativeTime('2026-12-06T11:59:01.000Z').timeLabel, 'Just now');
    assert.equal(formatRelativeTime('2026-12-06T11:59:00.000Z').timeLabel, '1m ago');
    assert.equal(formatRelativeTime('2026-12-06T11:01:00.000Z').timeLabel, '59m ago');
    assert.equal(formatRelativeTime('2026-12-06T11:00:00.000Z').timeLabel, '1h ago');
    assert.equal(formatRelativeTime('2026-12-05T13:00:00.000Z').timeLabel, '23h ago');
    assert.equal(formatRelativeTime('2026-12-05T12:00:00.000Z').timeLabel, '1d ago');
    assert.equal(formatRelativeTime('2026-11-29T12:00:00.000Z').timeLabel, '7d ago');
    assert.notEqual(formatRelativeTime('2026-11-28T12:00:00.000Z').timeLabel, '8d ago');
  });
});

test('normalizeFeedItem sanitizes unsafe URLs and resolves relative paths', () => {
  const unsafeSchemes = [
    'javascript:alert(1)',
    '  JAVASCRIPT:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ];

  unsafeSchemes.forEach((unsafeUrl, index) => {
    const story = normalizeFeedItem(
      { id: `unsafe-${index}`, title: 'Notice', url: unsafeUrl },
      'government',
      index,
    );
    assert.equal(story.url, `https://nepal.gov.np/updates/unsafe-${index}`);
  });

  const relative = normalizeFeedItem(
    { id: 'rel-1', title: 'Relative notice', url: '/updates/rel-1' },
    'government',
    0,
  );
  assert.equal(relative.url, 'https://nepal.gov.np/updates/rel-1');

  const httpLink = normalizeFeedItem(
    { id: 'http-1', title: 'HTTP notice', url: 'http://example.gov.np/doc.pdf' },
    'government',
    1,
  );
  assert.equal(httpLink.url, 'http://example.gov.np/doc.pdf');

  const loksewaFile = normalizeFeedItem(
    { id: 'lok-1', title: 'Loksewa PDF', fileUrl: 'https://nepal.gov.np/files/lok.pdf' },
    'loksewa',
    2,
  );
  assert.equal(loksewaFile.url, 'https://nepal.gov.np/files/lok.pdf');
});

test('normalizeFeedItem handles title, titleEn, content, and key fallbacks', () => {
  const untitled = normalizeFeedItem({}, 'government', 4);
  assert.equal(untitled.title, 'Untitled update');
  assert.equal(untitled.key, 'government:government-Untitled update-4');
  assert.equal(untitled.content, '');
  assert.equal(untitled.titleEn, undefined);
  assert.equal(untitled.attachmentsCount, 0);
  assert.equal(untitled.likesCount, 0);

  const duplicateFields = normalizeFeedItem(
    {
      uuid: 'uuid-99',
      title: '  Cabinet Decision  ',
      titleEn: 'Cabinet Decision',
      content: '  Cabinet Decision  ',
    },
    'government',
    0,
  );
  assert.equal(duplicateFields.key, 'government:uuid-99');
  assert.equal(duplicateFields.title, 'Cabinet Decision');
  assert.equal(duplicateFields.titleEn, undefined);
  assert.equal(duplicateFields.content, '');

  const distinctFields = normalizeFeedItem(
    {
      url: 'https://nepal.gov.np/updates/distinct',
      title: 'नेपाली शीर्षक',
      titleEn: 'English Title',
      content: 'Detailed summary body.',
    },
    'government',
    0,
  );
  assert.equal(distinctFields.key, 'government:https://nepal.gov.np/updates/distinct');
  assert.equal(distinctFields.titleEn, 'English Title');
  assert.equal(distinctFields.content, 'Detailed summary body.');
});

test('normalizeFeedItem classifies department labels, tender promotion, and all IPO badges', () => {
  const longDept = normalizeFeedItem(
    {
      id: 'long-dept',
      title: 'Policy update',
      author: { department: 'Ministry of Federal Affairs and General Administration' },
    },
    'government',
    0,
  );
  assert.equal(longDept.categoryLabel, 'Gov Briefing');
  assert.equal(longDept.source, 'Ministry of Federal Affairs and General Administration');

  const promotedTender = normalizeFeedItem(
    {
      id: 'tender-1',
      title: 'Sealed quotation',
      author: { department: '  tender ' },
    },
    'government',
    0,
  );
  assert.equal(promotedTender.topic, 'tender');
  assert.equal(promotedTender.categoryLabel, 'Tender');

  const ipoCases = [
    { title: 'XYZ Hydropower IPO Allotment Result Published', label: 'IPO · Allotted', variant: 'success' },
    { title: 'ABC Bank IPO Listing on NEPSE', label: 'IPO · Allotted', variant: 'success' },
    { title: 'DEF Insurance IPO Issue Opens Today', label: 'IPO · Open', variant: 'ipo' },
    { title: 'GHI Energy IPO Closes Soon', label: 'IPO · Open', variant: 'ipo' },
    { title: 'SEBON Approves JKL IPO Pipeline', label: 'IPO · SEBON', variant: 'ipo' },
    { title: 'MNO Microfinance FPO Notice', label: 'FPO', variant: 'ipo' },
    { title: 'PQR Bank Right Share Book Closure', label: 'Right Share', variant: 'ipo' },
    { title: 'STU Capital Market Update', label: 'IPO / FPO', variant: 'ipo' },
  ];

  ipoCases.forEach(({ title, label, variant }, index) => {
    const story = normalizeFeedItem({ id: `ipo-${index}`, title }, 'ipo', index);
    assert.equal(story.categoryLabel, label);
    assert.equal(story.badgeVariant, variant);
    assert.equal(story.source, 'Sharesansar');
  });
});

test('loadSavedStories and persistSavedStories handle valid, corrupt, and unsafe storage data', () => {
  withMockLocalStorage(createMemoryStorage(), () => {
    assert.deepEqual(loadSavedStories(), []);

    const validStory = normalizeFeedItem(
      { id: 'save-1', title: 'Saved Notice', url: 'https://nepal.gov.np/updates/save-1' },
      'government',
      0,
    );
    persistSavedStories([validStory]);
    assert.deepEqual(loadSavedStories(), JSON.parse(JSON.stringify([validStory])));
  });

  withMockLocalStorage(
    createMemoryStorage({ getItem: () => '{not valid json' }),
    () => {
      assert.deepEqual(loadSavedStories(), []);
    },
  );

  withMockLocalStorage(
    createMemoryStorage({ getItem: () => JSON.stringify({ not: 'an-array' }) }),
    () => {
      assert.deepEqual(loadSavedStories(), []);
    },
  );

  const mixedPayload = [
    null,
    'string-item',
    { key: 'missing-title', url: 'https://nepal.gov.np/1' },
    { key: 'xss-item', title: 'XSS', url: 'javascript:alert(1)' },
  ];
  withMockLocalStorage(
    createMemoryStorage({ getItem: () => JSON.stringify(mixedPayload) }),
    () => {
      const loaded = loadSavedStories();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].key, 'xss-item');
      assert.equal(loaded[0].url, 'https://nepal.gov.np/updates');
    },
  );

  withMockLocalStorage(
    createMemoryStorage({
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    }),
    () => {
      assert.doesNotThrow(() => persistSavedStories([]));
    },
  );
});
