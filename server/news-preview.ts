import { fetchOfficialFeed } from './proxy.ts';
import type { RawFeedItem } from '../src/types';

export interface Headline {
  title: string;
  publisher: string;
  date: string;
  url: string;
}

export type NewsPreviews = Record<'home' | 'tender' | 'loksewa', Headline[]>;

// Sources with day-only dates use the Nepal publication day. On ties preserve
// the publisher's ordering, including the portal's newest-first timestamps.
export function latestHeadlines(rows: Headline[]) {
  const seen = new Set<string>();
  return rows.filter(row => {
    const url = URL.parse(row.url);
    return url?.protocol === 'https:' && !url.username && !url.password &&
      row.title?.trim() && row.publisher?.trim() &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(Date.parse(row.date)) &&
      new Date(row.date).toISOString().startsWith(row.date);
  }).sort((a, b) => b.date.localeCompare(a.date)).filter(row => {
    if (seen.has(row.url)) return false;
    seen.add(row.url);
    return true;
  }).slice(0, 10);
}

function postedTime(item: RawFeedItem) {
  return Date.parse(item?.publishedDate || item?.createdAt || '');
}

// Store only the public headline fields. Exclude comments, profiles, reactions
// and other upstream metadata from both the repository and the HTML.
export function headline(item: RawFeedItem, psc: boolean): Headline[] {
  if (!item || (item.status && item.status !== 'APPROVED')) return [];
  const title = item.title || item.titleEn;
  const posted = postedTime(item);
  if (typeof title !== 'string' || !title.trim() || !Number.isFinite(posted)) return [];
  // Nepal is UTC+05:45. Keep midnight PSC announcements on their local day.
  const date = new Date(posted + 20_700_000).toISOString().slice(0, 10);
  if (psc) {
    const url = URL.parse(item.fileUrl ?? '');
    if (url?.origin !== 'https://psc.gov.np' || !url.pathname.startsWith('/site_uploads/')) return [];
    return [{ title, date, publisher: 'Public Service Commission', url: url.href }];
  }
  if (typeof item.id !== 'string' || !/^[\w-]+$/.test(item.id)) return [];
  const publisher = item.author?.department || 'Government of Nepal';
  return [{ title, date, publisher, url: 'https://nepal.gov.np/updates/' + item.id }];
}

export async function collectPreviews(previous: NewsPreviews): Promise<NewsPreviews> {
  async function collect(key: keyof NewsPreviews) {
    const psc = key === 'loksewa';
    try {
      for (let attempt = 0; ; attempt += 1) {
        const result = await fetchOfficialFeed(psc ? 'loksewa' : 'updates', key === 'tender' ? '?department=Tender' : '');
        if (result.status !== 200) throw Error('HTTP ' + result.status);
        if (result.noStore) return [];
        const data = JSON.parse(result.body);
        const rows: RawFeedItem[] = Array.isArray(data) ? data : data.items ?? data.notices;
        if (!Array.isArray(rows)) throw Error('Invalid news preview feed');
        // Sort before reducing precise timestamps to calendar days.
        rows.sort((a, b) => postedTime(b) - postedTime(a));
        const headlines = latestHeadlines(rows.flatMap(item => headline(item, psc)));
        if (headlines.length) return headlines;
        if (attempt >= 1) throw Error('Empty news preview');
      }
    } catch (error) {
      console.warn('Keeping previous news preview', key, error);
      return previous[key];
    }
  }
  const [home, tender, loksewa] = await Promise.all([collect('home'), collect('tender'), collect('loksewa')]);
  return { home, tender, loksewa };
}
