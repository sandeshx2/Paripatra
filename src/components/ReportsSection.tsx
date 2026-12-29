import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FileText, Search } from 'lucide-react';
import { directory, filterReports, fiscalMonths, reportIndex, statistics, type Report, type ReportIndex } from '../reports';
import { ReportsLoader } from './BrandMark';
import PdfViewer from './PdfViewer';
import { FeedSelect } from './FeedSelect';

const Visuals = lazy(() => import('./ReportChart'));
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const format = (iso: string) => date.format(new Date(iso));
const uniqueSorted = (values: string[]) => [...new Set(values)].sort();
const LOADING = <p role="status">Loading…</p>;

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
  onLoad,
  loading,
  retry,
}: {
  reports?: Report[];
  index?: ReportIndex;
  onLoad?: () => void;
  loading?: boolean;
  retry?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [publisher, setPublisher] = useState('');
  const [limit, setLimit] = useState(12);
  const sources = reports ? uniqueSorted(reports.map(r => r.source)) : index ? index.sources : [];
  const categories = reports
    ? uniqueSorted(reports.filter(r => !publisher || r.source === publisher).map(r => r.category))
    : index
      ? publisher ? index.categoriesBySource[publisher] ?? [] : uniqueSorted(Object.values(index.categoriesBySource).flat())
      : [];
  const filtering = query.trim() || category || publisher;
  const results = useMemo(
    () => reports ? filterReports(reports, query, category, publisher) : index ? index.items : [],
    [reports, index, query, category, publisher],
  );
  const total = reports ? results.length : index ? index.total : 0;
  const load = () => !reports && onLoad && onLoad();
  const onFilter = (apply: () => void, active: unknown) => {
    apply();
    setLimit(12);
    if (active) load();
  };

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
            onChange={(e) => onFilter(() => setQuery(e.target.value), e.target.value.trim())}
          />
        </label>
        <div className="feed-controls">
          <div className="feed-sort report-publisher">
            <label id="publisher-label" htmlFor="publisher">
              Publisher
            </label>
            <FeedSelect
              id="publisher"
              value={publisher}
              options={[['', 'All'], ...sources.map((k) => [k, k.toUpperCase()] as const)]}
              onChange={(v) => onFilter(() => { setPublisher(v); setCategory(''); }, v)}
            />
          </div>
          <div className="feed-sort report-category">
            <label id="category-label" htmlFor="category">
              Category
            </label>
            <FeedSelect
              id="category"
              value={category}
              options={[['', 'All'], ...categories.map((k) => [k, k] as const)]}
              onChange={(v) => onFilter(() => setCategory(v), v)}
            />
          </div>
          <span role="status">
            {!reports && filtering ? (retry ? '' : 'Loading…') : total ? total + ' results' : 'No matching reports'}
          </span>
        </div>
      </div>
      {retry}
      <div className="story-summary-main" style={{ gap: 12 }}>
        {results.slice(0, limit).map((report) => (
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
      {total > limit && (reports || !filtering) && (
        <button
          className="story-action-link"
          style={{ alignSelf: 'center' }}
          disabled={loading}
          onClick={() => {
            setLimit(limit + 12);
            load();
          }}
        >
          {loading ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}

function useSnapshot<T>(
  source: { read: () => T | undefined; load: (signal: AbortSignal) => Promise<T> },
  enabled = true,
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
      Reports couldn't load. <button className="story-action-link" onClick={() => setError(false)}>Retry</button>
    </p>
  );
  return { rows, loading: enabled && !rows && !error, retry, clearError: () => setError(false) };
}

function Statistics({ reports }: { reports: Report[] }) {
  const { rows, retry } = useSnapshot(statistics);
  const byId = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);
  if (!rows) return retry || LOADING;
  if (!rows.length)
    return <p>No statistics yet.</p>;
  return rows.map((entry) => {
    const source = byId.get(entry.reportId);
    if (!source) return null;
    return (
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
    );
  });
}

export function ReportsSection() {
  const [showStats, setShowStats] = useState(false);
  const [needFull, setNeedFull] = useState(() => !!directory.read());
  const full = useSnapshot(directory, needFull || showStats);
  const preview = useSnapshot(reportIndex, !full.rows);
  const loadFull = () => {
    full.clearError();
    setNeedFull(true);
  };

  if (!full.rows && !preview.rows) return (needFull ? full.retry : preview.retry) || <ReportsLoader />;

  return (
    <section className="folio-canvas" style={{ width: '100%' }} aria-labelledby="reports-heading">
      <header className="folio-header">
        <h1 id="reports-heading" className="folio-heading">Reports</h1>
        <p className="folio-subheading">Official publications from Nepal.</p>
      </header>
      <div className="pill-tablist" role="group" aria-label="Report views" style={{ alignSelf: 'start' }}>
        {['All Reports', 'Statistics'].map((label, i) => {
          const isStats = i === 1;
          return (
            <button
              key={label}
              aria-pressed={showStats === isStats}
              className={showStats === isStats ? 'topic-filter-btn is-active' : 'topic-filter-btn'}
              onClick={() => {
                if (isStats) loadFull();
                setShowStats(isStats);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      {showStats ? (
        full.rows ? <Statistics reports={full.rows} /> : full.retry || LOADING
      ) : (
        <Directory
          reports={full.rows}
          index={preview.rows}
          onLoad={loadFull}
          loading={full.loading}
          retry={full.retry}
        />
      )}
    </section>
  );
}

export default ReportsSection;
