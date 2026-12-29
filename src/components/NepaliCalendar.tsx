import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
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
  loadCalendarToday,
  shiftBsMonth,
  toNepaliDigits,
  type BsMonth,
  type CalendarDate,
  type NepaliCalendarCell,
  type NepaliMonthCalendar,
  type CalendarToday,
} from '../nepali-calendar';

const CalendarTools = lazy(() => import('./CalendarTools'));

const WEEKDAY_HEADERS = [
  { short: 'Su', long: 'Sunday' },
  { short: 'Mo', long: 'Monday' },
  { short: 'Tu', long: 'Tuesday' },
  { short: 'We', long: 'Wednesday' },
  { short: 'Th', long: 'Thursday' },
  { short: 'Fr', long: 'Friday' },
  { short: 'Sa', long: 'Saturday' },
] as const;

/**
 * "Today in Nepal" bar in the top bar, expanding into the BS month
 * calendar (src/nepali-calendar.ts, backed by the nepali-calendar-api
 * package). Collapsed it answers "what day is it in Nepal today" at a glance —
 * weekday + BS date, Nepali date, and the AD equivalent — without opening
 * anything; expanded it shows the month grid with Saturdays and holidays
 * marked and a detail line for the selected day. All fetching is
 * best-effort: failures surface as a retryable notice, never a broken feed.
 */
type PendingSelection =
  | { monthKey: string; mode: 'bs'; bs: string; focus: boolean }
  | { monthKey: string; mode: 'dayOfMonth'; day: number; focus: boolean }
  | { monthKey: string; mode: 'fromEnd'; offset: number; focus: boolean }
  | { monthKey: string; mode: 'first'; focus: boolean };

export function NepaliCalendar({ standalone = false }: { standalone?: boolean }) {
  return (
    <NepaliCalendarBoundary fallback={standalone ? <p role="alert">Calendar unavailable.</p> : null}>
      <NepaliCalendarInner standalone={standalone} />
    </NepaliCalendarBoundary>
  );
}

/** A widget failure must never white-screen the feed. */
export class NepaliCalendarBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}

