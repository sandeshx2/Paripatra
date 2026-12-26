import { withFeedRequestTimeout } from './feed-request';

// Client for the Nepali Calendar API (https://github.com/sandeshx2/nepali-calendar-api):
// BS <-> AD conversion, BS month calendars with holidays, and today in
// Asia/Kathmandu. The custom domain fronts the same Cloudflare Worker as
// the workers.dev URL and is served over both IPv4 and IPv6; the API sends
// `access-control-allow-origin: *`, so the browser calls it directly (the
// service worker ignores cross-origin requests). Calendar responses are
// immutable for a day and /v1/today for a minute on the API side, so the
// browser HTTP cache does most of the repeat-fetch work.
export const NEPALI_CALENDAR_API_BASE = 'https://calender.sandeshx2.com';
export const NEPALI_CALENDAR_TIMEOUT_MS = 8_000;

export const BS_MONTHS_EN = [
  'Baishakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
] as const;
export const BS_MONTHS_NE = [
  'वैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज',
  'कात्तिक', 'मङ्सिर', 'पुस', 'माघ', 'फागुन', 'चैत',
] as const;

export const BS_MIN_MONTH = { year: 1970, month: 1 } as const;
export const BS_MAX_MONTH = { year: 2090, month: 12 } as const;
/** Last BS month the API publishes authoritatively; later months are
 * provisional projections, so navigation stops here (unless today itself
 * is already beyond it, in which case today is the limit). */
export const BS_LAST_PUBLISHED_MONTH = { year: 2083, month: 12 } as const;

export function bsMonthOrdinal(target: BsMonth): number {
  return target.year * 12 + target.month;
}

export function isAfterBsMonth(target: BsMonth, reference: BsMonth): boolean {
  return bsMonthOrdinal(target) > bsMonthOrdinal(reference);
}

export function latestNavigableBsMonth(today: BsMonth | null | undefined): BsMonth {
  if (today && isAfterBsMonth(today, BS_LAST_PUBLISHED_MONTH)) return today;
  return { ...BS_LAST_PUBLISHED_MONTH };
}

export function isBeforeBsMonth(target: BsMonth, reference: BsMonth): boolean {
  return bsMonthOrdinal(target) < bsMonthOrdinal(reference);
}

/** Browsing is limited to the current BS year and the previous one. */
export function earliestNavigableBsMonth(today: BsMonth | null | undefined): BsMonth {
  const referenceYear = today?.year ?? BS_LAST_PUBLISHED_MONTH.year;
  return { year: referenceYear - 1, month: 1 };
}

/** The converter supports more dates than the calendar can display. */
export function isNavigableBsMonth(target: BsMonth, today: BsMonth | null): boolean {
  return isSupportedBsMonth(target) &&
    !isBeforeBsMonth(target, earliestNavigableBsMonth(today)) &&
    !isAfterBsMonth(target, latestNavigableBsMonth(today));
}

export interface BsMonth {
  year: number;
  month: number; // 1-12
}

export interface CalendarDate {
  bs: string;
  ad: string;
}

export interface NepaliToday extends CalendarDate {
  bsDate: { year: number; month: number; day: number; monthEn: string; monthNe: string };
  weekday: number; // 0 = Sunday
  weekdayEn: string;
  weekdayNe: string;
  formattedEn: string;
  formattedNe: string;
  isSaturday: boolean;
  isProvisional: boolean;
  npDateTime: string | null;
  timezone: string;
}

export interface NepaliCalendarCell extends CalendarDate {
  day: number;
  isSaturday: boolean;
  holidays?: string[];
}

export interface NepaliMonthCalendar {
  bsYear: number;
  bsMonth: number;
  monthEn: string;
  monthNe: string;
  daysInMonth: number;
  weekStart: number;
  startsAd: string;
  endsAd: string;
  isProvisional: boolean;
  weeks: Array<Array<NepaliCalendarCell | null>>;
}

