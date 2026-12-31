const SOURCE = 'https://nepal.gov.np';
const SHARESANSAR = 'https://www.sharesansar.com';

export interface ProxyResponse {
  status: number;
  contentType: string;
  body: string;
  noStore?: boolean;
  fallback?: boolean;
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
    if (result.status === 200 && result.fallback) {
      response.setHeader('X-Paripatra-Fallback', '1');
    }
    return;
  }
  response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  // Revalidate at the edge within the existing five-minute freshness window.
  response.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=240, stale-while-revalidate=60');
}

export function fetchOfficialFeed(path: OfficialFeed, search = ''): Promise<ProxyResponse> {
  const url = new URL('/api/' + path, SOURCE);
  const params = new URLSearchParams(search);
  for (const field of path === 'loksewa' ? ['page'] : ['department', 'cursor', 'limit']) {
    const value = params.get(field) || (path === 'loksewa' ? '1' : null);
    if (value) url.searchParams.set(field, value);
  }
  return coalesce(url.href, () => loadOfficialFeed(path, url.href));
}

async function loadOfficialJson(
  url: string,
  errorMessage: string,
  isValid: (data: unknown) => boolean,
  onError?: (status: number) => ProxyResponse | undefined,
): Promise<ProxyResponse> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const mapped = onError?.(response.status);
    if (mapped) {
      await response.body?.cancel().catch(() => {});
      return mapped;
    }
  }
  const body = await response.text();
  if (response.ok) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error(errorMessage);
    }
    if (!isValid(data)) {
      throw new Error(errorMessage);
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

async function loadOfficialFeed(path: OfficialFeed, url: string): Promise<ProxyResponse> {
  const result = await loadOfficialJson(
    url,
    'Invalid official feed',
    (data) =>
      Array.isArray(data) ||
      Array.isArray((data as { items?: unknown } | null)?.items) ||
      (path === 'loksewa' && Array.isArray((data as { notices?: unknown } | null)?.notices)),
    path === 'loksewa'
      ? (status) => ({
          status,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ error: 'The Public Service Commission feed is currently unavailable.' }),
        })
      : undefined,
  );
  if (path === 'updates' && result.status === 200 && !result.noStore) {
    seedSearchDetailCache(result.body);
  }
  return result;
}

const MAX_SEARCH_QUERY_LENGTH = 200;
const SEARCH_DETAIL_CONCURRENCY = 8;
const SEARCH_DETAIL_MAX_REQUESTS = 20;
const SEARCH_DETAIL_TIMEOUT_MS = 4_000;
const SEARCH_DETAIL_CACHE_MAX_ENTRIES = 500;
const SEARCH_DETAIL_CACHE_TTL_MS = 15 * 60 * 1000;
const SAFE_UPDATE_ID = /^[A-Za-z0-9_-]+$/;

interface SearchHitPayload {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  publishedDate?: unknown;
  createdAt?: unknown;
  [key: string]: unknown;
}

interface SearchHitDates {
  publishedDate?: string;
  createdAt?: string;
}

interface SearchDetailResult {
  dates: SearchHitDates;
  noStore: boolean;
}

interface CachedDetail {
  dates: SearchHitDates;
  expiresAt: number;
}

interface DetailRequestOwner {
  readonly signal: AbortSignal;
  retain(): () => void;
  dispose(): void;
}

interface PendingDetail {
  promise: Promise<SearchDetailResult | null>;
  owner: DetailRequestOwner;
}

const detailCache = new Map<string, CachedDetail>();
const pendingDetails = new Map<string, PendingDetail>();

function getCachedSearchHitDates(id: string): SearchHitDates | null {
  const entry = detailCache.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    detailCache.delete(id);
    return null;
  }
  // Refresh insertion order for simple LRU eviction.
  detailCache.delete(id);
  detailCache.set(id, entry);
  return entry.dates;
}

function setCachedSearchHitDates(id: string, dates: SearchHitDates) {
  if (detailCache.has(id)) {
    detailCache.delete(id);
  } else if (detailCache.size >= SEARCH_DETAIL_CACHE_MAX_ENTRIES) {
    const oldestKey = detailCache.keys().next().value;
    if (oldestKey !== undefined) detailCache.delete(oldestKey);
  }
  detailCache.set(id, {
    dates,
    expiresAt: Date.now() + SEARCH_DETAIL_CACHE_TTL_MS,
  });
}

export function clearSearchDetailCache() {
  detailCache.clear();
  pendingDetails.clear();
}

function seedSearchDetailCache(body: string) {
  try {
    const parsed = JSON.parse(body) as SearchHitPayload[] | { items?: SearchHitPayload[] };
    const items = Array.isArray(parsed) ? parsed : parsed?.items;
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !SAFE_UPDATE_ID.test(item.id)) {
        continue;
      }
      const dates: SearchHitDates = {};
      if (typeof item.publishedDate === 'string' && item.publishedDate) dates.publishedDate = item.publishedDate;
      if (typeof item.createdAt === 'string' && item.createdAt) dates.createdAt = item.createdAt;
      if (dates.publishedDate || dates.createdAt) setCachedSearchHitDates(item.id, dates);
    }
  } catch {
    // Feed validation already succeeded; never fail the feed response on cache seeding.
  }
}

function createDetailRequestOwner(deadline: AbortSignal): DetailRequestOwner {
  const controller = new AbortController();
  let holds = 0;
  const abortIfIdle = () => {
    if (deadline.aborted && holds === 0 && !controller.signal.aborted) {
      controller.abort(deadline.reason);
    }
  };
  deadline.addEventListener('abort', abortIfIdle, { once: true });
  return {
    signal: controller.signal,
    retain() {
      let released = false;
      holds += 1;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        abortIfIdle();
      };
    },
    dispose() {
      if (!deadline.aborted && holds === 0) {
        deadline.removeEventListener('abort', abortIfIdle);
      }
    },
  };
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve(null);
      },
    );
  });
}

