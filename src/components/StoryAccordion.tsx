import React from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import type { PdfAttachment, StoryItem } from '../types';
import PdfViewer from './PdfViewer';

interface StoryAccordionProps {
  story: StoryItem;
  isOpen: boolean;
  onToggleOpen: (key: string) => void;
}

export const StoryAccordion = React.memo(function StoryAccordion({
  story,
  isOpen,
  onToggleOpen,
}: StoryAccordionProps) {
  const [pdf, setPdf] = React.useState<PdfAttachment | null>(null);
  const hasEmbeddedPdf = story.pdfs?.some(file => file.embedded);
  const remaining = story.attachmentsCount - (story.pdfs?.filter(file => file.path.startsWith('/api/')).length || 0);
  const badgeClass =
    story.badgeVariant === 'ipo'
      ? 'story-badge story-badge--ipo'
      : story.badgeVariant === 'success'
        ? 'story-badge story-badge--success'
        : 'story-badge story-badge--policy';

  const detailsList: string[] = [];
  if (story.titleEn) {
    detailsList.push(`English title: ${story.titleEn}`);
  }
  if (remaining > 0) {
    detailsList.push(
      `${remaining} official attachment${remaining === 1 ? '' : 's'} available at the source.`,
    );
  }
  if (story.fullDate && story.fullDate !== 'Recently posted') {
    detailsList.push(`Published ${story.fullDate}`);
  }

  const summaryText =
    story.content ||
    (story.pdfs?.length
      ? `Official notice issued by ${story.source}.`
      : story.topic === 'ipo'
        ? `Market update published via ${story.source}. Open the original filing for full allotment, pricing, and schedule details.`
        : `Official notice issued by ${story.source}. Open the source link to view the full circular or attached documents.`);

  const handleSummaryClick = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    onToggleOpen(story.key);
  };

  return (
    <article>
      <details className="story-item" open={isOpen}>
        <summary onClick={handleSummaryClick}>
          <div className="story-summary">
            <span className="story-summary-main">
              <span className="story-meta">
                <span className={badgeClass}>{story.categoryLabel}</span>
                <span className="story-source">{story.source}</span>
                <span className="story-sep" aria-hidden="true">·</span>
                {story.timestamp ? (
                  <time className="story-time" title={story.fullDate} dateTime={new Date(story.timestamp).toISOString()}>
                    {story.timeLabel}
                  </time>
                ) : <span className="story-time">{story.timeLabel}</span>}
                {story.pdfs?.length ? (
                  <span className="story-badge story-badge--success">
                    {hasEmbeddedPdf ? 'Embedded PDF' : 'PDF available'}
                  </span>
                ) : null}
              </span>
              <h2 className="story-headline" lang={/[\u0900-\u097f]/.test(story.title) ? 'ne' : 'en'}>
                {story.title}
              </h2>
            </span>
            <ChevronDown className="ui-icon story-chevron" aria-hidden="true" />
          </div>
        </summary>

        <div className="story-body-wrap">
          <div className="story-brief">
            <p className="story-brief-text">{summaryText}</p>
            {detailsList.length > 0 && (
              <ul className="story-brief-list">
                {detailsList.map((detail) => (
                  <li key={detail}>{detail}</li>
                ))}
              </ul>
            )}
            <div className="story-brief-footer">
              {story.pdfs?.map((file, index, files) => (
                <button key={file.path} type="button" className="story-action-link"
                  aria-haspopup="dialog" title={file.name} onClick={() => setPdf(file)}>
                  {file.embedded ? 'View embedded PDF' : 'View PDF'}
                  {files.length > 1 ? ` ${index + 1}` : ''}
                </button>
              ))}
              <a
                className="story-action-link"
                href={story.url}
                aria-label={`Read original source for ${story.title}`}
                target="_blank"
                rel="noreferrer"
              >
                <span>Read original source</span>
                <ArrowUpRight className="ui-icon" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
        {pdf && <PdfViewer key={pdf.path} file={pdf} onClose={() => setPdf(null)} />}
      </details>
    </article>
  );
});
