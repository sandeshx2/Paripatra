import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

let server;
let api;
let conversion;
let CalendarTools;
let copyDateText;
let NepaliCalendar;

test.before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  const [apiMod, component, conversionMod, tools] = await Promise.all([
    server.ssrLoadModule('/src/nepali-calendar.ts'),
    server.ssrLoadModule('/src/components/NepaliCalendar.tsx'),
    server.ssrLoadModule('/src/calendar-conversion.ts'),
    server.ssrLoadModule('/src/components/CalendarTools.tsx'),
  ]);
  api = apiMod;
  conversion = conversionMod;
  CalendarTools = tools.default;
  copyDateText = tools.copyDateText;
  NepaliCalendar = component.NepaliCalendar;
});

test.after(async () => {
  await server?.close();
});

test('BS month shifting, bounds, digits, and AD formatting helpers hold', () => {
  assert.deepEqual(api.shiftBsMonth({ year: 2083, month: 12 }, 1), { year: 2084, month: 1 });
  assert.deepEqual(api.shiftBsMonth({ year: 2083, month: 1 }, -1), { year: 2082, month: 12 });
  assert.deepEqual(api.shiftBsMonth({ year: 2083, month: 8 }, -7), { year: 2083, month: 1 });
  assert.deepEqual(api.shiftBsMonth({ year: 2083, month: 8 }, -8), { year: 2082, month: 12 });

  assert.equal(api.isSupportedBsMonth({ year: 1970, month: 1 }), true);
  assert.equal(api.isSupportedBsMonth({ year: 1969, month: 12 }), false);
  assert.equal(api.isSupportedBsMonth({ year: 2090, month: 12 }), true);
  assert.equal(api.isSupportedBsMonth({ year: 2091, month: 1 }), false);
  assert.equal(api.isSupportedBsMonth({ year: 2000, month: 0 }), false);
  assert.equal(api.isSupportedBsMonth({ year: 2000, month: 13 }), false);

  // Navigation stops at the last published month (2083-12) unless today
  // is already beyond it, in which case today itself is the limit.
  assert.deepEqual(api.latestNavigableBsMonth(null), { year: 2083, month: 12 });
  assert.deepEqual(api.latestNavigableBsMonth({ year: 2083, month: 8 }), {
    year: 2083,
    month: 12,
  });
  assert.deepEqual(api.latestNavigableBsMonth({ year: 2084, month: 1 }), {
    year: 2084,
    month: 1,
  });
  assert.equal(api.isAfterBsMonth({ year: 2084, month: 1 }, { year: 2083, month: 12 }), true);
  assert.equal(api.isAfterBsMonth({ year: 2083, month: 12 }, { year: 2083, month: 12 }), false);

  // Browsing is limited to the current BS year and the previous one.
  assert.deepEqual(api.earliestNavigableBsMonth({ year: 2083, month: 8 }), {
    year: 2082,
    month: 1,
  });
  assert.deepEqual(api.earliestNavigableBsMonth({ year: 2084, month: 1 }), {
    year: 2083,
    month: 1,
  });
  assert.deepEqual(api.earliestNavigableBsMonth(null), { year: 2082, month: 1 });
  assert.equal(api.isBeforeBsMonth({ year: 2081, month: 12 }, { year: 2082, month: 1 }), true);
  assert.equal(api.isBeforeBsMonth({ year: 2082, month: 1 }, { year: 2082, month: 1 }), false);

  // Backward month crossings: virtual index -1 is the previous month's
  // last day (offset 0), -4 is four days before day 1 (offset 3).
  assert.equal(api.backwardCrossingOffset(-1), 0);
  assert.equal(api.backwardCrossingOffset(-4), 3);
  assert.equal(api.backwardCrossingOffset(-7), 6);

  // BS day 31/32 dates are valid BS even when the Gregorian month with
  // the same number is shorter (regression: Ashwin/Shrawan months were
  // rejected and showed "Calendar month unavailable").
  assert.equal(api.isValidBsDateString('2083-06-31'), true);
  assert.equal(api.isValidBsDateString('2083-02-32'), true);
  assert.equal(api.isValidBsDateString('2083-13-01'), false);
  assert.equal(api.isValidAdDateString('2026-06-31'), false);

  assert.equal(api.toNepaliDigits(2083), '२०८३');
  assert.equal(api.toNepaliDigits('27'), '२७');

  // 2026-12-13 is a Sunday; UTC-anchored formatting must not drift by timezone.
  assert.equal(api.formatAdDate('2026-12-13'), 'Dec 13, 2026');
  assert.equal(
    api.formatAdDate('2026-12-13', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Pacific/Kiritimati' }),
    '12',
    'custom formatters stay anchored at UTC noon',
  );
  assert.equal(api.describeDayOffset('2024-03-01', '2024-02-28'), 'in 2 days');
  assert.equal(api.describeDayOffset('2026-12-31', '2027-01-01'), 'Yesterday');
  assert.equal(api.formatAdMonthRange('2026-12-16', '2027-01-14'), 'Dec/Jan');
  assert.equal(api.formatAdMonthRange('2026-12-01', '2026-12-30'), 'Dec');
  assert.equal(api.formatAdMonthRange('invalid', '2027-01-14'), '');
  // Malformed dates never throw during render: raw string passes through,
  // offsets come back empty instead of a wrong day count.
  assert.equal(api.formatAdDate('2026-12'), '2026-12');
  assert.equal(api.formatAdDate('2026-02-31'), '2026-02-31');
  assert.equal(api.describeDayOffset('2026-12', '2026-12-13'), '');
  assert.match(
    api.formatAdDate('2026-12-13', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }),
    /Sunday/,
  );

  const described = api.describeSelectedDay({
    bs: '2083-08-27',
    ad: '2026-12-13',
    isSaturday: false,
    holidays: ['Example Holiday'],
  });
  assert.match(described, /27 Mangsir 2083/);
  assert.match(described, /Sunday/);
  assert.match(described, /Holiday: Example Holiday/);

  // No named holiday: Saturdays read as the weekly holiday, other days
  // are explicitly working days — the detail line always states the type.
  assert.match(
    api.describeSelectedDay({ bs: '2083-08-05', ad: '2026-11-21', isSaturday: true }),
    /Saturday,\s*Nov 21, 2026 · Saturday holiday/,
  );
  assert.match(
    api.describeSelectedDay({ bs: '2083-08-01', ad: '2026-11-17', isSaturday: false }),
    /Tuesday,\s*Nov 17, 2026 · Working day/,
  );

  // Relative offset vs today (2026-12-13): today/tomorrow/yesterday and
  // day counts either way, appended after a "|" separator.
  assert.equal(api.describeDayOffset('2026-12-13', '2026-12-13'), 'Today');
  assert.equal(api.describeDayOffset('2026-12-14', '2026-12-13'), 'Tomorrow');
  assert.equal(api.describeDayOffset('2026-12-12', '2026-12-13'), 'Yesterday');
  assert.equal(api.describeDayOffset('2026-12-16', '2026-12-13'), 'in 3 days');
  assert.equal(api.describeDayOffset('2026-12-10', '2026-12-13'), '3 days ago');
  assert.match(
    api.describeSelectedDay(
      { bs: '2083-08-05', ad: '2026-11-21', isSaturday: true },
      '2026-12-13',
    ),
    /Saturday holiday \| 22 days ago$/,
  );
  // Holiday names become Google searches explaining the holiday.
  assert.deepEqual(api.holidayNames({ holidays: ['Tihar'] }), ['Tihar']);
  assert.deepEqual(api.holidayNames({}), []);
  assert.equal(
    api.googleSearchForHoliday('Nepali New Year'),
    'https://www.google.com/search?q=what%20is%20Nepali%20New%20Year',
  );
  assert.equal(
    api.googleSearchForHoliday("Martyrs' Memorial Day"),
    "https://www.google.com/search?q=what%20is%20Martyrs'%20Memorial%20Day",
  );

  assert.deepEqual(
    api.describeSelectedDayParts(
      { bs: '2083-08-28', ad: '2026-12-14', isSaturday: false },
      '2026-12-13',
    ),
    {
      main: '28 Mangsir 2083 · Monday, Dec 14, 2026',
      dayType: 'Working day',
      relative: 'Tomorrow',
    },
  );
});

