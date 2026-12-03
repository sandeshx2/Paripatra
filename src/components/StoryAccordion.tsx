import React from 'react';
import type { StoryItem } from '../types';

interface StoryAccordionProps {
  story: StoryItem;
  isOpen: boolean;
  isSaved: boolean;
  onToggleOpen: (key: string) => void;
  onToggleSave: (story: StoryItem) => void;
}

export function StoryAccordion({
  story,
  isOpen,
  isSaved,
  onToggleOpen,
  onToggleSave,
}: StoryAccordionProps) {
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
  if (story.attachmentsCount > 0) {
    detailsList.push(
      `${story.attachmentsCount} official attachment${story.attachmentsCount === 1 ? '' : 's'} available at the source.`,
    );
  }
  if (story.fullDate && story.fullDate !== 'Recently posted') {
    detailsList.push(`Published ${story.fullDate}`);
  }

  const summaryText =
    story.content ||
    (story.topic === 'ipo'
      ? `Market update published via ${story.source}. Open the original filing for full allotment, pricing, and schedule details.`
      : `Official notice issued by ${story.source}. Open the source link to view the full circular or attached documents.`);

  const handleSummaryClick = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    onToggleOpen(story.key);
  };

  return (
    <details className="story-item" open={isOpen}>
      <summary className="story-summary" onClick={handleSummaryClick}>
        <div className="story-summary-main">
          <div className="story-meta">
            <span className={badgeClass}>{story.categoryLabel}</span>
            <span className="story-source">{story.source}</span>
            <span className="story-sep" aria-hidden="true">
              ·
            </span>
            <span className="story-time" title={story.fullDate}>
              {story.timeLabel}
            </span>
          </div>
          <h2 className="story-headline">{story.title}</h2>
        </div>
        <span className="material-symbols-outlined story-chevron" aria-hidden="true">
          expand_more
        </span>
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
            <a
              className="story-action-link"
              href={story.url}
              target="_blank"
              rel="noreferrer"
            >
              <span>Read original source</span>
              <span className="material-symbols-outlined" aria-hidden="true">
                arrow_outward
              </span>
            </a>
            <button
              type="button"
              className={`save-story-btn${isSaved ? ' is-saved' : ''}`}
              aria-pressed={isSaved}
              onClick={() => onToggleSave(story)}
            >
              <span
                className={`material-symbols-outlined${isSaved ? ' is-filled' : ''}`}
                aria-hidden="true"
              >
                {isSaved ? 'bookmark' : 'bookmark_border'}
              </span>
              <span>{isSaved ? 'Saved' : 'Save headline'}</span>
            </button>
          </div>
        </div>
      </div>
    </details>
  );
}
