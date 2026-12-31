// Only public feeds participate. Keep search terms and private PDFs out of shared storage.
const fields = new Map([
  ['/api/updates', ['cursor', 'department', 'limit', 'topic']],
  ['/api/loksewa', ['page']],
  ['/api/ipo', ['cursor']],
]);

function cacheKey(url, path) {
  const key = new URL(path, url.origin);
  for (const field of fields.get(path)) {
    const value = url.searchParams.get(field);
    if (value) key.searchParams.set(field, value);
  }
  return new Request(key);
}

export async function cachedFeed(context, url, path, load) {
  const { request } = context;
  const cache = globalThis.caches?.default;
  if (!cache || !fields.has(path) || request.method !== 'GET' ||
      request.headers.has('Authorization') || /no-store/i.test(request.headers.get('Cache-Control') ?? '')) {
    return load();
  }

  const key = cacheKey(url, path);
  const refresh = /no-cache|max-age=0/i.test(request.headers.get('Cache-Control') ?? '');
  const cached = refresh ? null : await cache.match(key).catch(() => null);

  async function store(response) {
    const policy = response.headers.get('Cache-Control') ?? '';
    if (response.status !== 200) return;
    if (!policy.startsWith('public,') || /no-store|private|no-cache/i.test(policy) || response.headers.has('Set-Cookie')) {
      // A temporary topic fallback cannot replace the public copy, and it
      // does not revoke permission to keep the older edge entry.
      if (path === '/api/updates' && url.searchParams.has('topic') &&
          response.headers.get('X-Paripatra-Fallback') === '1' &&
          !response.headers.has('Set-Cookie')) {
        return;
      }
      await cache.delete(key);
      return;
    }
    const copy = response.clone();
    copy.headers.delete('Cloudflare-CDN-Cache-Control');
    copy.headers.set('X-Feed-Stored', String(Date.now()));
    await cache.put(key, copy);
  }

  if (cached) {
    const age = Math.max(0, Math.floor((Date.now() - Number(cached.headers.get('X-Feed-Stored'))) / 1000));
    if (age < 300) {
      // Cache API has no native stale-while-revalidate support.
      if (age >= 240) context.waitUntil(load().then(store).catch(() => {}));
      const response = new Response(cached.body, cached);
      response.headers.delete('X-Feed-Stored');
      response.headers.set('Age', String(age));
      response.headers.set('X-Feed-Cache', 'HIT');
      return response;
    }
  }

  const response = await load();
  context.waitUntil(store(response).catch(() => {}));
  response.headers.set('X-Feed-Cache', 'MISS');
  return response;
}