test('calendar navigation stays within the same bounds for buttons, keys and converted dates', () => {
  const today = { year: 2083, month: 9 };
  assert.equal(api.isNavigableBsMonth({ year: 2081, month: 12 }, today), false);
  assert.equal(api.isNavigableBsMonth({ year: 2082, month: 1 }, today), true);
  assert.equal(api.isNavigableBsMonth({ year: 2083, month: 12 }, today), true);
  assert.equal(api.isNavigableBsMonth({ year: 2084, month: 1 }, today), false);
  assert.equal(api.isNavigableBsMonth({ year: 2085, month: 1 }, today), false);
  assert.equal(api.isNavigableBsMonth({ year: 2083, month: 13 }, today), false);

  const provisionalToday = { year: 2084, month: 3 };
  assert.equal(api.isNavigableBsMonth(provisionalToday, provisionalToday), true);
  assert.equal(api.isNavigableBsMonth({ year: 2084, month: 4 }, provisionalToday), false);
  assert.equal(api.isNavigableBsMonth({ year: 2082, month: 12 }, provisionalToday), false);
});

test('calendar package provides today and month grids without network requests', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network request');
  });

  const today = await api.loadCalendarToday();
  assert.equal(api.isValidBsDateString(today.bs), true);
  assert.equal(api.isValidAdDateString(today.ad), true);
  assert.equal(today.bsDate.year, Number(today.bs.slice(0, 4)));
  assert.equal(today.bsDate.month, Number(today.bs.slice(5, 7)));
  assert.equal(today.bsDate.day, Number(today.bs.slice(8, 10)));

  const mangsir = await api.fetchNepaliMonth(2083, 8);
  assert.equal(mangsir.bsYear, 2083);
  assert.equal(mangsir.bsMonth, 8);
  assert.equal(mangsir.monthEn, 'Mangsir');
  assert.equal(mangsir.isProvisional, false);
  assert.ok(mangsir.weeks.every((week) => week.length === 7));

  const ashwin = await api.fetchNepaliMonth(2083, 6);
  assert.equal(ashwin.bsMonth, 6);
  assert.equal(ashwin.monthEn, 'Ashwin');
  assert.equal(ashwin.daysInMonth, 31);
  const lastDay = ashwin.weeks.flat().find((cell) => cell?.day === 31);
  assert.equal(lastDay?.bs, '2083-06-31');
  assert.ok(lastDay?.tithi?.nameEn);
  assert.ok(lastDay?.tithi?.nameNe);

  // Lunar day (tithi) formatting omits redundant paksha for Purnima/Ausi.
  const purnima = { number: 15, nameEn: 'Purnima', nameNe: 'पूर्णिमा', pakshaEn: 'Shukla', pakshaNe: 'शुक्ल' };
  const ausi = { number: 15, nameEn: 'Ausi', nameNe: 'औँसी', pakshaEn: 'Krishna', pakshaNe: 'कृष्ण' };
  const panchami = { number: 5, nameEn: 'Panchami', nameNe: 'पञ्चमी', pakshaEn: 'Krishna', pakshaNe: 'कृष्ण' };
  assert.equal(api.formatTithi(purnima), 'Purnima');
  assert.equal(api.formatTithiNe(purnima), 'पूर्णिमा');
  assert.equal(api.formatTithi(ausi), 'Ausi');
  assert.equal(api.formatTithiNe(ausi), 'औँसी');
  assert.equal(api.formatTithi(panchami), 'Krishna Panchami');
  assert.equal(api.formatTithiNe(panchami), 'कृष्ण पञ्चमी');
  assert.match(
    api.describeSelectedDay({ bs: '2083-09-14', ad: '2026-12-29', isSaturday: false, tithi: panchami }),
    /Working day · Krishna Panchami$/,
  );

  await assert.rejects(api.fetchNepaliMonth(2083, 13), RangeError);
  await assert.rejects(api.fetchNepaliMonth(1969, 1), RangeError);
  assert.equal(fetch.mock.callCount(), 0);
});

