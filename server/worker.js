import { cachedFeed } from './edge-cache.js';
import config from './routes.json' with { type: 'json' };
import { htmlAssets } from './worker-assets.ts';
import updates from '../api/updates.ts';
import loksewa from '../api/loksewa.ts';
import search from '../api/search.ts';
import ipo from '../api/ipo.ts';
import { pdfResponse } from '../api/pdf.ts';

const feeds = new Map(Object.entries({ updates, loksewa, search, ipo }));
async function apiResponse(request, path) {
  const req = { url: request.url, method: request.method, headers: Object.fromEntries(request.headers) };
  if (path === '/api/pdf') return pdfResponse(req, request.signal);
  const handler = feeds.get(path.slice(5));
  if (!handler) return new Response(null, { status: 404 });
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  const headers = new Headers();
  let status = 200;
  let body;
  await handler(req, {
    setHeader: (key, value) => headers.set(key, value),
    status(code) { status = code; return this; },
    send(value) { body = value; },
    json(value) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(value); },
  });
  return new Response(body, { status, headers });
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const api = path.startsWith('/api/');
  let result;
  if (api) {
    result = await cachedFeed({ request, waitUntil: task => ctx.waitUntil(task) }, url, path, () => apiResponse(request, path));
  } else if (path === '/') {
    url.pathname = config.redirects[0].destination;
    result = Response.redirect(url, 307);
  } else {
    const rule = config.rewrites.find(r => r.source === path &&
      (!r.has || r.has.every(h => url.searchParams.get(h.key) === h.value)));
    url.pathname = rule?.destination ?? path;
    result = await env.ASSETS.fetch(new Request(url, request));
  }
  const response = new Response(result.body, result);
  if (htmlAssets.has(url.pathname)) response.headers.set('Cache-Control', config.htmlCacheControl);
  if (path === '/api/search') {
    // Searches may be saved by the reader's offline worker, never by a shared cache.
    response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
    response.headers.set('CDN-Cache-Control', 'no-store');
  }
  for (const rule of config.headers) {
    if (rule.source === '/(.*)' || rule.source === path || (api && rule.source === '/api/(.*)')) {
      for (const {key, value} of rule.headers) response.headers.set(key, value);
    }
  }
  return response;
}

export default { fetch: handle };
