import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileText, Search } from 'lucide-react';
import { directory, filterReports, fiscalMonths, statistics, type Report } from '../reports';
import { ReportsLoader } from './BrandMark';
import PdfViewer from './PdfViewer';
import { FeedSelect } from './FeedSelect';

const Visuals = lazy(() => import('./ReportChart'));
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const format = (iso: string) => date.format(new Date(iso));

function Coverage({ report }: { report: Report }) {
  const months = fiscalMonths(report);
  return months ? <p className="folio-subheading">Months covered · {months}</p> : null;
}

export function Sources({ report, page }: { report: Report; page?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="story-brief-footer">
      <a className="story-action-link" href={report.url} target="_blank" rel="noreferrer">
        <ExternalLink className="ui-icon" aria-hidden="true" /> {report.publisher}
      </a>
      {report.resource ? (
        <a className="story-action-link" href={report.fileUrl} target="_blank" rel="noreferrer">
          Open data {report.fileUrl.match(/\.(xlsx?|csv|xml)$/i)?.[1].toUpperCase()}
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

export function Directory({ reports }: { reports: Report[] }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [publisher, setPublisher] = useState('');
  const [limit, setLimit] = useState(12);
  const sources = useMemo(() => [...new Set(reports.map(r => r.source))].sort(), [reports]);
  const categories = useMemo(() => [...new Set(reports
    .filter(r => !publisher || r.source === publisher)
    .map(r => r.category))].sort(), [reports, publisher]);
  const results = useMemo(
    () => filterReports(reports, query, category, publisher),
    [reports, query, category, publisher],
  );

  return (
    <>
      <div className="folio-search-row">
        <label className="search-field">
          <Search className="ui-icon" aria-hidden="true" />
          <input
            type="search"
            placeholder="Search reports, publishers or years…"
            aria-label="Search reports"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(12);
            }}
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
              onChange={(v) => {
                setPublisher(v);
                setCategory('');
                setLimit(12);
              }}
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
              onChange={(v) => {
                setCategory(v);
                setLimit(12);
              }}
            />
          </div>
          <span role="status">{results.length ? results.length + ' results' : 'No matching reports'}</span>
        </div>
      </div>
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
      {results.length > limit && (
        <button
          className="story-action-link"
          style={{ alignSelf: 'center' }}
          onClick={() => setLimit(limit + 12)}
        >
          Show more
        </button>
      )}
    </>
  );
}

function useSnapshot<T>(source: {
  read: () => T[] | undefined;
  load: (signal: AbortSignal) => Promise<T[]>;
}) {
  const [rows, setRows] = useState(source.read);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (rows || error) return;
    const controller = new AbortController();
    source
      .load(controller.signal)
      .then(setRows)
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [source, rows, error]);

  const retry = error && (
    <p role="alert">
      Reports couldn't load.{' '}
      <button className="story-action-link" onClick={() => setError(false)}>
        Retry
      </button>
    </p>
  );
  return { rows, retry };
}

function Statistics({ reports }: { reports: Report[] }) {
  const { rows, retry } = useSnapshot(statistics);
  const byId = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);
  if (!rows) return retry || <p role="status">Loading statistics…</p>;
  if (!rows.length)
    return (
      <p>Statistics will appear here after editorial review. Browse All Reports for the original PDFs.</p>
    );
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
        <Suspense fallback={<p>Loading charts…</p>}>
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
  const { rows: reports, retry } = useSnapshot(directory);
  if (!reports) return retry || <ReportsLoader />;

  return (
    <section className="folio-canvas" style={{ width: '100%' }} aria-labelledby="reports-heading">
      <header className="folio-header">
        <h1 id="reports-heading" className="folio-heading">
          Reports
        </h1>
        <p className="folio-subheading">
          Official publications from Nepal and statistics curated by Paripatra.
        </p>
      </header>
      <div className="pill-tablist" role="group" aria-label="Report views" style={{ alignSelf: 'start' }}>
        {['All Reports', 'Statistics'].map((label, i) => (
          <button
            key={label}
            aria-pressed={showStats === (i === 1)}
            className={showStats === (i === 1) ? 'topic-filter-btn is-active' : 'topic-filter-btn'}
            onClick={() => setShowStats(i === 1)}
          >
            {label}
          </button>
        ))}
      </div>
      {showStats ? <Statistics reports={reports} /> : <Directory reports={reports} />}
    </section>
  );
}

export default ReportsSection;
