import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { ChevronLeft, LoaderCircle } from 'lucide-react';
import {
  BS_MONTHS_EN,
  BS_MONTHS_NE,
  backwardCrossingOffset,
  bsMonthKey,
  bsMonthOrdinal,
  describeSelectedDay,
  describeSelectedDayParts,
  fetchNepaliMonth,
  formatAdDate,
  formatAdMonthRange,
  formatTithi,
  formatTithiNe,
  googleSearchForHoliday,
  holidayNames,
  isNavigableBsMonth,
  shiftBsMonth,
  toNepaliDigits,
  type BsMonth,
  type CalendarDate,
  type CalendarToday,
  type NepaliCalendarCell,
  type NepaliMonthCalendar,
} from '../nepali-calendar';
import { NepaliCalendarBoundary } from './NepaliCalendarBoundary';

const toolsError = <p role="alert">Calendar tools unavailable. Reload to retry.</p>;

const WEEKDAY_HEADERS = [
  { short: 'Su', long: 'Sunday' },
  { short: 'Mo', long: 'Monday' },
  { short: 'Tu', long: 'Tuesday' },
  { short: 'We', long: 'Wednesday' },
  { short: 'Th', long: 'Thursday' },
  { short: 'Fr', long: 'Friday' },
  { short: 'Sa', long: 'Saturday' },
] as const;

type PendingSelection =
  | { monthKey: string; mode: 'bs'; bs: string; focus: boolean }
  | { monthKey: string; mode: 'dayOfMonth'; day: number; focus: boolean }
  | { monthKey: string; mode: 'fromEnd'; offset: number; focus: boolean }
  | { monthKey: string; mode: 'first'; focus: boolean };

