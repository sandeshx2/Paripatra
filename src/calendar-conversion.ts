import {
  BS_MAX_MONTH,
  BS_MIN_MONTH,
  isValidAdDateString,
  isValidBsDateString,
  loadCalendarPackage,
  type CalendarDate,
  type NepaliMonthCalendar,
} from './nepali-calendar';

export type CalendarSystem = 'bs' | 'ad';

export function dateFromFields(year: string, month: string, day: string): string {
  const digits = (value: string) =>
    value.trim().replace(/[०-९]/g, (digit) => String('०१२३४५६७८९'.indexOf(digit)));
  return [digits(year), digits(month).padStart(2, '0'), digits(day).padStart(2, '0')].join('-');
}

export async function convertCalendarDate(
  source: CalendarSystem,
  date: string,
  month?: NepaliMonthCalendar,
): Promise<CalendarDate> {
  const known = month?.weeks.flat().find((cell) => cell?.[source] === date);
  if (known) return known;

  if (source === 'bs') {
    if (!isValidBsDateString(date)) {
      throw new RangeError(`Enter a valid BS date from ${BS_MIN_MONTH.year} to ${BS_MAX_MONTH.year}.`);
    }
    const [year, monthNumber, day] = date.split('-').map(Number);
    if (month && month.bsYear === year && month.bsMonth === monthNumber && day > month.daysInMonth) {
      throw new RangeError(`${month.monthEn} ${year} has ${month.daysInMonth} days.`);
    }
  } else {
    if (!isValidAdDateString(date)) throw new RangeError('Enter a valid Gregorian date.');
    if (date < '1913-04-13' || date > '2034-04-13') {
      throw new RangeError('Choose a date from April 13, 1913 to April 13, 2034.');
    }
  }

  const { ApiError, convertAd, convertBs } = await loadCalendarPackage();
  const [year, monthNumber, day] = date.split('-').map(Number);
  try {
    return source === 'bs'
      ? convertBs(year!, monthNumber!, day!)
      : convertAd(year!, monthNumber!, day!);
  } catch (cause) {
    if (cause instanceof ApiError) {
      throw new RangeError(cause.message);
    }
    throw cause;
  }
}
