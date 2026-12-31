import { withFeedRequestTimeout } from './feed-request.ts';
import { isNewsSubject } from './news-topics.ts';
import type { FeedResponse, LoksewaResponse, NewsSubject, PrimaryFeed, RawFeedItem, StoryItem, TopicFilter } from './types';
import { normalizeFeedItem } from './utils.ts';

export type SliceKey = 'gov' | 'ipo' | 'tender' | 'loksewa' | NewsSubject;

export function sliceKeys(feed: PrimaryFeed, topic: TopicFilter): SliceKey[] {
  if (feed === 'ipo') return ['ipo'];
  if (topic === 'all') return ['gov', 'ipo'];
  return [topic === 'government' ? 'gov' : topic];
}

const FEED_URLS = {
  gov: '/api/updates',
  tender: '/api/updates',
  loksewa: '/api/loksewa',
  ipo: '/api/ipo',
};

export interface FeedPage {
  frequent?: FeedResponse['frequent'];
  stories: StoryItem[];
  cursor: string | null;
  paged?: boolean;
  stale?: boolean;
}

export function fetchDepartmentNews(): Promise<StoryItem[]> {
  return withFeedRequestTimeout(async signal => {
    const response = await fetch('/data/department-news.json', { signal });
    if (!response.ok) throw Error('Department notices unavailable');
    const rows: RawFeedItem[] = await response.json();
    return rows.map((row, index) => normalizeFeedItem(row, 'government', index));
  });
}

export function fetchPage(key: SliceKey, cursor: string | null = null, force = false): Promise<FeedPage> {
  const params = new URLSearchParams();
  const subject = isNewsSubject(key);
  if (subject) params.set('topic', key);
  if (key === 'tender') params.set('department', 'Tender');
  if (key === 'loksewa') params.set('page', cursor ?? '1');
  else if (cursor) params.set('cursor', cursor);

  return withFeedRequestTimeout(async (signal) => {
    const response = await fetch(FEED_URLS[subject ? 'gov' : key] + (params.size ? '?' + params : ''), {
      headers: { Accept: 'application/json' },
      cache: force ? 'no-cache' : 'default',
      signal,
    });
    if (!response.ok) throw new Error(`${key} request failed (${response.status})`);
    const data: LoksewaResponse | RawFeedItem[] = await response.json();
    const items = Array.isArray(data) ? data : data.items ?? (key === 'loksewa' ? data.notices : undefined);
    if (!Array.isArray(items)) throw new Error(`Unexpected ${key} response`);
    const origin = key === 'gov' || subject ? 'government' : key;
    const approved = origin === 'government' || origin === 'tender'
      ? items.filter(item => (!item.status || item.status === 'APPROVED') && (!subject || item.tags?.includes(key)))
      : items;
    // Page-number and cursor feeds both advance via the next request token.
    let next = null;
    if (!Array.isArray(data)) {
      next = key === 'loksewa'
        ? (data.hasMore ? String(Number(cursor ?? 1) + 1) : null)
        : data.nextCursor ?? null;
    }
    return {
      stories: approved.map((item, idx) => normalizeFeedItem(item, origin, idx)),
      cursor: next,
      frequent: Array.isArray(data) ? undefined : data.frequent,
      stale: response.headers.has('X-Paripatra-Snapshot') || (!Array.isArray(data) && data.stale === true),
    };
  });
}

export async function searchOfficialUpdates(
  query: string,
  signal?: AbortSignal,
): Promise<StoryItem[]> {
  const params = new URLSearchParams({ q: query.trim() });
  return withFeedRequestTimeout(async (requestSignal) => {
    const response = await fetch('/api/search?' + params, {
      headers: { Accept: 'application/json' },
      signal: requestSignal,
    });
    if (!response.ok) throw new Error(`search request failed (${response.status})`);
    const data: { updates?: unknown } = await response.json();
    if (!Array.isArray(data?.updates)) throw new Error('Unexpected search response');
    const hits = data.updates.filter(
      (item): item is RawFeedItem & { description?: string } => Boolean(item) && typeof item === 'object',
    );
    return dedupeStories(hits.map((item, idx) => normalizeFeedItem({
      ...item,
      content: item.description,
      // Portal search results link to the canonical update. Department rows retain their own URL.
      url: item.id ? undefined : item.url,
    }, 'government', idx)));
  }, undefined, signal);
}

export function dedupeStories(stories: StoryItem[]): StoryItem[] {
  const seen = new Set<string>();
  return stories.filter((story) => {
    const id = story.url || story.key;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// Only keep older pages when the new first page still joins the loaded list.
// The last overlapping story can move as new notices arrive at the top.
export function refreshPage(previous: FeedPage, fresh: FeedPage): FeedPage {
  const last = fresh.stories.at(-1);
  if (!previous.paged || !last || !fresh.cursor) return fresh;
  const boundary = previous.stories.findIndex((story) => story.key === last.key);
  if (boundary < 0) return fresh;
  return {
    ...fresh,
    stories: dedupeStories([...fresh.stories, ...previous.stories.slice(boundary + 1)]),
    cursor: previous.cursor,
    paged: true,
  };
}

export function sortStories(stories: StoryItem[], feed: PrimaryFeed): StoryItem[] {
  if (feed === 'top') {
    return [...stories].sort((a, b) => {
      if (b.likesCount !== a.likesCount) return b.likesCount - a.likesCount;
      return b.timestamp - a.timestamp;
    });
  }
  if (feed === 'latest') {
    return [...stories].sort((a, b) => b.timestamp - a.timestamp);
  }
  return stories;
}

// Rank each source separately so popular IPOs cannot crowd out official notices.
export function combinedStories(government: StoryItem[], ipo: StoryItem[], feed: PrimaryFeed) {
  const news = sortStories(dedupeStories(government), feed);
  const market = sortStories(dedupeStories(ipo), feed);
  if (!news.length) return market;
  const selected = market.slice(0, Math.floor(news.length / 4));
  if (feed === 'latest') return sortStories(dedupeStories([...news, ...selected]), feed);

  const stories: StoryItem[] = [];
  for (let i = 0; i < news.length; i += 4) {
    stories.push(...news.slice(i, i + 4));
    if (selected[i / 4]) stories.push(selected[i / 4]);
  }
  return dedupeStories(stories);
}
