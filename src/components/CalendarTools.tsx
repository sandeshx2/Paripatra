import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type SubmitEvent } from 'react';
import { ArrowRight, CalendarRange, Check, Copy, Search } from 'lucide-react';
import { FeedSelect } from './FeedSelect';
import { convertCalendarDate, dateFromFields, type CalendarSystem } from '../calendar-conversion';
import {
  BS_LAST_PUBLISHED_MONTH,
  BS_MONTHS_EN,
  bsMonthKey,
  formatAdDate,
  googleSearchForHoliday,
  isNavigableBsMonth,
  type BsMonth,
  type CalendarDate,
  type NepaliMonthCalendar,
} from '../nepali-calendar';
import './CalendarTools.css';

function monthOptions(names: readonly string[]) {
  return names.map((name, index) =>
    [String(index + 1).padStart(2, '0'), `${name} (${index + 1})`] as const,
  );
}

const MONTH_OPTIONS = {
  bs: monthOptions(BS_MONTHS_EN),
  ad: monthOptions([
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]),
};

interface CalendarToolsProps {
  date: CalendarDate | null;
  today: BsMonth | null;
  month?: NepaliMonthCalendar;
  monthLoading?: boolean;
  onSelect: (date: CalendarDate) => void;
}

export async function copyDateText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand for non-HTTPS origins or restricted webviews.
    }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.opacity = '0';
  document.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

function monthLabel({ year, month }: BsMonth) {
  return `${BS_MONTHS_EN[month - 1]} ${year}`;
}

