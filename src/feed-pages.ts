import { withFeedRequestTimeout } from './feed-request.ts';
import type { LoksewaResponse, RawFeedItem, StoryItem } from './types';
import { normalizeFeedItem } from './utils.ts';

export type SliceKey = 'gov' | 'ipo' | 'tender' | 'loksewa';

const FEED_URLS = {
  gov: '/api/updates',
  tender: '/api/updates',
  loksewa: '/api/loksewa',
  ipo: '/api/ipo',
};

export interface FeedPage {
  stories: StoryItem[];
  cursor: string | null;
  paged?: boolean;
  stale?: boolean;
}

export function fetchPage(key: SliceKey, cursor: string | null = null, force = false): Promise<FeedPage> {
  const params = new URLSearchParams();
  if (key === 'tender') params.set('department', 'Tender');
  if (key === 'loksewa') params.set('page', cursor ?? '1');
  else if (cursor) params.set('cursor', cursor);

  return withFeedRequestTimeout(async (signal) => {
    const response = await fetch(FEED_URLS[key] + (params.size ? '?' + params : ''), {
      headers: { Accept: 'application/json' },
      cache: force ? 'no-cache' : 'default',
      signal,
    });
    if (!response.ok) throw new Error(`${key} request failed (${response.status})`);
    const data: LoksewaResponse | RawFeedItem[] = await response.json();
    const items = Array.isArray(data) ? data : data.items ?? (key === 'loksewa' ? data.notices : undefined);
    if (!Array.isArray(items)) throw new Error(`Unexpected ${key} response`);
    const origin = key === 'gov' ? 'government' : key;
    const approved = key === 'gov' || key === 'tender'
      ? items.filter(item => !item.status || item.status === 'APPROVED')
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
      stale: response.headers.has('X-Paripatra-Snapshot'),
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
      (
        item,
      ): item is {
        id?: string;
        title?: string;
        description?: string;
        url?: string;
        author?: RawFeedItem['author'];
        publishedDate?: string;
        createdAt?: string;
      } => Boolean(item) && typeof item === 'object',
    );
    return dedupeStories(
      hits.map((item, idx) =>
        normalizeFeedItem(
          {
            id: item.id,
            title: item.title,
            content: item.description,
            publishedDate: item.publishedDate,
            createdAt: item.createdAt,
            author: item.author,
            url: item.id
              ? `https://nepal.gov.np/updates/${encodeURIComponent(item.id)}`
              : item.url,
          },
          'government',
          idx,
        ),
      ),
    );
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