export function shiftBsMonth(current: BsMonth, delta: number): BsMonth {
  const total = current.year * 12 + (current.month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export function isSupportedBsMonth(target: BsMonth): boolean {
  if (!Number.isInteger(target.year) || !Number.isInteger(target.month)) return false;
  if (target.month < 1 || target.month > 12) return false;
  const value = target.year * 12 + target.month;
  return (
    value >= BS_MIN_MONTH.year * 12 + BS_MIN_MONTH.month &&
    value <= BS_MAX_MONTH.year * 12 + BS_MAX_MONTH.month
  );
}

const AD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Strict YYYY-MM-DD validation, including a UTC round-trip so overflow
 * dates like 2026-02-31 are rejected instead of rolling over. */
export function isValidAdDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = AD_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** BS date strings must NOT use the Gregorian round-trip above: BS months
 * run to 31/32 days, so e.g. "2083-06-31" (Ashwin 31) is valid BS but
 * rolls over when read as a Gregorian date. Validate shape + ranges. */
export function isValidBsDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = AD_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return (
    year >= BS_MIN_MONTH.year &&
    year <= BS_MAX_MONTH.year &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= 32
  );
}

/** Offset from the end of the previous month for a backward keyboard
 * crossing: virtual index -1 (one before day 1) is the previous month's
 * last day (offset 0), -4 is four days before that, and so on. */
export function backwardCrossingOffset(targetIndex: number): number {
  return -targetIndex - 1;
}

export function bsMonthKey(target: BsMonth): string {
  return `${target.year}-${String(target.month).padStart(2, '0')}`;
}

export function toNepaliDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (digit) => '०१२३४५६७८९'[Number(digit)]!);
}

// AD dates from the API are bare YYYY-MM-DD calendar dates; anchor them at
// UTC noon and format in UTC so the weekday/day never shifts with the
// reader's own timezone. Formatters are cached per options shape: the
// calendar formats up to 42 cells per render, and constructing an
// Intl.DateTimeFormat per cell measured ~40x slower than reusing one
// (see PERF.md).
const adFormatterCache = new Map<string, Intl.DateTimeFormat>();

function adFormatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(options, Object.keys(options).sort());
  let formatter = adFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en', options);
    adFormatterCache.set(key, formatter);
  }
  return formatter;
}

export function formatAdDate(
  ad: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  // Defensive: never throw during render on a malformed date.
  if (!isValidAdDateString(ad)) return ad;
  return adFormatter({ ...options, timeZone: 'UTC' }).format(new Date(`${ad}T12:00:00Z`));
}

export function formatAdMonthRange(startAd?: string, endAd?: string): string {
  if (!isValidAdDateString(startAd) || !isValidAdDateString(endAd)) return '';
  const start = formatAdDate(startAd, { month: 'short' });
  const end = formatAdDate(endAd, { month: 'short' });
  return start === end ? start : `${start}/${end}`;
}

/** Relative label vs today ("Today", "Tomorrow", "in 3 days", "2 days ago").
 * Returns '' for malformed dates instead of a wrong offset. */
