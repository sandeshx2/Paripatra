import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

async function loadCalendarModules() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const [api, component] = await Promise.all([
      server.ssrLoadModule('/src/nepali-calendar.ts'),
      server.ssrLoadModule('/src/components/NepaliCalendar.tsx'),
    ]);
    return {
      api,
      NepaliCalendar: component.NepaliCalendar,
      NepaliCalendarBoundary: component.NepaliCalendarBoundary,
      close: () => server.close(),
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

test('BS month shifting, bounds, digits, and AD formatting helpers hold', async () => {
  const { api, close } = await loadCalendarModules();
  try {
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
  } finally {
    await close();
  }
});

test('API client hits /v1/today and /v1/calendars and rejects HTTP failures', async () => {
  const { api, close } = await loadCalendarModules();
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).endsWith('/v1/today')) {
        return {
          ok: true,
          json: async () => ({
            bs: '2083-08-27',
            bsDate: { year: 2083, month: 8, day: 27, monthEn: 'Mangsir', monthNe: 'मङ्सिर' },
            ad: '2026-12-13',
            weekdayEn: 'Sunday',
            weekdayNe: 'आइतबार',
            formattedEn: '27 Mangsir 2083',
            formattedNe: '२७ मङ्सिर २०८३',
            isSaturday: false,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          bsYear: 2083,
          bsMonth: 8,
          monthEn: 'Mangsir',
          monthNe: 'मङ्सिर',
          isProvisional: false,
          weeks: [
            [
              null,
              null,
              { day: 1, bs: '2083-08-01', ad: '2026-11-17', isSaturday: false },
              { day: 2, bs: '2083-08-02', ad: '2026-11-18', isSaturday: false },
              { day: 3, bs: '2083-08-03', ad: '2026-11-19', isSaturday: false },
              { day: 4, bs: '2083-08-04', ad: '2026-11-20', isSaturday: false },
              { day: 5, bs: '2083-08-05', ad: '2026-11-21', isSaturday: true },
            ],
          ],
        }),
      };
    };

    const today = await api.fetchNepaliToday();
    assert.equal(today.bs, '2083-08-27');

    const month = await api.fetchNepaliMonth(2083, 8);
    assert.equal(month.bsYear, 2083);

    assert.deepEqual(calls, [
      `${api.NEPALI_CALENDAR_API_BASE}/v1/today`,
      `${api.NEPALI_CALENDAR_API_BASE}/v1/calendars/2083/8`,
    ]);

    // A BS month containing day 31 in a Gregorian-short month validates.
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        bsYear: 2083,
        bsMonth: 6,
        monthEn: 'Ashwin',
        monthNe: 'असोज',
        isProvisional: false,
        weeks: [
          [
            null,
            null,
            null,
            null,
            { day: 1, bs: '2083-06-01', ad: '2026-09-17', isSaturday: false },
            { day: 2, bs: '2083-06-02', ad: '2026-09-18', isSaturday: false },
            { day: 3, bs: '2083-06-03', ad: '2026-09-19', isSaturday: true, holidays: ['Constitution Day'] },
          ],
          [
            { day: 31, bs: '2083-06-31', ad: '2026-10-17', isSaturday: true, holidays: ['Phulpati'] },
            null,
            null,
            null,
            null,
            null,
            null,
          ],
        ],
      }),
    });
    const ashwin = await api.fetchNepaliMonth(2083, 6);
    assert.equal(ashwin.bsMonth, 6);

    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    await assert.rejects(api.fetchNepaliToday(), /responded 500/);
    await assert.rejects(api.fetchNepaliMonth(2083, 8), /responded 500/);

    // Malformed payloads are rejected as fetch failures (retryable UI),
    // never rendered: missing today fields, bad cell dates, short weeks.
    globalThis.fetch = async (url) => ({
      ok: true,
      json: async () =>
        String(url).endsWith('/v1/today')
          ? { bs: '2083-08-27', ad: '2026-12-13' }
          : {
              bsYear: 2083,
              bsMonth: 8,
              monthEn: 'Mangsir',
              monthNe: 'मङ्सिर',
              weeks: [[{ day: 1, bs: '2083-08-01', ad: 'garbage', isSaturday: false }]],
            },
    });
    await assert.rejects(api.fetchNepaliToday(), /Unexpected/);
    await assert.rejects(api.fetchNepaliMonth(2083, 8), /Unexpected/);
  } finally {
    globalThis.fetch = originalFetch;
    await close();
  }
});

test('NepaliCalendar renders the collapsed today bar (loading) and is wired into the home page', async () => {
  const { NepaliCalendar, NepaliCalendarBoundary, close } = await loadCalendarModules();
  try {
    const html = renderToStaticMarkup(React.createElement(NepaliCalendar));
    assert.match(html, /class="nepali-calendar-bar"/);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /aria-controls="nepali-calendar-panel"/, 'no dangling aria-controls while collapsed');
    assert.doesNotMatch(html, /disabled/, 'bar stays focusable while today loads');
    assert.match(html, /Loading Nepal date…/);
    assert.doesNotMatch(html, /nepali-cal-bar-sub/, 'ready/loading bar is a single line');
    assert.doesNotMatch(html, /id="nepali-calendar-panel"/, 'month grid stays closed until expanded');

    // NB: the boundary itself is client-side insurance only — React's
    // legacy SSR renderer rethrows instead of consulting it, so it is
    // not exercised here (malformed-payload rejection above is the
    // realistic guard). Its presence in the module is what matters.
    assert.equal(typeof NepaliCalendarBoundary, 'function');
  } finally {
    await close();
  }

  const main = await read('src/main.tsx');
  assert.match(main, /import \{ NepaliCalendar \} from '\.\/components\/NepaliCalendar';/);
  assert.match(main, /<NepaliCalendar \/>/, 'calendar bar sits on the home page');
  assert.ok(
    main.indexOf('<NepaliCalendar />') < main.indexOf('folio-search-row'),
    'calendar bar sits above the search bar',
  );

  const index = await read('index.html');
  assert.match(index, /rel="preconnect" href="https:\/\/calender\.sandeshx2\.com"/);
});