function NepaliCalendarInner({ standalone }: { standalone: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const open = standalone || expanded;
  const MonthHeading = standalone ? 'h1' : 'h2';
  const [today, setToday] = useState<CalendarToday | null>(null);
  const [todayState, setTodayState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [view, setView] = useState<BsMonth | null>(null);
  const [months, setMonths] = useState<Readonly<Record<string, NepaliMonthCalendar>>>({});
  // Status is keyed per month so a slow/failed fetch for one month can
  // never mark another (cached) month as loading or errored.
  const [monthStatus, setMonthStatus] = useState<
    Readonly<Record<string, 'loading' | 'error'>>
  >({});
  const [selectedDate, setSelectedDate] = useState<CalendarDate | null>(null);
  const selectedBs = selectedDate?.bs;
  const [monthDirection, setMonthDirection] = useState(0);
  const [displayCalendar, setDisplayCalendar] = useState<NepaliMonthCalendar | undefined>(
    undefined,
  );
  const monthsRef = useRef<Readonly<Record<string, NepaliMonthCalendar>>>({});
  const inFlightMonthsRef = useRef<Set<string>>(new Set());
  const todayRef = useRef<CalendarToday | null>(null);
  const calendarRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingSelectionRef = useRef<PendingSelection | null>(null);

  useEffect(() => {
    if (!expanded) return;
    const dismissOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !calendarRef.current?.contains(event.target)) {
        setExpanded(false);
      }
    };
    document.addEventListener('click', dismissOutside, true);
    return () => document.removeEventListener('click', dismissOutside, true);
  }, [expanded]);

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

  const loadToday = useCallback(async (background = false) => {
    if (!background || !todayRef.current) setTodayState('loading');
    try {
      const result = await loadCalendarToday();
      // Seed the selection only on the first successful load: a background
      // refresh must not resurrect a selection the user has moved away from.
      const previous = todayRef.current;
      todayRef.current = result;
      setToday(result);
      setTodayState('ready');
      if (standalone) void loadMonth(result.bsDate);
      setView((current) => current ?? { year: result.bsDate.year, month: result.bsDate.month });
      if (!previous) setSelectedDate((current) => current ?? result);
    } catch {
      // A failed background refresh keeps the last known Nepal date.
      if (!todayRef.current) setTodayState('error');
    }
  }, [loadMonth, standalone]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  // A tab left open across midnight Nepal time should not keep yesterday's
  // "today" (offsets and the highlight depend on it).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadToday(true);
    };
    const onOnline = () => void loadToday(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [loadToday]);

  useEffect(() => {
    if (open && view) void loadMonth(view);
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

  const handleToggleBar = () => {
    if (!open) {
      setMonthDirection(0);
      // Refresh "today" in the background when reopening (long-lived tabs
      // must not keep yesterday's Nepal date).
      void loadToday(true);
    }
    setExpanded((value) => !value);
  };

  const handlePanelKeyDown = (event: React.KeyboardEvent) => {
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

  const waitingForDate = todayState === 'loading' && !today;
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
    <section
      ref={calendarRef}
      className="nepali-calendar"
      aria-label="Nepali calendar"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          setExpanded(false);
          barRef.current?.focus();
        }
      }}
    >
      {!standalone && (
        <div className="nepali-calendar-row">
          <button
            ref={barRef}
            type="button"
            className="nepali-calendar-bar"
            aria-label={waitingForDate ? 'Loading Nepal date…' : undefined}
            aria-expanded={open}
            aria-controls={open ? 'nepali-calendar-panel' : undefined}
            onPointerEnter={() => { if (today) void loadMonth(today.bsDate); }}
            onFocus={() => { if (today) void loadMonth(today.bsDate); }}
            onClick={handleToggleBar}
          >
            <span className="nepali-cal-bar-icon" aria-hidden="true">
              <CalendarRange className="ui-icon" />
            </span>
            <span className="nepali-cal-bar-texts" lang="en">
              {waitingForDate ? (
                <span
                  aria-hidden="true"
                  className="skeleton-line"
                  style={{ width: '7.5em', maxWidth: '100%', animation: 'fadeIn 200ms ease-out 250ms backwards' }}
                />
              ) : todayState === 'error' ? (
                <>
                  <span className="nepali-cal-bar-title">Nepali calendar unavailable</span>
                  <span className="nepali-cal-bar-sub">Check your connection, then retry.</span>
                </>
              ) : today && (
                <span className="nepali-cal-bar-title">
                  {today.weekdayEn} · {today.bsDate.day} {today.bsDate.monthEn}
                </span>
              )}
            </span>
            <ChevronDown className="ui-icon nepali-cal-bar-chevron" aria-hidden="true" />
          </button>
          {todayState === 'error' && (
            <button
              type="button"
              className="icon-circle-btn nepali-cal-retry-btn"
              aria-label="Retry loading the Nepali calendar date"
              title="Retry"
              onClick={() => {
                // This button unmounts while loading; park focus on the bar.
                barRef.current?.focus();
                void loadToday();
              }}
            >
              <RefreshCw className="ui-icon" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {open && (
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
              <ChevronRight className="ui-icon" aria-hidden="true" />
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
                      void loadToday();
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
      )}
      {standalone && (
        <NepaliCalendarBoundary fallback={<p role="alert">Calendar tools unavailable. Reload to retry.</p>}>
          <Suspense fallback={<p role="status">Loading calendar tools…</p>}>
            <CalendarTools
              date={selectedDate}
              today={currentBsMonth}
              month={displayCalendar}
              monthLoading={isSwitchingMonth}
              onSelect={jumpToDate}
            />
          </Suspense>
        </NepaliCalendarBoundary>
      )}
    </section>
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
