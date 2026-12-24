import { Download, ExternalLink } from 'lucide-react';
import { REPORTS, type Report } from '../reports';

const reportDateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatReportDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : reportDateFormatter.format(parsed);
}

function ReportCard({ report }: { report: Report }) {
  return (
    <article className="story-brief">
      <div className="story-meta">
        <span className="story-badge story-badge--policy">{report.category}</span>
        <time className="story-time" dateTime={report.date}>{formatReportDate(report.date)}</time>
      </div>
      <h2 className="story-headline">{report.title}</h2>
      <p className="folio-subheading">{report.summary}</p>
      {report.highlights && report.highlights.length > 0 && (
        <ul className="story-brief-list">
          {report.highlights.map((highlight, index) => (
            <li key={index}>{highlight}</li>
          ))}
        </ul>
      )}
      {report.body && report.body.length > 0 && (
        <div className="story-summary-main">
          {report.body.map((paragraph, index) => (
            <p className="story-brief-text" key={index}>{paragraph}</p>
          ))}
        </div>
      )}
      {report.tags && report.tags.length > 0 && (
        <div className="story-meta">
          {report.tags.map((tag) => (
            <span key={tag} className="story-badge story-badge--policy">
              {tag}
            </span>
          ))}
        </div>
      )}
      {(report.url || report.fileUrl) && (
        <div className="story-brief-footer">
          {report.url && (
            <a className="story-action-link" href={report.url} target="_blank" rel="noreferrer">
              <ExternalLink className="ui-icon" aria-hidden="true" />
              <span>View source</span>
            </a>
          )}
          {report.fileUrl && (
            <a className="story-action-link" href={report.fileUrl} target="_blank" rel="noreferrer">
              <Download className="ui-icon" aria-hidden="true" />
              <span>Download report</span>
            </a>
          )}
        </div>
      )}
    </article>
  );
}

export function ReportsSection() {
  if (REPORTS.length === 0) {
    return (
      <section
        className="reports-soon"
        aria-labelledby="reports-heading"
      >
        <h1 id="reports-heading" className="story-headline">
          Soon
        </h1>
      </section>
    );
  }

  return (
    <section
      className="folio-canvas"
      aria-labelledby="reports-heading"
    >
      <header className="folio-header reports-header">
        <div className="folio-header-copy">
          <h1 id="reports-heading" className="folio-heading">
            Reports
          </h1>
          <p id="reports-subheading" className="folio-subheading">
            In-depth economic status, fiscal and policy reports on Nepal, curated by
            Paripatra.
          </p>
        </div>
      </header>

      <div className="story-summary-main">
        {REPORTS.map((report) => (
          <ReportCard key={report.id} report={report} />
        ))}
      </div>
    </section>
  );
}