test('converter accepts Nepali digits and converts in both directions, including leap and 32-day dates', async (t) => {
  const dates = [
    { bs: '2083-03-32', ad: '2026-07-16' },
    { bs: '2080-11-17', ad: '2024-02-29' },
    { bs: '1970-01-01', ad: '1913-04-13' },
    { bs: '2090-12-30', ad: '2034-04-13' },
  ];
  assert.equal(conversion.dateFromFields('२०८३', '3', '३२'), '2083-03-32');
  assert.equal(conversion.dateFromFields('2025', '4', '1'), '2025-04-01');
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network request');
  });
  for (const pair of dates) {
    for (const source of ['bs', 'ad']) {
      const converted = await conversion.convertCalendarDate(source, pair[source]);
      assert.equal(converted.bs, pair.bs);
      assert.equal(converted.ad, pair.ad);
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('converter rejects invalid and out-of-range dates with RangeError', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network request');
  });
  for (const date of ['2023-02-29', '1913-04-12', '2034-04-14']) {
    await assert.rejects(conversion.convertCalendarDate('ad', date), RangeError);
  }
  for (const date of ['1969-12-30', '2083-12-33', '2091-01-01']) {
    await assert.rejects(conversion.convertCalendarDate('bs', date), RangeError);
  }
  await assert.rejects(conversion.convertCalendarDate('bs', '2083-09-32'), RangeError);
  await assert.rejects(conversion.convertCalendarDate('bs', '2083-09-31'), /30 days/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('converter uses the open calendar for known dates and exact BS month lengths', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  const cell = { bs: '2083-09-30', ad: '2027-01-14' };
  const month = { bsYear: 2083, bsMonth: 9, monthEn: 'Poush', daysInMonth: 30, weeks: [[null, cell]] };
  assert.deepEqual(await conversion.convertCalendarDate('ad', cell.ad, month), cell);
  assert.deepEqual(await conversion.convertCalendarDate('bs', cell.bs, month), cell);
  await assert.rejects(conversion.convertCalendarDate('bs', '2083-09-31', month), /has 30 days/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('copyDateText uses the Clipboard API and falls back to execCommand when unavailable or blocked', async () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  const originalDocument = globalThis.document;
  try {
    let copied = '';
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { copied = text; } },
    });
    assert.equal(await copyDateText('2026-12-26'), true);
    assert.equal(copied, '2026-12-26');

    let removed = false;
    let selectedRange = null;
    const field = {
      value: '',
      style: {},
      setAttribute() {},
      select() {},
      setSelectionRange(start, end) { selectedRange = [start, end]; },
      remove() { removed = true; },
    };
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('blocked'); } },
    });
    globalThis.document = {
      createElement: () => field,
      body: { append() {} },
      execCommand: (command) => command === 'copy' && field.value === '2083-09-11',
    };
    assert.equal(await copyDateText('2083-09-11'), true);
    assert.deepEqual(selectedRange, [0, 10]);
    assert.equal(removed, true);

    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    globalThis.document = {
      createElement: () => field,
      body: { append() {} },
      execCommand: () => false,
    };
    assert.equal(await copyDateText('2083-09-11'), false);
  } finally {
    globalThis.document = originalDocument;
    if (originalClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', originalClipboard);
    else delete globalThis.navigator.clipboard;
  }
});

