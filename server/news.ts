import { classifyNotice, frequentFilters } from './news-topics.ts';
import type { NewsSubject, RawFeedItem } from '../src/types';
import { isNewsSubject } from '../src/news-topics.ts';
import history from '../data/topic-news.json' with { type: 'json' };
import snapshot from '../data/department-news.json' with { type: 'json' };
import { fetchOfficialFeed, fetchSearchFeed, type ProxyResponse } from './proxy.ts';

const notices = snapshot.map(classifyNotice);
const indexed = history.map(classifyNotice);

// Only the collected snapshot can publish linked department PDFs or subject tags.
function classifyPortal(item: RawFeedItem) {
  if (!item || typeof item !== 'object') return item;
  const { documents, tags, ...notice } = item;
  return classifyNotice(notice);
}

const pageSize = 12;
const titleKey = (title: string) => title.normalize().toLowerCase().replace(/[\s\p{P}]+/gu, '');

function additional(rows: { title?: string }[], candidates: typeof notices) {
  const titles = new Set(rows.map(r => titleKey(r?.title ?? '')));
  return candidates.filter(row => !titles.has(titleKey(row.title ?? '')));
}

// Both the initial HTML and the live reader use the same matching and deduplication.
export function subjectNotices(topic: NewsSubject, portal = indexed) {
  const matches = (item: RawFeedItem) => item.tags?.includes(topic);
  const selected = portal.filter(matches);
  return [...selected, ...additional(selected, notices.filter(matches))];
}

const TOPIC_UPSTREAM_TIMEOUT_MS = 2_500;

async function latestPortal(timeoutMs = TOPIC_UPSTREAM_TIMEOUT_MS): Promise<ProxyResponse | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = fetchOfficialFeed('updates').catch(() => null);
    const timeout = new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function mergePortal(recent: RawFeedItem[]) {
  const replaced = new Set(recent.map(item => item?.id).filter(Boolean));
  return [
    ...recent.filter(item => item && typeof item === 'object' && (!item.status || item.status === 'APPROVED')).map(classifyPortal),
    ...indexed.filter(item => !replaced.has(item.id)),
  ];
}

// Return one subject, including older portal matches that may be dozens
// of general-feed pages apart. The reader sorts and pages this set locally.
async function topicUpdates(topic: NewsSubject): Promise<ProxyResponse> {
  const latest = await latestPortal();
  let stale = latest?.status !== 200;
  let recent: RawFeedItem[] = [];
  if (!stale && latest) {
    try {
      const data: unknown = JSON.parse(latest.body);
      const items = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
      if (Array.isArray(items)) recent = items;
      else stale = true;
    } catch {
      stale = true;
    }
  }
  const portal = mergePortal(recent);
  const items = subjectNotices(topic, portal);
  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    noStore: stale || Boolean(latest?.noStore),
    fallback: stale,
    body: JSON.stringify({
      items, nextCursor: null, frequent: [...frequentFilters([...notices, ...portal])], stale,
    }),
  };
}

// Keep the portal's opaque cursor intact. A null portal cursor means only
// department notices remain. Original cursors and filtered API calls still work.
export async function fetchUpdates(search: string): Promise<ProxyResponse> {
  const params = new URLSearchParams(search);
  const topic = params.get('topic');
  if (topic) {
    if (isNewsSubject(topic) && !['cursor', 'limit', 'department'].some(key => params.get(key))) {
      return topicUpdates(topic);
    }
    return {
      status: 400, contentType: 'application/json', noStore: true,
      body: JSON.stringify({ error: 'Use a supported topic without cursor, limit or department.' }),
    };
  }
  const cursor = params.get('cursor');
  const portalOnly = params.get('department') || params.get('limit') || (cursor && !cursor.startsWith('dept:'));
  const page = portalOnly ? null : cursor?.match(/^dept:(\d+):(.*)$/);
  const offset = page ? Number(page[1]) : 0;
  const upstream = page ? page[2] : null;
  const result = upstream === ''
    ? { status: 200, contentType: 'application/json', body: '{"items":[]}' }
    : await fetchOfficialFeed('updates', portalOnly ? search : upstream ? '?' + new URLSearchParams({ cursor: upstream }) : '');
  if (result.status !== 200) return result;
  const parsed = JSON.parse(result.body);
  const data = Array.isArray(parsed) ? { items: parsed } : parsed;
  data.items = data.items.map(classifyPortal);
  if (portalOnly) return { ...result, body: JSON.stringify(Array.isArray(parsed) ? data.items : data) };
  // Send only the available filters until a reader requests the full directory.
  if (!cursor) {
    const replaced = new Set(data.items.map((item: RawFeedItem) => item?.id).filter(Boolean));
    data.frequent = [...frequentFilters([...notices, ...indexed.filter(item => !replaced.has(item.id)), ...data.items])];
  }
  const end = offset + pageSize;
  const extras = additional(data.items, notices.slice(offset, end));
  data.items.push(...extras);
  if (end < notices.length) data.nextCursor = 'dept:' + end + ':' + (data.nextCursor ?? '');
  return { ...result, body: JSON.stringify(data) };
}

export async function searchNews(search: string): Promise<ProxyResponse> {
  const result = await fetchSearchFeed(search);
  if (result.status !== 200) return result;
  const query = new URLSearchParams(search).get('q')!.trim().toLowerCase();
  const matches = notices.filter(row =>
    (row.title + ' ' + row.author?.department).toLowerCase().includes(query));
  const data = JSON.parse(result.body);
  data.updates = data.updates.map(classifyPortal);
  data.updates.push(...additional(data.updates, matches));
  return { ...result, body: JSON.stringify(data) };
}