export function describeDayOffset(selectedAd: string, todayAd: string): string {
  if (!isValidAdDateString(selectedAd) || !isValidAdDateString(todayAd)) return '';
  const parse = (ad: string) => {
    const [year, month, day] = ad.split('-').map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };
  const days = Math.round((parse(selectedAd) - parse(todayAd)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export interface SelectedDayDescription {
  main: string;
  dayType: string;
  relative: string | null;
}

export function describeSelectedDayParts(
  cell: Pick<NepaliCalendarCell, 'bs' | 'ad' | 'holidays' | 'isSaturday'>,
  todayAd?: string,
): SelectedDayDescription {
  const [year, month, day] = cell.bs.split('-').map(Number);
  const bsText = `${day} ${BS_MONTHS_EN[(month ?? 1) - 1]} ${year}`;
  const adText = formatAdDate(cell.ad, {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return {
    main: `${bsText} · ${adText}`,
    dayType: dayTypeLabel(cell),
    relative: todayAd ? describeDayOffset(cell.ad, todayAd) || null : null,
  };
}

export function describeSelectedDay(
  cell: Pick<NepaliCalendarCell, 'bs' | 'ad' | 'holidays' | 'isSaturday'>,
  todayAd?: string,
): string {
  const parts = describeSelectedDayParts(cell, todayAd);
  const relativeText = parts.relative ? ` | ${parts.relative}` : '';
  return `${parts.main} · ${parts.dayType}${relativeText}`;
}

export function holidayNames(
  cell: Pick<NepaliCalendarCell, 'holidays'>,
): string[] {
  return cell.holidays ?? [];
}

/** Google search URL explaining a holiday ("what is <holiday>"). */
export function googleSearchForHoliday(name: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`what is ${name}`)}`;
}

/** Always state the kind of day: a named holiday when the API lists one,
 * otherwise Saturday (Nepal's weekly holiday) or a plain working day. */
export function dayTypeLabel(
  cell: Pick<NepaliCalendarCell, 'holidays' | 'isSaturday'>,
): string {
  if (cell.holidays?.length) return `Holiday: ${cell.holidays.join(', ')}`;
  return cell.isSaturday ? 'Saturday holiday' : 'Working day';
}

export async function fetchCalendarJson<T>(path: string, isValid: (data: unknown) => boolean): Promise<T> {
  return withFeedRequestTimeout(async (signal) => {
    const response = await fetch(`${NEPALI_CALENDAR_API_BASE}${path}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 400) throw new RangeError('This date does not exist in the selected calendar.');
    if (!response.ok) {
      throw new Error(`Nepali calendar API responded ${response.status} for ${path}`);
    }
    const data: unknown = await response.json();
    if (!isValid(data)) {
      throw new Error(`Unexpected Nepali calendar API response for ${path}`);
    }
    return data as T;
  }, NEPALI_CALENDAR_TIMEOUT_MS);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCalendarCell(value: unknown, year: number, month: number): boolean {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  const bsDay = typeof value.bs === 'string' ? Number(value.bs.split('-')[2]) : Number.NaN;
  return (
    Number.isInteger(value.day) &&
    (value.day as number) >= 1 &&
    (value.day as number) <= 32 &&
    isValidBsDateString(value.bs) &&
    (value.bs as string).startsWith(`${year}-${String(month).padStart(2, '0')}-`) &&
    bsDay === value.day &&
    isValidAdDateString(value.ad) &&
    typeof value.isSaturday === 'boolean' &&
    (value.holidays === undefined ||
      (Array.isArray(value.holidays) &&
        value.holidays.every((holiday) => typeof holiday === 'string')))
  );
}

export function fetchNepaliToday(): Promise<NepaliToday> {
  return fetchCalendarJson<NepaliToday>('/v1/today', (data) => {
    if (!isRecord(data)) return false;
    const candidate = data as Partial<NepaliToday>;
    const bsDate = candidate.bsDate;
    return (
      isValidBsDateString(candidate.bs) &&
      candidate.bs ===
        `${bsDate?.year}-${String(bsDate?.month).padStart(2, '0')}-${String(bsDate?.day).padStart(2, '0')}` &&
      isValidAdDateString(candidate.ad) &&
      typeof candidate.weekdayEn === 'string' &&
      typeof candidate.weekdayNe === 'string' &&
      typeof candidate.formattedEn === 'string' &&
      typeof candidate.formattedNe === 'string' &&
      typeof candidate.isSaturday === 'boolean' &&
      isRecord(bsDate) &&
      Number.isInteger(bsDate.year) &&
      Number.isInteger(bsDate.month) &&
      (bsDate.month as number) >= 1 &&
      (bsDate.month as number) <= 12 &&
      Number.isInteger(bsDate.day) &&
      (bsDate.day as number) >= 1 &&
      (bsDate.day as number) <= 32 &&
      typeof bsDate.monthEn === 'string' &&
      typeof bsDate.monthNe === 'string'
    );
  });
}

export function fetchNepaliMonth(year: number, month: number): Promise<NepaliMonthCalendar> {
  return fetchCalendarJson<NepaliMonthCalendar>(`/v1/calendars/${year}/${month}`, (data) => {
    if (!isRecord(data)) return false;
    const candidate = data as Partial<NepaliMonthCalendar>;
    return (
      candidate.bsYear === year &&
      candidate.bsMonth === month &&
      typeof candidate.monthEn === 'string' &&
      typeof candidate.monthNe === 'string' &&
      typeof candidate.isProvisional === 'boolean' &&
      Array.isArray(candidate.weeks) &&
      candidate.weeks.length > 0 &&
      candidate.weeks.every(
        (week) =>
          Array.isArray(week) &&
          week.length === 7 &&
          week.every((cell) => isValidCalendarCell(cell, year, month)),
      )
    );
  });
}