function ConversionResult({ date, target, today, onOpen }: {
  date: CalendarDate;
  target: CalendarSystem;
  today: BsMonth | null;
  onOpen?: (date: CalendarDate) => void;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [year, month, day] = date.bs.split('-').map(Number);
  const canOpen = isNavigableBsMonth({ year, month }, today);
  const label = target === 'bs'
    ? `${day} ${monthLabel({ year, month })} BS`
    : `${formatAdDate(date.ad, { month: 'long', day: 'numeric', year: 'numeric' })} AD`;
  const provisional = date.bs.slice(0, 7) > bsMonthKey(BS_LAST_PUBLISHED_MONTH);
  const copyLabel = copyState === 'copied' ? 'Copied' : `Copy ${date[target]}`;

  useEffect(() => {
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    const ok = await copyDateText(date[target]);
    if (document.activeElement !== button && button.isConnected) button.focus();
    setCopyState(ok ? 'copied' : 'failed');
  };

  return (
    <>
      <div>
        <strong>{label}</strong>
        <span>
          {formatAdDate(date.ad, { weekday: 'long' })} · {date[target]}
          {provisional && ' · Provisional'}
        </span>
        {copyState === 'failed' && <span>Copy unavailable. Select the date to copy it.</span>}
      </div>
      <div className="converter-row">
        {onOpen && canOpen && (
          <button type="button" className="icon-circle-btn" title="Open in calendar"
            aria-label="Open in calendar" aria-controls="nepali-calendar-panel" onClick={() => onOpen(date)}>
            <CalendarRange className="ui-icon" aria-hidden="true" />
          </button>
        )}
        <button type="button" className="icon-circle-btn" onClick={copy}
          aria-label={copyLabel} title={copyLabel}>
          {copyState === 'copied' ? <Check className="ui-icon" /> : <Copy className="ui-icon" />}
        </button>
      </div>
    </>
  );
}

export default function CalendarTools({ date, today, month, monthLoading, onSelect }: CalendarToolsProps) {
  const [source, setSource] = useState<CalendarSystem>('bs');
  const [converted, setConverted] = useState<CalendarDate | null>(null);
  const [draft, setDraft] = useState<{ year?: string; month?: string; day?: string }>({});
  const [status, setStatus] = useState<'ready' | 'editing' | 'loading' | 'error'>('ready');
  const [error, setError] = useState('');
  const request = useRef(0);
  const target = source === 'bs' ? 'ad' : 'bs';
  const result = converted ?? date;
  const [year = '', monthNumber = '', day = ''] = result?.[source].split('-') ?? [];
  const selectedMonth = draft.month ?? monthNumber;
  const holidays = month?.weeks.flat().filter((cell) => cell?.holidays?.length);

  // A calendar selection seeds the converter. Switching direction keeps the last result.
  useLayoutEffect(() => { setConverted(null); }, [date]);

  // A later edit, direction change or calendar selection supersedes a pending conversion.
  useLayoutEffect(() => {
    setDraft({});
    setStatus('ready');
    return () => { request.current++; };
  }, [date, source]);

  function edit(field: keyof typeof draft, value: string) {
    request.current++;
    setDraft((current) => ({ ...current, [field]: value }));
    setStatus('editing');
  }

  async function run(nextMonth: string, auto = false) {
    if (!nextMonth) {
      setError('Choose a month.');
      setStatus('error');
      return;
    }
    const y = draft.year ?? year;
    const d = draft.day ?? day;
    if (auto && (!y.trim() || !d.trim())) return;
    const value = dateFromFields(y, nextMonth, d);
    const id = ++request.current;
    setStatus('loading');
    try {
      const convertedDate = await convertCalendarDate(source, value, month);
      if (request.current !== id) return;
      setConverted(convertedDate);
      setDraft({});
      setStatus('ready');
    } catch (cause) {
      if (request.current !== id) return;
      setError(cause instanceof RangeError ? cause.message : 'Conversion unavailable. Please try again.');
      setStatus('error');
    }
  }

  function convert(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== 'loading') void run(selectedMonth);
  }

  return (
    <div className="calendar-tools">
      <form aria-label="Date converter" onSubmit={convert}>
        <div className="converter-row">
          <h2>Date converter</h2>
          <div role="group" aria-label="Conversion direction" className="converter-direction">
            <button type="button" aria-pressed={source === 'bs'} aria-label="BS to AD" onClick={() => setSource('bs')}>
              BS <ArrowRight className="ui-icon" aria-hidden="true" /> AD
            </button>
            <button type="button" aria-pressed={source === 'ad'} aria-label="AD to BS" onClick={() => setSource('ad')}>
              AD <ArrowRight className="ui-icon" aria-hidden="true" /> BS
            </button>
          </div>
        </div>
        <div className="converter-fields">
          <label>
            Year
            <input name="year" inputMode="numeric" maxLength={4} placeholder="YYYY"
              value={draft.year ?? year} onChange={(event) => edit('year', event.target.value)} required />
          </label>
          <div>
            <label id="converter-month-label" htmlFor="converter-month">Month</label>
            <FeedSelect
              id="converter-month"
              options={MONTH_OPTIONS[source]}
              value={selectedMonth}
              placeholder="Month"
              required
              onChange={(value) => {
                edit('month', value);
                void run(value, true);
              }}
            />
          </div>
          <label>
            Day
            <input name="day" inputMode="numeric" maxLength={2} placeholder="DD"
              value={draft.day ?? day} onChange={(event) => edit('day', event.target.value)} required />
          </label>
          <button type="submit" aria-disabled={status === 'loading'}>Convert</button>
        </div>
        <div className="converter-result converter-row" role="status" aria-atomic="true">
          <div
            key={status === 'ready' && result ? `${source}-${result.bs}` : `${source}-${status}-${error}`}
            className="converter-row converter-in"
            style={{ flex: 1 }}
          >
            {status === 'loading' ? 'Converting…' : status === 'error' ? (
              <span className="converter-error">{error}</span>
            ) : status === 'ready' && result ? (
              <ConversionResult date={result} target={target}
                today={today} onOpen={converted ? onSelect : undefined} />
            ) : source === 'bs' ? 'Enter a Bikram Sambat date to find the Gregorian date.'
              : 'Enter a Gregorian date to find the Bikram Sambat date.'}
          </div>
        </div>
      </form>

      {month && (
        <section
          className={monthLoading ? 'month-holidays is-loading' : 'month-holidays'}
          aria-labelledby="holiday-heading"
          aria-busy={monthLoading || undefined}
        >
          <h2 id="holiday-heading">Holidays in {month.monthEn}</h2>
          {holidays?.length ? holidays.map((cell) => {
            if (!cell) return null;
            const name = cell.holidays!.join(', ');
            return (
              <div key={cell.bs} className="month-holiday-row">
                <button type="button" aria-pressed={cell.bs === date?.bs}
                  onClick={() => onSelect(cell)}>
                  <strong>{cell.day}</strong>
                  <span>{name}</span>
                </button>
                <a className="icon-circle-btn" href={googleSearchForHoliday(name)}
                  target="_blank" rel="noreferrer"
                  aria-label={`Search Google for what is ${name} (opens in a new tab)`}
                  title={`Search Google for ${name}`}>
                  <Search className="ui-icon" aria-hidden="true" />
                </a>
                <time dateTime={cell.ad}>{formatAdDate(cell.ad, { month: 'short', day: 'numeric' })}</time>
              </div>
            );
          }) : <p>No holidays listed this month.</p>}
        </section>
      )}
    </div>
  );
}