test('calendar tools show the selected date, its copy action and named holidays', () => {
  const date = { day: 1, bs: '2082-01-01', ad: '2025-04-14', holidays: ['Nepali New Year'] };
  const html = renderToStaticMarkup(React.createElement(CalendarTools, {
    date, today: { year: 2083, month: 9 }, month: { monthEn: 'Baishakh', weeks: [[null, date]] }, onSelect() {},
  }));
  assert.match(html, /aria-label="BS to AD"/);
  assert.match(html, /aria-label="AD to BS"/);
  assert.match(html, /class="lucide lucide-arrow-right/);
  assert.match(html, /role="combobox"[^>]*>Baishakh \(1\)/);
  assert.match(html, /April 14, 2025 AD/);
  assert.match(html, /Copy 2025-04-14/);
  assert.match(html, /Holidays in Baishakh/);
  assert.match(html, /Nepali New Year/);
  assert.match(html, /href="https:\/\/www\.google\.com\/search\?q=what%20is%20Nepali%20New%20Year"/);
});

test('dates outside the browsing range remain copyable', () => {
  const html = renderToStaticMarkup(React.createElement(CalendarTools, {
    date: { bs: '2085-09-27', ad: '2029-01-11' },
    today: { year: 2083, month: 9 },
    onSelect() {},
  }));
  assert.match(html, /Copy 2029-01-11/);
});

test('month picker handles an empty date while the calendar is loading', () => {
  const html = renderToStaticMarkup(React.createElement(CalendarTools, { date: null, today: null, onSelect() {} }));
  assert.match(html, /role="combobox"[^>]*>Month</);
  assert.doesNotMatch(html, /aria-activedescendant/);
});

test('selecting a month triggers conversion automatically when year and day are filled', async () => {
  const source = await read('src/components/CalendarTools.tsx');
  assert.match(source, /onChange=\{\(value\) => \{\s*edit\('month', value\);\s*void run\(value, true\);\s*\}\}/);
  assert.match(source, /if \(auto && \(!y\.trim\(\) \|\| !d\.trim\(\)\)\) return;/);
});

test('standalone calendar opens the month panel without a dropdown button', () => {
  const html = renderToStaticMarkup(React.createElement(NepaliCalendar, { standalone: true }));
  assert.match(html, /id="nepali-calendar-panel"/);
  assert.match(html, /Loading calendar…/);
  assert.doesNotMatch(html, /nepali-calendar-bar|aria-expanded|View full calendar/);
});

test('a prefetched panel has keyboard controls on its first render, before loading the grid', async () => {
  const { default: Panel } = await server.ssrLoadModule('/src/components/NepaliCalendarPanel.tsx');
  const props = { open: true, today: await api.loadCalendarToday(), todayState: 'ready' };
  const inline = renderToStaticMarkup(React.createElement(Panel, props));
  assert.match(inline, /<button [^>]*aria-label="Previous month"/);
  assert.doesNotMatch(inline, /Date converter/);

  const standalone = renderToStaticMarkup(React.createElement(Panel, {
    ...props, standalone: true, tools: { default: CalendarTools },
  }));
  assert.match(standalone, /<form aria-label="Date converter"/);
  assert.doesNotMatch(standalone, /Loading calendar tools/);
});

test('home calendar panel links to /calander', async () => {
  const source = await read('src/components/NepaliCalendarPanel.tsx');
  assert.match(
    source,
    /\{!standalone && \(\s*<a className="nepali-cal-today-btn" href="\/calander">\s*View full calendar/,
  );
  assert.match(source, /className="nepali-cal-ad-months"/);
  assert.match(source, /className="nepali-cal-day-ad" aria-hidden="true">\{adDay\}/);
});

test('NepaliCalendar renders the collapsed today bar (loading) and is wired into the home page', async () => {
  const html = renderToStaticMarkup(React.createElement(NepaliCalendar));
  assert.match(html, /class="nepali-calendar-bar"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /aria-controls="nepali-calendar-panel"/, 'no dangling aria-controls while collapsed');
  assert.doesNotMatch(html, /disabled/, 'bar stays focusable while today loads');
  assert.match(html, /Loading Nepal date…/);
  assert.doesNotMatch(html, /Date converter|Loading calendar tools/);
  assert.doesNotMatch(html, /id="nepali-calendar-panel"/, 'month grid stays closed until expanded');

  const main = await read('src/main.tsx');
  assert.match(main, /<NepaliCalendar \/>/, 'calendar bar sits on the home page');
  assert.ok(
    main.indexOf('<NepaliCalendar />') < main.indexOf('folio-search-row'),
    'calendar bar sits above the search bar',
  );
});
