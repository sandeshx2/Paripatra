import type { NepaliToday } from './nepali-calendar';

// Adapter over the local nepali-calendar-api package (v1.0.0):
// BS <-> AD conversion, BS month calendars with holidays, and today in
// Asia/Kathmandu. Loaded dynamically so the main bundle stays within its
// gzip budget; Vite emits a content-hashed chunk precached by the service
// worker for instant offline calendar lookups with no external API calls.
type NepaliCalendarPackage = typeof import('./calendar-api.ts');

let calendarPackagePromise: Promise<NepaliCalendarPackage> | null = null;

export function loadCalendarPackage(): Promise<NepaliCalendarPackage> {
  if (!calendarPackagePromise) {
    calendarPackagePromise = import('./calendar-api.ts').catch((error) => {
      calendarPackagePromise = null;
      throw error;
    });
  }
  return calendarPackagePromise;
}

export type CalendarToday = Pick<NepaliToday, 'ad' | 'bs' | 'bsDate' | 'weekdayEn'>;

export async function fetchNepaliToday(): Promise<NepaliToday> {
  const { todayInNepal } = await loadCalendarPackage();
  return todayInNepal();
}

export function loadCalendarToday(): Promise<CalendarToday> {
  return fetchNepaliToday();
}
