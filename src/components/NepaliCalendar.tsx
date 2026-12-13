import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays,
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
  describeSelectedDay,
  describeSelectedDayParts,
  fetchNepaliMonth,
  fetchNepaliToday,
  googleSearchForHoliday,
  holidayNames,
  earliestNavigableBsMonth,
  formatAdDate,
  isAfterBsMonth,
  isBeforeBsMonth,
  isSupportedBsMonth,
  latestNavigableBsMonth,
  shiftBsMonth,
  toNepaliDigits,
  type BsMonth,
  type NepaliCalendarCell,
  type NepaliMonthCalendar,
  type NepaliToday,
} from '../nepali-calendar';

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
 * "Today in Nepal" bar above the search row, expanding into the BS month
 * calendar (src/nepali-calendar.ts, backed by the owner's Nepali Calendar
 * API). Collapsed it answers "what day is it in Nepal today" at a glance —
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

export function NepaliCalendar() {
  return (
    <NepaliCalendarBoundary>
      <NepaliCalendarInner />
    </NepaliCalendarBoundary>
  );
}

/** A widget failure must never white-screen the feed. */
export class NepaliCalendarBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // Intentionally silent: the calendar is decorative to the feed; hiding
    // the widget is the correct degradation.
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function NepaliCalendarInner() {
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState<NepaliToday | null>(null);
  const [todayState, setTodayState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [view, setView] = useState<BsMonth | null>(null);
  const [months, setMonths] = useState<Readonly<Record<string, NepaliMonthCalendar>>>({});
  // Status is keyed per month so a slow/failed fetch for one month can
  // never mark another (cached) month as loading or errored.
  const [monthStatus, setMonthStatus] = useState<
    Readonly<Record<string, 'loading' | 'error'>>
  >({});
  const [selectedBs, setSelectedBs] = useState<string | null>(null);
  const [monthDirection, setMonthDirection] = useState(0);
  const [displayCalendar, setDisplayCalendar] = useState<NepaliMonthCalendar | undefined>(
    undefined,
  );
  const monthsRef = useRef<Readonly<Record<string, NepaliMonthCalendar>>>({});
  const inFlightMonthsRef = useRef<Set<string>>(new Set());
  const todayRef = useRef<NepaliToday | null>(null);
  const barRef = useRef<HTMLButtonElement>(null);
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

  const loadToday = useCallback(async (background = false) => {
    if (!background || !todayRef.current) setTodayState('loading');
    try {
      const result = await fetchNepaliToday();
      // Seed the selection only on the first successful load: a background
      // refresh must not resurrect a selection the user has moved away from.
      const isFirstLoad = todayRef.current === null;
      todayRef.current = result;
      setToday(result);
      setTodayState('ready');
      setView((current) => current ?? { year: result.bsDate.year, month: result.bsDate.month });
      if (isFirstLoad) setSelectedBs(result.bs);
    } catch {
      // A failed background refresh keeps the last known Nepal date.
      if (!todayRef.current) setTodayState('error');
    }
  }, []);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  // A tab left open across midnight Nepal time should not keep yesterday's
  // "today" (offsets and the highlight depend on it).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadToday(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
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
      setSelectedBs(target.bs);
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

  // Navigation stops at the last published BS month (or at today's month
  // if today is already provisional) — unreleased months are not browsable.
  // Backwards browsing is limited to the previous BS year and this one.
  const latestNavigableMonth = latestNavigableBsMonth(currentBsMonth);
  const earliestNavigableMonth = earliestNavigableBsMonth(currentBsMonth);

  const shiftView = (delta: number) => {
    if (!view) return;
    // Ignore month switches while another switch is still loading, so the
    // requested month and the displayed grid cannot drift apart.
    if (
      displayCalendar &&
      bsMonthKey({ year: displayCalendar.bsYear, month: displayCalendar.bsMonth }) !==
        bsMonthKey(view)
    ) {
      return;
    }
    const next = shiftBsMonth(view, delta);
    const pending = pendingSelectionRef.current;
    if (pending && pending.monthKey !== bsMonthKey(next)) {
      pendingSelectionRef.current = null;
    }
    if (
      !isSupportedBsMonth(next) ||
      isAfterBsMonth(next, latestNavigableMonth) ||
      isBeforeBsMonth(next, earliestNavigableMonth)
    ) {
      return;
    }
    setMonthDirection(Math.sign(delta));
    setSelectedBs(null);
    setView(next);
  };

  const jumpToToday = () => {
    if (!currentBsMonth || !view || !today) return;
    setMonthDirection(
      Math.sign(currentBsMonth.year * 12 + currentBsMonth.month - (view.year * 12 + view.month)),
    );
    pendingSelectionRef.current = {
      monthKey: bsMonthKey(currentBsMonth),
      mode: 'bs',
      bs: today.bs,
      focus: true,
    };
    setSelectedBs(today.bs);
    setView(currentBsMonth);
  };

  const handleToggleBar = () => {
    if (!open) {
      setMonthDirection(0);
      // Refresh "today" in the background when reopening (long-lived tabs
      // must not keep yesterday's Nepal date).
      void loadToday(true);
    }
    setOpen((value) => !value);
  };

  const handlePanelKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      barRef.current?.focus();
      return;
    }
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
      setSelectedBs(cell.bs);
      dayRefs.current.get(cell.bs)?.focus();
    };
    const crossToMonth = (delta: number, pending: PendingSelection) => {
      const next = shiftBsMonth(view, delta);
      if (
        !isSupportedBsMonth(next) ||
        isAfterBsMonth(next, latestNavigableMonth) ||
        isBeforeBsMonth(next, earliestNavigableMonth)
      ) {
        return;
      }
      pendingSelectionRef.current = pending;
      shiftView(delta);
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
          crossToMonth(1, {
            monthKey: bsMonthKey(next),
            mode: 'dayOfMonth',
            day: targetIndex - cells.length + 1,
            focus: true,
          });
        } else {
          const prev = shiftBsMonth(view, -1);
          crossToMonth(-1, {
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
        crossToMonth(delta, {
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

  const barTitle =
    todayState === 'loading'
      ? 'Loading Nepal date…'
      : todayState === 'error'
        ? 'Nepali calendar unavailable'
        : `${today!.weekdayEn} · ${today!.formattedEn}`;
  const barSub = todayState === 'error' ? 'Check your connection, then retry.' : null;

  return (
    <section
      className="nepali-calendar"
      aria-label="Nepali calendar"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          setOpen(false);
          barRef.current?.focus();
        }
      }}
    >
      <div className="nepali-calendar-row">
        <button
          ref={barRef}
          type="button"
          className="nepali-calendar-bar"
          aria-expanded={open}
          aria-controls={open ? 'nepali-calendar-panel' : undefined}
          onClick={handleToggleBar}
        >
          <span className="nepali-cal-bar-icon" aria-hidden="true">
            {todayState === 'loading' ? (
              <LoaderCircle className="ui-icon spin" aria-hidden="true" />
            ) : (
              <CalendarDays className="ui-icon" aria-hidden="true" />
            )}
          </span>
          <span className="nepali-cal-bar-texts" lang="en">
            {todayState === 'ready' && today ? (
              <span className="nepali-cal-bar-title">
                {today.weekdayEn} · {today.formattedEn}
                <span className="nepali-cal-bar-sep" aria-hidden="true">
                  {' | '}
                </span>
                <span className="nepali-cal-bar-ne" lang="ne">
                  {today.weekdayNe} · {today.formattedNe} ·{' '}
                  <span lang="en">
                    {formatAdDate(today.ad)}
                    {today.isSaturday ? ' · Saturday holiday' : ''}
                  </span>
                </span>
              </span>
            ) : (
              <>
                <span className="nepali-cal-bar-title">{barTitle}</span>
                {barSub && <span className="nepali-cal-bar-sub">{barSub}</span>}
              </>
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

      {open && (
        <div
          id="nepali-calendar-panel"
          className="nepali-calendar-panel"
          aria-labelledby="nepali-calendar-title"
          aria-busy={view ? viewMonthStatus === 'loading' : todayState === 'loading'}
          onKeyDown={handlePanelKeyDown}
        >
          {view ? (
            <>
          <div className="nepali-cal-head">
            <button
              type="button"
              className="icon-circle-btn nepali-cal-nav-btn"
              aria-label="Previous month"
              disabled={
                !isSupportedBsMonth(shiftBsMonth(view, -1)) ||
                isBeforeBsMonth(shiftBsMonth(view, -1), earliestNavigableMonth)
              }
              onClick={() => shiftView(-1)}
            >
              <ChevronLeft className="ui-icon" aria-hidden="true" />
            </button>
            <h2 id="nepali-calendar-title" className="nepali-cal-title">
              <span lang="en">
                {BS_MONTHS_EN[(headingMonth ?? view).month - 1]} {(headingMonth ?? view).year}
              </span>
              <span className="nepali-cal-title-ne" lang="ne">
                {BS_MONTHS_NE[(headingMonth ?? view).month - 1]}{' '}
                {toNepaliDigits((headingMonth ?? view).year)}
              </span>
            </h2>
            <button
              type="button"
              className="nepali-cal-today-btn"
              disabled={isCurrentMonth}
              onClick={jumpToToday}
            >
              Today
            </button>
            <button
              type="button"
              className="icon-circle-btn nepali-cal-nav-btn"
              aria-label="Next month"
              disabled={
                !isSupportedBsMonth(shiftBsMonth(view, 1)) ||
                isAfterBsMonth(shiftBsMonth(view, 1), latestNavigableMonth)
              }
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
                  pendingSelectionRef.current = {
                    monthKey: bsMonthKey(view),
                    mode: 'first',
                    focus: true,
                  };
                  // This button unmounts while loading; park focus on the bar.
                  barRef.current?.focus();
                  void loadMonth(view);
                }}
              >
                Retry
              </button>
            </div>
          )}

          {displayCalendar && (
            <div
              key={bsMonthKey({
                year: displayCalendar.bsYear,
                month: displayCalendar.bsMonth,
              })}
              className="nepali-cal-grid"
              data-direction={monthDirection}
            >
            <table
              className="nepali-cal-table"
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
                          tabIndex={cell.bs === rovingBs ? 0 : -1}
                          buttonRef={(element) => {
                            if (element) dayRefs.current.set(cell.bs, element);
                            else dayRefs.current.delete(cell.bs);
                          }}
                          onSelect={setSelectedBs}
                        />
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}

          <p className="nepali-cal-detail" aria-live="polite" lang="en">
            {!selectedParts && 'Select a day to see its weekday and holiday.'}
            {selectedParts && (
              <>
                {selectedParts.main} ·{' '}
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
                    onClick={() => void loadToday()}
                  >
                    Retry
                  </button>
                </>
              ) : (
                <p>Loading calendar…</p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function NepaliCalendarDay({
  cell,
  todayAd,
  isToday,
  isSelected,
  tabIndex,
  buttonRef,
  onSelect,
}: {
  cell: NepaliCalendarCell;
  todayAd?: string;
  isToday: boolean;
  isSelected: boolean;
  tabIndex: number;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onSelect: (bs: string) => void;
}) {
  const ariaLabel = `${describeSelectedDay(cell, todayAd)}${isSelected ? ', selected' : ''}`;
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
        }${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
        aria-label={ariaLabel}
        aria-current={isToday ? 'date' : undefined}
        onClick={() => onSelect(cell.bs)}
      >
        <span>{cell.day}</span>
        {cell.holidays?.length ? (
          <span className="nepali-cal-day-dot" aria-hidden="true" />
        ) : cell.isSaturday ? (
          <span className="nepali-cal-day-bar" aria-hidden="true" />
        ) : null}
      </button>
    </td>
  );
}
