const SOURCE = 'https://nepal.gov.np';
const SHARESANSAR = 'https://www.sharesansar.com';

export interface ProxyResponse {
  status: number;
  contentType: string;
  body: string;
  noStore?: boolean;
}

export type OfficialFeed = 'updates' | 'loksewa';

const pending = new Map<string, Promise<ProxyResponse>>();

// Share only work in progress on this server instance. HTTP caches own freshness.
function coalesce(url: string, load: () => Promise<ProxyResponse>) {
  const existing = pending.get(url);
  if (existing) return existing;
  const task = load().finally(() => pending.delete(url));
  pending.set(url, task);
  return task;
}

function restrictStorage(response: Response) {
  return /\b(no-store|no-cache|private)\b/i.test(response.headers.get('cache-control') ?? '');
}

export function setFeedCacheHeaders(
  response: { setHeader(name: string, value: string): void },
  result: ProxyResponse,
) {
  if (result.status !== 200 || result.noStore) {
    response.setHeader('Cache-Control', 'no-store');
    return;
  }
  response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  // Revalidate at the edge within the existing five-minute freshness window.
  response.setHeader('Vercel-CDN-Cache-Control', 'public, max-age=240, stale-while-revalidate=60');
}

export function fetchOfficialFeed(path: OfficialFeed, search = ''): Promise<ProxyResponse> {
  const url = new URL('/api/' + path, SOURCE);
  const params = new URLSearchParams(search);
  for (const field of path === 'loksewa' ? ['page'] : ['department', 'cursor', 'limit']) {
    const value = params.get(field);
    if (value) url.searchParams.set(field, value);
  }
  return coalesce(url.href, () => loadOfficialFeed(path, url.href));
}

async function loadOfficialFeed(path: OfficialFeed, url: string): Promise<ProxyResponse> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (path === 'loksewa' && !response.ok) {
    return {
      status: response.status,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: 'The Public Service Commission feed is currently unavailable.' }),
    };
  }
  const body = await response.text();
  if (response.ok) {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error('Invalid official feed');
    }
    if (!Array.isArray(data) && !Array.isArray(data?.items) &&
        !(path === 'loksewa' && Array.isArray(data?.notices))) {
      throw new Error('Invalid official feed');
    }
  }
  const type = response.headers.get('content-type');
  return {
    status: response.status,
    contentType: type?.startsWith('application/json') ? type : 'application/json',
    body,
    noStore: restrictStorage(response),
  };
}

export function fetchIpoFeed(search = ''): Promise<ProxyResponse> {
  const requestUrl = new URL('/category/ipo-fpo-news', SHARESANSAR);
  const incomingParams = new URLSearchParams(search);
  const cursor = incomingParams.get('cursor');
  if (cursor) requestUrl.searchParams.set('cursor', cursor);
  return coalesce(requestUrl.href, () => loadIpoFeed(requestUrl));
}

async function loadIpoFeed(requestUrl: URL): Promise<ProxyResponse> {
  const response = await fetch(requestUrl, {
    headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; NepalUpdates/1.0)' },
    signal: AbortSignal.timeout(15_000),
  });
  const html = await response.text();
  if (!response.ok) return { status: response.status, contentType: 'application/json', body: JSON.stringify({ error: `Sharesansar returned ${response.status}` }) };

  const decoded = (value = '') => value
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const items: Array<{ id: string; title: string; content: string; publishedDate: string; url: string; source: string }> = [];
  const seenUrls = new Set<string>();
  const articlePattern = /<div\b[^>]*class=["'][^"']*\bfeatured-news-list\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<div class=["']clearfix["']><\/div>/gi;
  let match;
  while ((match = articlePattern.exec(html))) {
    const block = match[1];
    const anchor = block.match(/<a\b[^>]*href=["']([^"']*\/newsdetail\/[^"']+)["'][^>]*title=["']([^"']+)["']/i);
    const title = decoded(anchor?.[2] || block.match(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i)?.[1] || '');
    if (!anchor || !title) continue;
    const url = new URL(anchor[1], SHARESANSAR).href;
    if (new URL(url).origin !== SHARESANSAR || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const dateMatch = block.match(/(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4}/);
    items.push({ id: url, title, content: '', publishedDate: dateMatch?.[0] || '', url, source: 'Sharesansar' });
    if (items.length >= 30) break;
  }
  const nextLink = html.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*rel=["']next["'][^>]*>\s*Next/i)
    || html.match(/<a\b[^>]*rel=["']next["'][^>]*href=["']([^"']+)["'][^>]*>/i);
  const nextUrl = nextLink ? new URL(nextLink[1], requestUrl) : null;
  const nextCursor = nextUrl?.searchParams.get('cursor') || null;
  if (!items.length && !requestUrl.search && !/\bno news\b/i.test(html)) {
    throw new Error('Unrecognized IPO feed');
  }
  return {
    status: 200, contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ items, nextCursor }),
    noStore: !items.length || restrictStorage(response),
  };
}
