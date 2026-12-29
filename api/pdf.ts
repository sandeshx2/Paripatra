import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { governmentCdn, isReportFile, origins } from '../server/report-sources.js';
import { documentUrl } from '../src/document-url.js';
import nrb from '../data/reports/nrb.json' with { type: 'json' };
import mof from '../data/reports/mof.json' with { type: 'json' };
import nso from '../data/reports/nso.json' with { type: 'json' };

export { documentUrl };

// Only IDs from the published snapshots can select a report upstream.
const bank = origins.nrb;
const reportUrls = new Map([...nrb, ...mof, ...nso]
  .filter(r => isReportFile(r.source, r.fileUrl))
  .map(r => [r.id, r.fileUrl]));

const nrbRedirectTtlMs = 3_600_000;
const maxNrbRedirects = 64;
const nrbRedirects = new Map<string, { targetUrl: string; expiresAt: number }>();

function getCachedNrbRedirect(url: string): string | undefined {
  const entry = nrbRedirects.get(url);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    nrbRedirects.delete(url);
    return undefined;
  }
  nrbRedirects.delete(url);
  nrbRedirects.set(url, entry);
  return entry.targetUrl;
}

function setCachedNrbRedirect(url: string, targetUrl: string) {
  const now = Date.now();
  for (const [key, entry] of nrbRedirects) {
    if (entry.expiresAt <= now) nrbRedirects.delete(key);
  }
  nrbRedirects.delete(url);
  if (nrbRedirects.size >= maxNrbRedirects) {
    const oldest = nrbRedirects.keys().next().value;
    if (oldest !== undefined) nrbRedirects.delete(oldest);
  }
  nrbRedirects.set(url, { targetUrl, expiresAt: now + nrbRedirectTtlMs });
}

function getConditionalHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const conditional: Record<string, string> = {};
  const ifNoneMatch = headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim()) {
    conditional['If-None-Match'] = ifNoneMatch.trim();
  }
  const ifModifiedSince = headers['if-modified-since'];
  if (typeof ifModifiedSince === 'string' && ifModifiedSince.trim()) {
    conditional['If-Modified-Since'] = ifModifiedSince.trim();
  }
  return conditional;
}

function applyCacheHeaders(upstream: Response, response: ServerResponse) {
  // Reopens can reuse a verified scan in this browser, never a shared cache.
  const policy = upstream.headers.get('cache-control') ?? '';
  if (/\b(?:no-cache|no-store)\b/i.test(policy)) return;
  const maxAge = Number(policy.match(/\bmax-age=(\d+)/i)?.[1] ?? 300);
  const ttl = Math.min(300, maxAge - Number(upstream.headers.get('age')));
  if (ttl > 0) response.setHeader('Cache-Control', `private, max-age=${ttl}, must-revalidate`);
  const etag = upstream.headers.get('etag');
  if (etag) response.setHeader('ETag', etag);
  const lastModified = upstream.headers.get('last-modified');
  if (lastModified) response.setHeader('Last-Modified', lastModified);
}

async function fetchDocument(
  url: string,
  signal: AbortSignal,
  conditionalHeaders: Record<string, string>,
) {
  const hasConditional = Object.keys(conditionalHeaders).length > 0;
  const pdfOptions: RequestInit = hasConditional
    ? { redirect: 'error', signal, headers: conditionalHeaders }
    : { redirect: 'error', signal };
  const { origin } = new URL(url);
  if (origin !== bank) {
    // The government CDN occasionally resets a connection before sending headers.
    try {
      return await fetch(url, pdfOptions);
    } catch (error) {
      if (origin !== governmentCdn || signal.aborted) throw error;
      return fetch(url, pdfOptions);
    }
  }

  // Reuse a verified PDF destination when warm; evict and re-resolve once if stale.
  const cached = getCachedNrbRedirect(url);
  if (cached) {
    try {
      const cachedResult = await fetch(cached, pdfOptions);
      if (cachedResult.status === 200 || (hasConditional && cachedResult.status === 304)) {
        return cachedResult;
      }
      await cachedResult.body?.cancel();
      nrbRedirects.delete(url);
    } catch (error) {
      if (signal.aborted) throw error;
      nrbRedirects.delete(url);
    }
  }

  // NRB attachment pages redirect once to the bank's own PDF archive.
  const result = await fetch(url, { redirect: 'manual', signal });
  const location = result.headers.get('location');
  if (!location || result.status < 300 || result.status >= 400) return result;
  await result.body?.cancel();
  const target = new URL(location, url);
  if (!isReportFile('nrb', target.href) || !target.pathname.toLowerCase().endsWith('.pdf')) {
    throw Error('Unexpected attachment destination');
  }
  const pdfResult = await fetch(target.href, pdfOptions);
  if (pdfResult.status === 200 || (hasConditional && pdfResult.status === 304)) {
    setCachedNrbRedirect(url, target.href);
  }
  return pdfResult;
}

const maxBytes = 32 * 1024 * 1024;

export default async function pdf(request: IncomingMessage, response: ServerResponse) {
  const params = new URL(request.url || '/', 'http://localhost').searchParams;
  const file = params.get('file') ?? '';
  const report = reportUrls.get(file);
  const url = report ?? documentUrl(file);
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET' || !url) {
    response.writeHead(400).end();
    return;
  }

  const conditionalHeaders = getConditionalHeaders(request.headers);
  const hasConditional = Object.keys(conditionalHeaders).length > 0;
  const controller = new AbortController();
  response.once('close', () => controller.abort());
  try {
    const upstream = await fetchDocument(
      url,
      AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
      conditionalHeaders,
    );
    if (upstream.status === 304) {
      await upstream.body?.cancel();
      if (!hasConditional) throw new Error('Unexpected not modified');
      applyCacheHeaders(upstream, response);
      response.writeHead(304).end();
      return;
    }
    const limit = report ? 128 * 1024 * 1024 : maxBytes;
    if (upstream.status !== 200 || !upstream.body) {
      await upstream.body?.cancel();
      throw new Error('Document unavailable');
    }
    if (Number(upstream.headers.get('content-length')) > limit) {
      await upstream.body.cancel();
      response.writeHead(413).end();
      return;
    }
    // Stream large scans without buffering a copy in the serverless function.
    const reader = upstream.body.getReader();
    let prefix = Buffer.alloc(0);
    while (prefix.length < 5) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Empty PDF');
      if (prefix.length + chunk.value.length > limit) {
        await reader.cancel();
        response.writeHead(413).end();
        return;
      }
      prefix = Buffer.concat([prefix, chunk.value]);
    }
    if (prefix.toString('latin1', 0, 5) !== '%PDF-') {
      await reader.cancel();
      throw new Error('Invalid PDF');
    }

    async function* checked() {
      let size = prefix.length;
      yield prefix;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) return;
        size += chunk.value.length;
        if (size > limit) {
          await reader.cancel();
          throw new Error('PDF too large');
        }
        yield chunk.value;
      }
    }
    applyCacheHeaders(upstream, response);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const disposition = params.has('inline') ? 'inline' : 'attachment';
    const name = report ? file + '.pdf' : file.startsWith('/site_uploads/') ? file.split('/').pop() : 'notice.pdf';
    response.setHeader('Content-Disposition', `${disposition}; filename="${name}"`);
    await pipeline(checked(), response);
  } catch {
    if (!response.headersSent && !response.destroyed) response.writeHead(502).end();
    else response.destroy();
  } finally {
    controller.abort();
  }
}