async function loadSearchHitDates(id: string, signal: AbortSignal): Promise<SearchDetailResult | null> {
  try {
    const response = await fetch(new URL('/api/updates/' + encodeURIComponent(id), SOURCE), {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const detail = (await response.json()) as { publishedDate?: unknown; createdAt?: unknown } | null;
    if (!detail || typeof detail !== 'object') return null;
    const dates: SearchHitDates = {};
    if (typeof detail.publishedDate === 'string' && detail.publishedDate) {
      dates.publishedDate = detail.publishedDate;
    }
    if (typeof detail.createdAt === 'string' && detail.createdAt) {
      dates.createdAt = detail.createdAt;
    }
    return dates.publishedDate || dates.createdAt ? { dates, noStore: restrictStorage(response) } : null;
  } catch {
    return null;
  }
}

async function fetchSearchHitDates(
  id: string,
  owner: DetailRequestOwner,
  deadline: AbortSignal,
): Promise<SearchDetailResult | null> {
  if (!SAFE_UPDATE_ID.test(id)) return null;
  const cached = getCachedSearchHitDates(id);
  if (cached) return { dates: cached, noStore: false };

  const existing = pendingDetails.get(id);
  if (existing && !existing.owner.signal.aborted) {
    const release = existing.owner.retain();
    try {
      return await raceWithAbort(existing.promise, deadline);
    } finally {
      release();
    }
  }

  const release = owner.retain();
  const task = loadSearchHitDates(id, owner.signal)
    .then((result) => {
      if (result && !result.noStore) {
        setCachedSearchHitDates(id, result.dates);
      }
      return result;
    })
    .finally(() => {
      if (pendingDetails.get(id)?.promise === task) {
        pendingDetails.delete(id);
      }
    });
  pendingDetails.set(id, { promise: task, owner });
  try {
    return await raceWithAbort(task, deadline);
  } finally {
    release();
  }
}

// nepal.gov.np /api/search omits timestamps, so enrich each hit from cached
// updates or /api/updates/:id with deduplication, a hard subrequest cap (to
// stay under Cloudflare Workers' 50-subrequest limit), and bounded concurrency.
async function enrichSearchHits(body: string): Promise<{ body: string; noStore: boolean }> {
  const data = JSON.parse(body) as { updates: SearchHitPayload[]; [key: string]: unknown };
  const updates = [...data.updates];
  const uncachedById = new Map<string, number[]>();
  for (let idx = 0; idx < updates.length; idx += 1) {
    const item = updates[idx];
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !SAFE_UPDATE_ID.test(item.id) || item.publishedDate || item.createdAt) {
      continue;
    }
    const cached = getCachedSearchHitDates(item.id);
    if (cached) {
      updates[idx] = { ...item, ...cached };
      continue;
    }
    const group = uncachedById.get(item.id);
    if (group) group.push(idx);
    else uncachedById.set(item.id, [idx]);
  }
  if (!uncachedById.size) {
    return { body: JSON.stringify({ ...data, updates }), noStore: false };
  }

  const allIds = [...uncachedById.keys()];
  const ids = allIds.slice(0, SEARCH_DETAIL_MAX_REQUESTS);
  let noStore = allIds.length > ids.length;
  let next = 0;
  // Share one deadline across batches so slow details cannot consume the client timeout.
  const deadline = AbortSignal.timeout(SEARCH_DETAIL_TIMEOUT_MS);
  const owner = createDetailRequestOwner(deadline);
  const workers = Array.from({ length: Math.min(SEARCH_DETAIL_CONCURRENCY, ids.length) }, async () => {
    while (!deadline.aborted && next < ids.length) {
      const id = ids[next++];
      const detail = await fetchSearchHitDates(id, owner, deadline);
      if (detail) {
        for (const idx of uncachedById.get(id)!) {
          updates[idx] = { ...updates[idx], ...detail.dates };
        }
        noStore ||= detail.noStore;
      } else {
        noStore = true;
      }
    }
  });
  try {
    await Promise.all(workers);
  } finally {
    owner.dispose();
  }
  return {
    body: JSON.stringify({ ...data, updates }),
    noStore: noStore || next < ids.length,
  };
}

export function fetchSearchFeed(search = ''): Promise<ProxyResponse> {
  const incomingParams = new URLSearchParams(search);
  const query = incomingParams.get('q')?.trim() ?? '';
  if (!query) {
    return Promise.resolve({
      status: 400,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: 'A search query (?q=) is required.' }),
      noStore: true,
    });
  }
  if (query.length > MAX_SEARCH_QUERY_LENGTH) {
    return Promise.resolve({
      status: 400,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer.` }),
      noStore: true,
    });
  }
  const requestUrl = new URL('/api/search', SOURCE);
  requestUrl.searchParams.set('q', query);
  return coalesce(requestUrl.href, async () => {
    const result = await loadOfficialJson(
      requestUrl.href,
      'Invalid official search',
      (data) => Boolean(data) && Array.isArray((data as { updates?: unknown }).updates),
    );
    if (result.status !== 200) return result;
    const { body, noStore } = await enrichSearchHits(result.body);
    return {
      ...result,
      body,
      noStore: result.noStore || noStore,
    };
  });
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
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status, contentType: 'application/json', body: JSON.stringify({ error: `Sharesansar returned ${response.status}` }) };
  }
  const html = await response.text();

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
