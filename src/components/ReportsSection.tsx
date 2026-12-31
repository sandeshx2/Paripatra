import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileText, Search } from 'lucide-react';
import {
  categoryOptions, directory, filterReportIndices, filterReports, fiscalMonths,
  hydrateReport, loadReportMetaChunk, publisherOptions, readReportMetaChunk,
  reportFilters, reportIndex, reportSearchIndex, statistics,
  type Report, type ReportIndex, type ReportSearchIndex,
} from '../reports';
import { Population } from './Population';
import { ReportsLoader } from './BrandMark';
import PdfViewer from './PdfViewer';
import { FeedSelect } from './FeedSelect';

const Visuals = lazy(() => import('./ReportChart'));
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const format = (iso: string) => date.format(new Date(iso));
const LOADING = <p role="status">Loading…</p>;
const SEARCH_DELAY_MS = 200;

// Reuse the server-rendered preview during the first fetch and when it fails.
function Prerendered({ node }: { node?: Node | null }) {
  if (!node) return null;
  return (
    <div
      ref={(container) => {
        if (container && node.parentNode !== container) container.replaceChildren(node);
      }}
    />
  );
}

function useDebouncedValue<T>(value: T, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (value === debounced) return;
    if (!String(value).trim()) {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, debounced, delay]);
  return debounced;
}

function Coverage({ report }: { report: Report }) {
  const months = fiscalMonths(report);
  return months ? <p className="folio-subheading">Months covered · {months}</p> : null;
}

