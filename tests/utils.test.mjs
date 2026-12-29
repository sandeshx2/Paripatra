import assert from 'node:assert/strict';
import test from 'node:test';
import { formatRelativeTime, normalizeFeedItem } from '../src/utils.ts';

function withFixedNow(isoString, fn) {
  const originalNow = Date.now;
  Date.now = () => Date.parse(isoString);
  try {
    return fn();
  } finally {
    Date.now = originalNow;
  }
}

test('formatRelativeTime handles boundary intervals and future timestamps', () => {
  withFixedNow('2026-12-06T12:00:00.000Z', () => {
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

    assert.equal(formatRelativeTime('2026-12-06T12:05:00.000Z').timeLabel, 'Just now');
    assert.equal(formatRelativeTime('2026-12-06T11:59:01.000Z').timeLabel, 'Just now');
    assert.equal(formatRelativeTime('2026-12-06T11:59:00.000Z').timeLabel, '1m ago');
    assert.equal(formatRelativeTime('2026-12-06T11:01:00.000Z').timeLabel, '59m ago');
    assert.equal(formatRelativeTime('2026-12-06T11:00:00.000Z').timeLabel, '1h ago');
    assert.equal(formatRelativeTime('2026-12-05T13:00:00.000Z').timeLabel, '23h ago');
    assert.equal(formatRelativeTime('2026-12-05T12:00:00.000Z').timeLabel, '1d ago');
    assert.equal(formatRelativeTime('2026-11-29T12:00:00.000Z').timeLabel, '7d ago');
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
  withFixedNow('2026-12-06T12:00:00.000Z', () => {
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
  });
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
