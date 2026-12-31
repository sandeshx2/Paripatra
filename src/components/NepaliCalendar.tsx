import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarRange, ChevronDown, RefreshCw } from 'lucide-react';
import { loadCalendarToday, type CalendarToday } from '../calendar-loader';
import { NepaliCalendarBoundary } from './NepaliCalendarBoundary';

export { NepaliCalendarBoundary };

export function NepaliCalendar({ standalone = false }: { standalone?: boolean }) {
  return (
    <NepaliCalendarBoundary fallback={standalone ? <p role="alert">Calendar unavailable.</p> : null}>
      <NepaliCalendarInner standalone={standalone} />
    </NepaliCalendarBoundary>
  );
}

function NepaliCalendarInner({ standalone }: { standalone: boolean }) {
  // Undefined until first opened. A closed panel stays mounted afterward so
  // it remembers the selected day and month without loading on first paint.
  const [expanded, setExpanded] = useState<boolean>();
  const open = standalone || expanded === true;
  // Render the prefetched module directly. A fresh lazy() boundary can keep
  // the first keyboard controls behind a fallback even after the import resolves.
  const [panel, setPanel] = useState<typeof import('./NepaliCalendarPanel') | null>();
  const [tools, setTools] = useState<typeof import('./CalendarTools') | null>();
  const Panel = panel?.default;
  const [today, setToday] = useState<CalendarToday | null>(null);
  const [todayState, setTodayState] = useState<'loading' | 'ready' | 'error'>('loading');
  const todayRef = useRef<CalendarToday | null>(null);
  const calendarRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);

  const loadPanel = useCallback(() => {
    void import('./NepaliCalendarPanel').then(setPanel, () => setPanel(null));
  }, []);

  // If Tab reaches the loading status on a slow connection, keep focus in
  // the calendar when the controls replace it. Leave other focus alone.
  const loadingRef = useCallback((node: HTMLDivElement | null) => {
    if (node) return () => {
      if (document.activeElement === node) barRef.current?.focus();
    };
  }, []);

  useEffect(() => {
    if (!standalone) return;
    loadPanel();
    void import('./CalendarTools').then(setTools, () => setTools(null));
  }, [standalone, loadPanel]);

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

  const loadToday = useCallback(async (background = false) => {
    if (!background || !todayRef.current) setTodayState('loading');
    try {
      const result = await loadCalendarToday();
      todayRef.current = result;
      setToday(result);
      setTodayState('ready');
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
    const onOnline = () => void loadToday(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [loadToday]);

  const retryToday = useCallback(() => {
    barRef.current?.focus();
    void loadToday();
  }, [loadToday]);

  const handleToggleBar = () => {
    if (!open) {
      if (!panel) loadPanel();
      void loadToday(true);
    }
    setExpanded((value) => !value);
  };

  const waitingForDate = todayState === 'loading' && !today;
  const panelError = open && (
    <div id="nepali-calendar-panel" className="nepali-calendar-panel" role="alert">
      Calendar couldn’t load. <a href="/calander">Reload calendar</a>
    </div>
  );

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
            onPointerEnter={panel ? undefined : loadPanel}
            onFocus={panel ? undefined : loadPanel}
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
                  <span>{today.weekdayEn.slice(0, 3)} · </span>{today.bsDate.day} {today.bsDate.monthEn}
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
              onClick={retryToday}
            >
              <RefreshCw className="ui-icon" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {Panel && (open || expanded !== undefined) ? (
        <NepaliCalendarBoundary fallback={panelError}>
          <Panel
            open={open}
            standalone={standalone}
            tools={tools}
            today={today}
            todayState={todayState}
            onRetryToday={loadToday}
            barRef={barRef}
          />
        </NepaliCalendarBoundary>
      ) : panel === null ? panelError : open && (
        <div
          id="nepali-calendar-panel"
          className="nepali-calendar-panel"
          role="status"
          aria-busy="true"
          tabIndex={standalone ? undefined : 0}
          ref={loadingRef}
        >
          Loading calendar…
        </div>
      )}
    </section>
  );
}