export function Sources({ report, page }: { report: Report; page?: number }) {
  const [open, setOpen] = useState(false);
  const ext = report.resource && report.fileUrl.match(/\.(xlsx?|csv|xml)$/i);
  return (
    <div className="story-brief-footer">
      <a className="story-action-link" href={report.url} target="_blank" rel="noreferrer">
        <svg className="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M7 17 17 7M7 7h10v10" />
        </svg>{' '}
        {report.publisher}
      </a>
      {report.resource ? (
        <a className="story-action-link" href={report.fileUrl} target="_blank" rel="noreferrer">
          Open data {ext && ext[1].toUpperCase()}
        </a>
      ) : (
        <button
          type="button"
          className="story-action-link"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <FileText className="ui-icon" aria-hidden="true" /> {page ? 'PDF · Page ' + page : 'View PDF'}
        </button>
      )}
      {open && (
        <PdfViewer
          file={{ path: report.id, name: report.title + '.pdf' }}
          original={report.fileUrl}
          page={page}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

export function Directory({
  reports,
  index,
  searchIndex,
  onLoad,
  loading,
  retry,
}: {
  reports?: Report[];
  index?: ReportIndex;
  searchIndex?: ReportSearchIndex;
  onLoad?: () => void;
  loading?: boolean;
  retry?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [publisher, setPublisher] = useState('');
  const [limit, setLimit] = useState(12);
  const [metaVersion, setMetaVersion] = useState(0);
  const [metaError, setMetaError] = useState(false);
  const debouncedQuery = useDebouncedValue(query, SEARCH_DELAY_MS);
  const filters = useMemo(() => reports ? reportFilters(reports) : index, [reports, index]);
  const sources = useMemo(() => filters ? publisherOptions(filters) : [], [filters]);
  const categories = useMemo(() => filters ? categoryOptions(filters, publisher) : [], [filters, publisher]);
  const filtering = debouncedQuery.trim() || category || publisher;

  const matched = useMemo(
    () => !reports && searchIndex ? filterReportIndices(searchIndex, debouncedQuery, category, publisher) : undefined,
    [reports, searchIndex, debouncedQuery, category, publisher],
  );
  const visible = matched ? matched.slice(0, limit) : [];
  const chunkSize = searchIndex?.chunkSize ?? 1;
  const chunkOf = (i: number) => Math.floor(i / chunkSize);
  const missingKey = searchIndex
    ? [...new Set(visible.filter((i) => i >= (index?.items.length ?? 0) && !readReportMetaChunk(chunkOf(i))).map(chunkOf))].join(',')
    : '';

  useEffect(() => {
    if (!missingKey || metaError) return;
    const c = new AbortController();
    Promise.all(missingKey.split(',').map((k) => loadReportMetaChunk(+k, c.signal)))
      .then(() => { if (!c.signal.aborted) setMetaVersion((v) => v + 1); }, () => { if (!c.signal.aborted) setMetaError(true); });
    return () => c.abort();
  }, [missingKey, metaError]);

  const results = useMemo(() => {
    if (reports) return filterReports(reports, debouncedQuery, category, publisher);
    if (!searchIndex || !matched) return index ? filterReports(index.items, debouncedQuery, category, publisher) : [];
    return visible.flatMap((i) => {
      if (index?.items[i]) return [index.items[i]];
      const meta = readReportMetaChunk(chunkOf(i))?.[i % chunkSize];
      return meta ? [hydrateReport(searchIndex, i, meta)] : [];
    });
  }, [reports, searchIndex, matched, limit, index, debouncedQuery, category, publisher, metaVersion]);

  const total = reports ? results.length : matched ? matched.length : index ? (filtering ? results.length : index.total) : 0;
  const load = () => !reports && !searchIndex && onLoad?.();
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const searchAll = !reports && !searchIndex && !retry && Boolean(debouncedQuery.trim());
  useEffect(() => { if (searchAll) onLoadRef.current?.(); }, [searchAll]);
  const reset = (apply?: () => void) => { setMetaError(false); apply?.(); setLimit(12); };
  const onFilter = (apply: () => void, active: unknown) => { reset(apply); if (active) load(); };
  const busy = (!reports && !searchIndex && filtering && !retry) || (!!missingKey && !metaError);
  const shown = reports ? results.slice(0, limit) : results;
  const cards = !shown.length && busy && index && !filtering ? index.items.slice(0, limit) : shown;

  return (
    <>
      <div className="folio-search-row">
        <label className="search-field">
          <Search className="ui-icon" aria-hidden="true" />
          <input
            type="search"
            placeholder="Search reports…"
            aria-label="Search reports"
            value={query}
            onChange={(e) => reset(() => setQuery(e.target.value))}
          />
        </label>
        <div className="feed-controls">
          <div className="feed-sort report-filter">
            <label id="publisher-label" htmlFor="publisher">
              Publisher
            </label>
            <FeedSelect
              id="publisher"
              searchPlaceholder="Search publishers…"
              value={publisher}
              options={[['', 'All'], ...sources]}
              onChange={(v) => onFilter(() => { setPublisher(v); setCategory(''); }, v)}
            />
          </div>
          <div className="feed-sort report-filter">
            <label id="category-label" htmlFor="category">
              Category
            </label>
            <FeedSelect
              id="category"
              searchPlaceholder="Search categories…"
              value={category}
              options={[['', 'All'], ...categories]}
              onChange={(v) => onFilter(() => setCategory(v), v)}
            />
          </div>
          <span role="status">
            {!reports && !searchIndex && filtering
              ? (retry ? '' : 'Loading…')
              : total ? total + ' results' : 'No matching reports'}
          </span>
        </div>
      </div>
      {retry}
      {metaError && (
        <p role="alert">
          Reports couldn’t load. <button className="story-action-link" onClick={() => setMetaError(false)}>Retry</button>
        </p>
      )}
      <div className="story-summary-main" style={{ gap: 12 }}>
        {cards.map((report) => (
          <article key={report.id} className="story-brief">
            <div className="story-meta">
              <span className="story-badge story-badge--policy">{report.category}</span>
              {report.date && <time dateTime={report.date}>{format(report.date)}</time>}
            </div>
            <h2 className="story-headline">{report.title}</h2>
            <Coverage report={report} />
            <Sources report={report} />
          </article>
        ))}
      </div>
      {total > limit && (reports || searchIndex || !filtering) && (
        <button
          className="story-action-link"
          style={{ alignSelf: 'center' }}
          disabled={loading || busy}
          onClick={() => {
            setMetaError(false);
            setLimit(limit + 12);
            load();
          }}
        >
          {loading || busy ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}

function useSnapshot<T>(
  source: { read: () => T | undefined; load: (signal: AbortSignal) => Promise<T> },
  enabled = true,
  label = 'Reports',
) {
  const [rows, setRows] = useState(source.read);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled || rows || error) return;
    const controller = new AbortController();
    source.load(controller.signal).then(setRows, () => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [source, enabled, rows, error]);

  const retry = error && (
    <p role="alert">
      {label} couldn’t load. <button className="story-action-link" onClick={() => setError(false)}>Retry</button>
    </p>
  );
  return { rows, loading: enabled && !rows && !error, retry, clearError: () => setError(false) };
}

function Statistics({ initial }: { initial?: Node | null }) {
  const { rows, retry } = useSnapshot(statistics, true, 'Statistics');
  if (!rows) {
    return (
      <>
        {retry}
        {initial && <Prerendered node={initial} />}
        {!retry && <ReportsLoader section="statistics" />}
      </>
    );
  }
  return (
    <>
      <Population provinces={rows.provinces} />
      {rows.entries.map(({ report: source, ...entry }) => (
        <article className="story-brief" key={`${entry.reportId}:${entry.page}:${entry.title}`}>
          <div className="story-meta">
            {entry.period} · Updated {format(entry.updated)}
          </div>
          <h2 className="story-headline">{entry.title}</h2>
          {entry.summary && <p className="story-brief-text">{entry.summary}</p>}
          <Suspense fallback={LOADING}>
            <Visuals stats={entry.stats} charts={entry.charts} />
          </Suspense>
          <p className="folio-subheading">{source.title}</p>
          <Coverage report={source} />
          <Sources report={source} page={entry.page} />
        </article>
      ))}
    </>
  );
}

function Reports({ initial }: { initial?: Node | null }) {
  const [needSearch, setNeedSearch] = useState(() => !!reportSearchIndex.read());
  const fullRows = useSnapshot(directory, false);
  const search = useSnapshot(reportSearchIndex, !fullRows.rows && needSearch);
  const preview = useSnapshot(reportIndex, !fullRows.rows);
  const loadSearch = () => {
    search.clearError();
    setNeedSearch(true);
  };

  if (!fullRows.rows && !preview.rows) {
    const failure = needSearch ? search.retry : preview.retry;
    return (
      <>
        {failure}
        {initial && <Prerendered node={initial} />}
        {!failure && <ReportsLoader />}
      </>
    );
  }

  return (
    <Directory
      reports={fullRows.rows}
      index={preview.rows}
      searchIndex={search.rows}
      onLoad={loadSearch}
      loading={search.loading}
      retry={search.retry}
    />
  );
}

export function ReportsSection({ section = 'reports', initial }: { section?: 'reports' | 'statistics'; initial?: Node | null }) {
  return section === 'statistics' ? <Statistics initial={initial} /> : <Reports initial={initial} />;
}

export default ReportsSection;