export default function NepaliCalendarPanel({
  open,
  standalone,
  tools,
  today,
  todayState,
  onRetryToday,
  barRef,
}: {
  open: boolean;
  standalone: boolean;
  tools: typeof import('./CalendarTools') | null | undefined;
  today: CalendarToday | null;
  todayState: 'loading' | 'ready' | 'error';
  onRetryToday: () => void;
  barRef: RefObject<HTMLButtonElement | null>;
}) {
  const MonthHeading = standalone ? 'h1' : 'h2';
  const CalendarTools = tools?.default;
  const [view, setView] = useState<BsMonth | null>(today?.bsDate ?? null);
  const [months, setMonths] = useState<Readonly<Record<string, NepaliMonthCalendar>>>({});
  // Status is keyed per month so a slow/failed fetch for one month can
  // never mark another (cached) month as loading or errored.
  const [monthStatus, setMonthStatus] = useState<
    Readonly<Record<string, 'loading' | 'error'>>
  >({});
  const [selectedDate, setSelectedDate] = useState<CalendarDate | null>(today);
  const selectedBs = selectedDate?.bs;
  const [monthDirection, setMonthDirection] = useState(0);
  const [displayCalendar, setDisplayCalendar] = useState<NepaliMonthCalendar | undefined>(
    undefined,
  );
  const monthsRef = useRef<Readonly<Record<string, NepaliMonthCalendar>>>({});
  const inFlightMonthsRef = useRef<Set<string>>(new Set());
  const panelRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingSelectionRef = useRef<PendingSelection | null>(null);

  const loadMonth = useCallback(async (target: BsMonth) => {
    const key = bsMonthKey(target);
    if (monthsRef.current[key] || inFlightMonthsRef.current.has(key)) return;
    inFlightMonthsRef.current.add(key);
    setMonthStatus((current) => ({ ...current, [key]: 'loading' }));
    try {
      const calendar = await fetchNepaliMonth(target.year, target.month);
      monthsRef.current = { ...monthsRef.current, [key]: calendar };
      setMonths(monthsRef.current);
      setMonthStatus((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    } catch {
      setMonthStatus((current) => ({ ...current, [key]: 'error' }));
    } finally {
      inFlightMonthsRef.current.delete(key);
    }
  }, []);

  useEffect(() => {
    if (!today) return;
    setView((current) => current ?? today.bsDate);
    setSelectedDate((current) => current ?? today);
  }, [today]);

  useEffect(() => {
    if (open && view) void loadMonth(view);
    if (!open) setMonthDirection(0);
  }, [open, view, loadMonth]);

  const currentBsMonth = today ? { year: today.bsDate.year, month: today.bsDate.month } : null;
  const isCurrentMonth =
    view !== null &&
    currentBsMonth !== null &&
    view.year === currentBsMonth.year &&
    view.month === currentBsMonth.month;
  const visibleMonth = view ? months[bsMonthKey(view)] : undefined;

  // Keep the previous month on screen while the next one loads, so month
  // switches crossfade/slide instead of flashing a loader.
  useEffect(() => {
    if (visibleMonth) setDisplayCalendar(visibleMonth);
  }, [visibleMonth]);

  const viewKey = view ? bsMonthKey(view) : null;
  const viewMonthStatus = visibleMonth
    ? 'ready'
    : viewKey
      ? (monthStatus[viewKey] ?? 'loading')
      : 'idle';
  // The heading follows the grid actually on screen, not the requested
  // month, so the two never disagree while a switch is in flight.
  const headingMonth = displayCalendar
    ? { year: displayCalendar.bsYear, month: displayCalendar.bsMonth }
    : view;
  const displayedCells = displayCalendar
    ? displayCalendar.weeks.flat().filter((cell): cell is NepaliCalendarCell => cell !== null)
    : [];
  // Selection is scoped to the displayed month: a day picked in another
  // month is not described under this grid.
  const selectedCell = displayedCells.find((cell) => cell.bs === selectedBs);
  const rovingBs =
    selectedCell?.bs ??
    (today && displayedCells.some((cell) => cell.bs === today.bs) ? today.bs : displayedCells[0]?.bs);

  // Resolve pending focus/selection (Today jump, arrow-key month
  // crossings, retry) once the target month is the one on screen.
  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending || !displayCalendar || !view) return;
    if (bsMonthKey({ year: displayCalendar.bsYear, month: displayCalendar.bsMonth }) !== pending.monthKey) {
      return;
    }
    if (bsMonthKey(view) !== pending.monthKey) return;
    const cells = displayCalendar.weeks
      .flat()
      .filter((cell): cell is NepaliCalendarCell => cell !== null);
    let target: NepaliCalendarCell | undefined;
    switch (pending.mode) {
      case 'bs':
        target = cells.find((cell) => cell.bs === pending.bs);
        break;
      case 'dayOfMonth':
        target = cells.find((cell) => cell.day === Math.min(pending.day, cells[cells.length - 1]?.day ?? pending.day));
        break;
      case 'fromEnd':
        target = cells[cells.length - 1 - pending.offset];
        break;
      case 'first':
        target = cells[0];
        break;
    }
    pendingSelectionRef.current = null;
    if (target) {
      // An explicit date is already selected before its month loads.
      if (pending.mode !== 'bs') setSelectedDate(target);
      if (pending.focus) dayRefs.current.get(target.bs)?.focus();
    } else if (pending.focus && cells[0]) {
      // Never drop focus to <body> on an unresolved target.
      dayRefs.current.get(cells[0].bs)?.focus();
    }
  }, [displayCalendar, view, viewMonthStatus]);

  if (!open) return null;

  const selectedParts = selectedCell
    ? describeSelectedDayParts(selectedCell, today?.ad)
    : null;
  const selectedHolidayNames = selectedCell ? holidayNames(selectedCell) : [];

  const shiftView = (delta: number, pending?: PendingSelection) => {
    if (!view) return;
    // Ignore month switches while another switch is still loading, so the
    // requested month and the displayed grid cannot drift apart.
    if (
      viewMonthStatus !== 'error' &&
      displayCalendar &&
      bsMonthKey({ year: displayCalendar.bsYear, month: displayCalendar.bsMonth }) !==
        bsMonthKey(view)
    ) {
      return;
    }
    const next = shiftBsMonth(view, delta);
    if (!isNavigableBsMonth(next, currentBsMonth)) return;
    setMonthDirection(Math.sign(delta));
    pendingSelectionRef.current = pending ??
      (standalone ? { monthKey: bsMonthKey(next), mode: 'first', focus: false } : null);
    setView(next);
  };

  const jumpToDate = (date: CalendarDate) => {
    const [year, month] = date.bs.split('-').map(Number);
    const next = { year, month };
    if (!isNavigableBsMonth(next, currentBsMonth)) return;
    setMonthDirection(view ? Math.sign(bsMonthOrdinal(next) - bsMonthOrdinal(view)) : 0);
    pendingSelectionRef.current = {
      monthKey: bsMonthKey(next),
      mode: 'bs',
      bs: date.bs,
      focus: true,
    };
    setSelectedDate({ bs: date.bs, ad: date.ad });
    setView(next);
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent) => {
    if (!displayCalendar || !view) return;
    // While a switch is in flight the grid shows the old month but `view`
    // is already the next one — keyboard nav must not mix the two.
    if (
      bsMonthKey({ year: displayCalendar.bsYear, month: displayCalendar.bsMonth }) !==
      bsMonthKey(view)
    ) {
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-bs]');
    if (!button) return;
    const cells = displayedCells;
    const index = cells.findIndex((cell) => cell.bs === button.dataset.bs);
    if (index < 0) return;
    const current = cells[index]!;

    const selectAndFocus = (cell: NepaliCalendarCell) => {
      setSelectedDate(cell);
      dayRefs.current.get(cell.bs)?.focus();
    };

    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowLeft':
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const delta =
          event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowDown' ? 7 : -7;
        const targetIndex = index + delta;
        const target = cells[targetIndex];
        if (target) {
          selectAndFocus(target);
        } else if (delta > 0) {
          const next = shiftBsMonth(view, 1);
          shiftView(1, {
            monthKey: bsMonthKey(next),
            mode: 'dayOfMonth',
            day: targetIndex - cells.length + 1,
            focus: true,
          });
        } else {
          const prev = shiftBsMonth(view, -1);
          shiftView(-1, {
            monthKey: bsMonthKey(prev),
            mode: 'fromEnd',
            offset: backwardCrossingOffset(targetIndex),
            focus: true,
          });
        }
        return;
      }
      case 'Home':
      case 'End': {
        event.preventDefault();
        const week = displayCalendar.weeks.find((row) =>
          row.some((cell) => cell?.bs === current.bs),
        );
        const rowCells = week?.filter((cell): cell is NepaliCalendarCell => cell !== null) ?? [];
        const target = event.key === 'Home' ? rowCells[0] : rowCells[rowCells.length - 1];
        if (target) selectAndFocus(target);
        return;
      }
      case 'PageDown':
      case 'PageUp': {
        event.preventDefault();
        const delta = event.key === 'PageDown' ? 1 : -1;
        const next = shiftBsMonth(view, delta);
        shiftView(delta, {
          monthKey: bsMonthKey(next),
          mode: 'dayOfMonth',
          day: current.day,
          focus: true,
        });
        return;
      }
      default:
        return;
    }
  };

  const isSwitchingMonth = viewMonthStatus === 'loading' && Boolean(displayCalendar);
  const adStart = displayedCells[0]?.ad ?? displayCalendar?.startsAd;
  const adEnd = displayedCells[displayedCells.length - 1]?.ad ?? displayCalendar?.endsAd;
  const adMonthRange = formatAdMonthRange(adStart, adEnd);
  let adMonthTitle: string | undefined;
  if (adMonthRange) {
    const startLabel = formatAdDate(adStart!, { month: 'short', year: 'numeric' });
    const endLabel = formatAdDate(adEnd!, { month: 'short', year: 'numeric' });
    adMonthTitle = startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
  }

  return (
    <>
      <div
        ref={panelRef}
        tabIndex={-1}
        id="nepali-calendar-panel"
        className="nepali-calendar-panel"
        aria-labelledby={view ? 'nepali-calendar-title' : undefined}
        aria-busy={view ? viewMonthStatus === 'loading' : todayState === 'loading'}
        onKeyDown={handlePanelKeyDown}
      >
        {view ? (
          <>
            <div className="nepali-cal-head">
              <div className="nepali-cal-head-left">
                <button
                  type="button"
                  className="icon-circle-btn nepali-cal-nav-btn"
                  aria-label="Previous month"
                  disabled={!isNavigableBsMonth(shiftBsMonth(view, -1), currentBsMonth)}
                  onClick={() => shiftView(-1)}
                >
                  <ChevronLeft className="ui-icon" aria-hidden="true" />
                </button>
                {adMonthRange && (
                  <span className="nepali-cal-ad-months" lang="en" title={adMonthTitle}>
                    {adMonthRange}
                  </span>
                )}
              </div>
              <MonthHeading id="nepali-calendar-title" className="nepali-cal-title">
                <span lang="en">
                  {BS_MONTHS_EN[(headingMonth ?? view).month - 1]} {(headingMonth ?? view).year}
                </span>
                <span className="nepali-cal-title-ne" lang="ne">
                  {BS_MONTHS_NE[(headingMonth ?? view).month - 1]}{' '}
                  {toNepaliDigits((headingMonth ?? view).year)}
                </span>
              </MonthHeading>
              <button
                type="button"
                className="nepali-cal-today-btn"
                disabled={!today || (isCurrentMonth && (!standalone || selectedBs === today.bs))}
                onClick={() => today && jumpToDate(today)}
              >
                Today
              </button>
              <button
                type="button"
                className="icon-circle-btn nepali-cal-nav-btn"
                aria-label="Next month"
                disabled={!isNavigableBsMonth(shiftBsMonth(view, 1), currentBsMonth)}
                onClick={() => shiftView(1)}
              >
                <ChevronLeft className="ui-icon" style={{ transform: 'rotate(180deg)' }} aria-hidden="true" />
              </button>
            </div>

            {displayCalendar?.isProvisional && (
              <p className="nepali-cal-provisional" lang="en">
                Provisional dates — not yet officially published.
              </p>
            )}

            {viewMonthStatus === 'loading' && !displayCalendar && (
              <p className="nepali-cal-status" role="status" lang="en">
                <LoaderCircle className="ui-icon spin" aria-hidden="true" />
                Loading calendar…
              </p>
            )}

            {viewMonthStatus === 'error' && (
              <div className="nepali-cal-status" role="alert" lang="en">
                <p>Calendar month unavailable. Check your connection, then retry.</p>
                <button
                  type="button"
                  className="nepali-cal-today-btn"
                  onClick={() => {
                    pendingSelectionRef.current ??= {
                      monthKey: bsMonthKey(view),
                      mode: 'first',
                      focus: true,
                    };
                    // Keep focus in the calendar while the retry button unmounts.
                    (barRef.current ?? panelRef.current)?.focus();
                    void loadMonth(view);
                  }}
                >
                  Retry
                </button>
              </div>
            )}

            {displayCalendar && (
              <div className="nepali-cal-grid-wrap">
                <div
                  key={bsMonthKey({
                    year: displayCalendar.bsYear,
                    month: displayCalendar.bsMonth,
                  })}
                  className="nepali-cal-grid"
                  data-direction={monthDirection}
                  inert={isSwitchingMonth}
                >
                  <table
                    className={isSwitchingMonth ? 'nepali-cal-table is-loading' : 'nepali-cal-table'}
                    aria-label={`${displayCalendar.monthEn} ${displayCalendar.bsYear} calendar`}
                  >
                    <thead>
                      <tr>
                        {WEEKDAY_HEADERS.map((weekday, index) => (
                          <th
                            key={weekday.short}
                            scope="col"
                            className={index === 6 ? 'is-saturday' : undefined}
                          >
                            <abbr title={index === 6 ? 'Saturday (weekly holiday)' : weekday.long}>
                              {weekday.short}
                            </abbr>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {displayCalendar.weeks.map((week, weekIndex) => (
                        <tr key={weekIndex}>
                          {week.map((cell, dayIndex) =>
                            cell === null ? (
                              <td key={dayIndex} aria-hidden="true" />
                            ) : (
                              <NepaliCalendarDay
                                key={cell.bs}
                                cell={cell}
                                todayAd={today?.ad}
                                isToday={today?.bs === cell.bs}
                                isSelected={selectedBs === cell.bs}
                                showTithi={standalone}
                                tabIndex={cell.bs === rovingBs ? 0 : -1}
                                buttonRef={(element) => {
                                  if (element) dayRefs.current.set(cell.bs, element);
                                  else dayRefs.current.delete(cell.bs);
                                }}
                                onSelect={({ bs, ad }) => setSelectedDate({ bs, ad })}
                              />
                            ),
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {isSwitchingMonth && (
                  <span className="nepali-cal-loading" role="status" aria-label="Loading month">
                    <LoaderCircle className="ui-icon spin" aria-hidden="true" />
                  </span>
                )}
              </div>
            )}

            <p className="nepali-cal-detail" aria-live="polite" lang="en">
              {!selectedParts && 'Select a day to see its weekday and holiday.'}
              {selectedParts && (
                <>
                  <span className="nepali-cal-detail-line">{selectedParts.main}</span>
                  <span className="nepali-cal-detail-line">
                    {selectedHolidayNames.length ? (
                      <>
                        Holiday:{' '}
                        {selectedHolidayNames.map((name, index) => (
                          <span key={`${name}-${index}`}>
                            <a
                              className="nepali-cal-detail-holiday nepali-cal-detail-holiday-link"
                              href={googleSearchForHoliday(name)}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Search Google for what is ${name} (opens in a new tab)`}
                            >
                              {name}
                            </a>
                            {index < selectedHolidayNames.length - 1 ? ', ' : ''}
                          </span>
                        ))}
                      </>
                    ) : (
                      <span
                        className={
                          selectedParts.dayType === 'Working day'
                            ? undefined
                            : 'nepali-cal-detail-holiday'
                        }
                      >
                        {selectedParts.dayType}
                      </span>
                    )}
                    {selectedParts.relative && (
                      <>
                        <span aria-hidden="true">{' | '}</span>
                        <span className="nepali-cal-detail-relative">{selectedParts.relative}</span>
                      </>
                    )}
                  </span>
                  {selectedCell?.tithi && (
                    <span
                      className={`nepali-cal-detail-line${
                        selectedCell.tithi.nameEn === 'Ausi' ? ' nepali-cal-detail-ausi' : ''
                      }`}
                    >
                      {formatTithi(selectedCell.tithi)}
                      <span aria-hidden="true">{' · '}</span>
                      <span lang="ne">{formatTithiNe(selectedCell.tithi)}</span>
                    </span>
                  )}
                </>
              )}
            </p>
          </>
        ) : (
          <div className="nepali-cal-status" role={todayState === 'error' ? 'alert' : 'status'} lang="en">
            {todayState === 'error' ? (
              <>
                <p>Calendar unavailable. Check your connection, then retry.</p>
                <button
                  type="button"
                  className="nepali-cal-today-btn"
                  onClick={() => {
                    (barRef.current ?? panelRef.current)?.focus();
                    onRetryToday();
                  }}
                >
                  Retry
                </button>
              </>
            ) : (
              <p>Loading calendar…</p>
            )}
          </div>
        )}
        {!standalone && (
          <a className="nepali-cal-today-btn" href="/calander">
            View full calendar
          </a>
        )}
      </div>
      {standalone && (
        <NepaliCalendarBoundary fallback={toolsError}>
          {CalendarTools ? (
            <CalendarTools
              date={selectedDate}
              today={currentBsMonth}
              month={displayCalendar}
              monthLoading={isSwitchingMonth}
              onSelect={jumpToDate}
            />
          ) : tools === null ? toolsError : (
            <p role="status">Loading calendar tools…</p>
          )}
        </NepaliCalendarBoundary>
      )}
    </>
  );
}

function NepaliCalendarDay({
  cell,
  todayAd,
  isToday,
  isSelected,
  showTithi,
  tabIndex,
  buttonRef,
  onSelect,
}: {
  cell: NepaliCalendarCell;
  todayAd?: string;
  isToday: boolean;
  isSelected: boolean;
  showTithi: boolean;
  tabIndex: number;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onSelect: (cell: NepaliCalendarCell) => void;
}) {
  const ariaLabel = `${describeSelectedDay(cell, todayAd)}${isSelected ? ', selected' : ''}`;
  const adDay = Number(cell.ad.slice(8, 10));
  const isAusi = cell.tithi?.nameEn === 'Ausi';
  return (
    <td>
      <button
        ref={buttonRef}
        type="button"
        data-bs={cell.bs}
        lang="en"
        tabIndex={tabIndex}
        className={`nepali-cal-day${cell.isSaturday ? ' is-saturday' : ''}${
          cell.holidays?.length ? ' has-holiday' : ''
        }${isAusi ? ' is-ausi' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
        aria-label={ariaLabel}
        aria-current={isToday ? 'date' : undefined}
        onClick={() => onSelect(cell)}
      >
        <span>{cell.day}</span>
        {cell.holidays?.length ? (
          <span className="nepali-cal-day-dot" aria-hidden="true" />
        ) : cell.isSaturday ? (
          <span className="nepali-cal-day-bar" aria-hidden="true" />
        ) : isAusi ? (
          <span className="nepali-cal-day-dot is-ausi" aria-hidden="true" />
        ) : null}
        {showTithi && cell.tithi && (
          <span className="nepali-cal-day-tithi" lang="ne" aria-hidden="true">
            {cell.tithi.nameNe}
          </span>
        )}
        <span className="nepali-cal-day-ad" aria-hidden="true">{adDay}</span>
      </button>
    </td>
  );
}
