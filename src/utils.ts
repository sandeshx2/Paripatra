import type { BadgeVariant, RawFeedItem, StoryItem, TopicFilter } from './types';

const SAVED_STORAGE_KEY = 'folio-nepal-saved-stories';
let fullDateFormatter: Intl.DateTimeFormat | undefined;
let shortDateFormatter: Intl.DateTimeFormat | undefined;

function getFullDateFormatter(): Intl.DateTimeFormat {
  fullDateFormatter ??= new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return fullDateFormatter;
}

function getShortDateFormatter(): Intl.DateTimeFormat {
  shortDateFormatter ??= new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
  });
  return shortDateFormatter;
}

function formatFullDate(date: Date): string {
  return getFullDateFormatter().format(date);
}

export function formatRelativeTime(dateInput?: string): {
  timeLabel: string;
  fullDate: string;
  timestamp: number;
} {
  if (!dateInput) {
    return { timeLabel: 'Recent', fullDate: 'Recently posted', timestamp: 0 };
  }
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return { timeLabel: dateInput, fullDate: dateInput, timestamp: 0 };
  }

  const timestamp = date.getTime();
  const fullDate = formatFullDate(date);

  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) {
    return { timeLabel: 'Just now', fullDate, timestamp };
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return { timeLabel: `${diffMinutes}m ago`, fullDate, timestamp };
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return { timeLabel: `${diffHours}h ago`, fullDate, timestamp };
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 7) {
    return { timeLabel: `${diffDays}d ago`, fullDate, timestamp };
  }

  const shortDate = getShortDateFormatter().format(date);
  return { timeLabel: shortDate, fullDate, timestamp };
}

function classifyIpoBadge(title: string): { label: string; variant: BadgeVariant } {
  const lower = title.toLocaleLowerCase();
  if (lower.includes('allot') || lower.includes('result') || lower.includes('listed') || lower.includes('listing')) {
    return { label: 'IPO · Allotted', variant: 'success' };
  }
  if (lower.includes('open') || lower.includes('closes') || lower.includes('apply') || lower.includes('issue')) {
    return { label: 'IPO · Open', variant: 'ipo' };
  }
  if (lower.includes('sebon') || lower.includes('approv') || lower.includes('pipeline')) {
    return { label: 'IPO · SEBON', variant: 'ipo' };
  }
  if (lower.includes('fpo')) {
    return { label: 'FPO', variant: 'ipo' };
  }
  if (lower.includes('right share')) {
    return { label: 'Right Share', variant: 'ipo' };
  }
  return { label: 'IPO / FPO', variant: 'ipo' };
}

function sanitizeExternalUrl(candidate: string | undefined, fallback: string): string {
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate, 'https://nepal.gov.np');
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // Fall back to safe official URL when candidate is malformed.
  }
  return fallback;
}

export function normalizeFeedItem(
  raw: RawFeedItem,
  origin: Exclude<TopicFilter, 'all'>,
  index: number,
): StoryItem {
  const title = (raw.title || raw.titleEn || 'Untitled update').trim();
  const rawContent = raw.content && raw.content.trim() !== title ? raw.content.trim() : '';
  const department = raw.author?.department?.trim();
  const isTender = origin === 'tender' || department?.toLocaleLowerCase() === 'tender';
  const topic: Exclude<TopicFilter, 'all'> =
    origin === 'ipo'
      ? 'ipo'
      : origin === 'loksewa'
        ? 'loksewa'
        : isTender
          ? 'tender'
          : 'government';

  let badgeVariant: BadgeVariant = 'policy';
  let categoryLabel = department || 'Gov Notice';
  let source = department || 'Government of Nepal';

  if (topic === 'ipo') {
    const ipoBadge = classifyIpoBadge(title);
    badgeVariant = ipoBadge.variant;
    categoryLabel = ipoBadge.label;
    source = raw.source || 'Sharesansar';
  } else if (topic === 'loksewa') {
    categoryLabel = 'Loksewa';
    source = department || 'Public Service Commission';
  } else if (topic === 'tender') {
    categoryLabel = 'Tender';
    source = department || 'Public Procurement';
  } else if (department) {
    categoryLabel = department.length > 26 ? 'Gov Briefing' : department;
    source = department;
  }

  const { timeLabel, fullDate, timestamp } = formatRelativeTime(raw.publishedDate || raw.createdAt);
  const fallbackUrl = `https://nepal.gov.np/updates/${encodeURIComponent(raw.id || raw.uuid || '')}`;
  const rawLink = raw.url || (topic === 'loksewa' ? raw.fileUrl : undefined);
  const url = sanitizeExternalUrl(rawLink, fallbackUrl);

  const keyBase = raw.id || raw.uuid || raw.url || `${topic}-${title}-${index}`;

  return {
    key: `${topic}:${keyBase}`,
    title,
    titleEn: raw.titleEn && raw.titleEn.trim() !== title ? raw.titleEn.trim() : undefined,
    content: rawContent,
    source,
    categoryLabel,
    badgeVariant,
    topic,
    timeLabel,
    fullDate,
    timestamp,
    url,
    attachmentsCount: Array.isArray(raw.attachments) ? raw.attachments.length : 0,
    likesCount: Array.isArray(raw.likes) ? raw.likes.length : 0,
  };
}

export function loadSavedStories(): StoryItem[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StoryItem =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as StoryItem).key === 'string' &&
          typeof (item as StoryItem).title === 'string' &&
          typeof (item as StoryItem).url === 'string',
      )
      .map((item) => ({
        ...item,
        url: sanitizeExternalUrl(item.url, 'https://nepal.gov.np/updates'),
      }));
  } catch {
    return [];
  }
}

export function persistSavedStories(stories: StoryItem[]): void {
  try {
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(stories));
  } catch {
    // Saved headlines remain active in memory for this session.
  }
}
