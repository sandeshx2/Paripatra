import notices from '../data/department-news.json' with { type: 'json' };
import { fetchOfficialFeed, fetchSearchFeed, type ProxyResponse } from './proxy.ts';

const pageSize = 12;
const titleKey = (title: string) => title.normalize().toLowerCase().replace(/[\s\p{P}]+/gu, '');

function additional(rows: { title?: string }[], candidates: typeof notices) {
  const titles = new Set(rows.map(r => titleKey(r.title ?? '')));
  return candidates.filter(row => !titles.has(titleKey(row.title)));
}

// Keep the portal's opaque cursor intact. A null portal cursor means only
// department notices remain. Original cursors and filtered API calls still work.
export async function fetchUpdates(search: string): Promise<ProxyResponse> {
  const params = new URLSearchParams(search);
  const cursor = params.get('cursor');
  if (params.get('department') || params.get('limit') || (cursor && !cursor.startsWith('dept:'))) {
    return fetchOfficialFeed('updates', search);
  }
  const page = cursor?.match(/^dept:(\d+):(.*)$/);
  const offset = page ? Number(page[1]) : 0;
  const upstream = page ? page[2] : null;
  const result = upstream === ''
    ? { status: 200, contentType: 'application/json', body: '{"items":[]}' }
    : await fetchOfficialFeed('updates', upstream ? '?' + new URLSearchParams({ cursor: upstream }) : '');
  if (result.status !== 200) return result;
  const parsed = JSON.parse(result.body);
  const data = Array.isArray(parsed) ? { items: parsed } : parsed;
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
    (row.title + ' ' + row.author.department).toLowerCase().includes(query));
  if (!matches.length) return result;
  const data = JSON.parse(result.body);
  data.updates.push(...additional(data.updates, matches));
  return { ...result, body: JSON.stringify(data) };
}
