import type { KeyboardEvent, ReactNode } from 'react';
import type { AppSection } from '../types';

const primary = [
  ['news', 'News', 'M6 8H2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V3H6v16a2 2 0 0 1-2 2M10 7h8v4h-8zM10 15h8m-8 3h5'],
  ['reports', 'Reports', 'M14 2H5v20h14V7zM14 2v6h5M9 12h6m-6 4h6'],
  ['statistics', 'Statistics', 'M3 3v18h18M8 16v-5m5 5V5m5 11V8'],
] as const;

// Secondary destinations can grow without changing the width of the primary row.
const more = [
  ['map', 'District map', 'M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3zM8 3v15m8-12v15'],
  ['calander', 'Nepali calendar', 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 14h2m4 3h2'],
  ['tools', 'Converters', 'M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4'],
  ['faq', 'FAQ', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3h.01'],
] as const;

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

interface Props {
  current: AppSection | 'map' | 'tools' | 'faq';
  newsUrl?: string;
  onNavigate?: (section: AppSection) => void;
  children?: ReactNode;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (target.parentElement !== event.currentTarget) return;
  const links = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(':scope > a, :scope > button'));
  const i = links.indexOf(target);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: links.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  links[(next + links.length) % links.length].focus();
}

export function SectionNav({ current, newsUrl = '/news', onNavigate, children }: Props) {
  const active = current === 'calendar' ? 'calander' : current;
  return (
    <nav aria-label="Sections" className="section-nav" onKeyDown={moveFocus}>
      {primary.map(([key, label, path]) => (
        <a key={key} href={key === 'news' ? newsUrl : '/' + key}
          aria-current={active === key ? 'page' : undefined}
          onClick={event => {
            if (!onNavigate || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigate(key);
          }}>
          <Icon path={path} /><span>{label}</span>
        </a>
      ))}
      <button type="button" aria-label="More" title="More" popoverTarget="more-sections">
        <Icon path="M4 12h.01M12 12h.01M20 12h.01" />
      </button>
      <div id="more-sections" popover="auto">
        {more.map(([key, label, path]) => (
          <a key={key} href={'/' + key} aria-current={active === key ? 'page' : undefined}>
            <Icon path={path} /><span>{label}</span>
          </a>
        ))}
        {children}
      </div>
    </nav>
  );
}
