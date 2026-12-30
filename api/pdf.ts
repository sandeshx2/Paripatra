import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { governmentCdn, isReportFile, origins } from '../server/report-sources.js';
import notices from '../data/department-news.json' with { type: 'json' };
import { documentUrl, isNoticeDocument } from '../src/document-url.js';
import cehrd from '../data/reports/cehrd.json' with { type: 'json' };
import customs from '../data/reports/customs.json' with { type: 'json' };
import dnpwc from '../data/reports/dnpwc.json' with { type: 'json' };
import doenv from '../data/reports/doenv.json' with { type: 'json' };
import dofe from '../data/reports/dofe.json' with { type: 'json' };
import dohs from '../data/reports/dohs.json' with { type: 'json' };
import doli from '../data/reports/doli.json' with { type: 'json' };
import dolma from '../data/reports/dolma.json' with { type: 'json' };
import dotm from '../data/reports/dotm.json' with { type: 'json' };
import dwri from '../data/reports/dwri.json' with { type: 'json' };
import fcgo from '../data/reports/fcgo.json' with { type: 'json' };
import ird from '../data/reports/ird.json' with { type: 'json' };
import moald from '../data/reports/moald.json' with { type: 'json' };
import mocit from '../data/reports/mocit.json' with { type: 'json' };
import mod from '../data/reports/mod.json' with { type: 'json' };
import moest from '../data/reports/moest.json' with { type: 'json' };
import moewri from '../data/reports/moewri.json' with { type: 'json' };
import mofa from '../data/reports/mofa.json' with { type: 'json' };
import mohp from '../data/reports/mohp.json' with { type: 'json' };
import moics from '../data/reports/moics.json' with { type: 'json' };
import mopit from '../data/reports/mopit.json' with { type: 'json' };
import mowcsc from '../data/reports/mowcsc.json' with { type: 'json' };
import opmcm from '../data/reports/opmcm.json' with { type: 'json' };
import tourism from '../data/reports/tourism.json' with { type: 'json' };
import wecs from '../data/reports/wecs.json' with { type: 'json' };
import npc from '../data/reports/npc.json' with { type: 'json' };
import nso from '../data/reports/nso.json' with { type: 'json' };
import mof from '../data/reports/mof.json' with { type: 'json' };
import nrb from '../data/reports/nrb.json' with { type: 'json' };
import oag from '../data/reports/oag.json' with { type: 'json' };

export { documentUrl };

// Only published notice URLs and report IDs can select a CDN document.
const noticeUrls = new Set((notices as { documents?: { path: string }[] }[])
  .flatMap(row => row.documents ?? []).map(file => file.path).filter(isNoticeDocument));
const bank = origins.nrb;
const reportUrls = new Map([
  cehrd, customs, dnpwc, doenv, dofe, dohs, doli, dolma, dotm, dwri,
  fcgo, ird, moald, mocit, mod, moest, moewri, mofa, mohp, moics,
  mopit, mowcsc, opmcm, tourism, wecs, npc, nso, mof, nrb, oag,
].flat()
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

function applyCacheHeaders(upstream: Response, response: Headers) {
  // Reopens can reuse a verified scan in this browser, never a shared cache.
  const policy = upstream.headers.get('cache-control') ?? '';
  if (/\b(?:no-cache|no-store)\b/i.test(policy)) return;
  const maxAge = Number(policy.match(/\bmax-age=(\d+)/i)?.[1] ?? 300);
  const ttl = Math.min(300, maxAge - Number(upstream.headers.get('age')));
  if (ttl > 0) response.set('Cache-Control', `private, max-age=${ttl}, must-revalidate`);
  const etag = upstream.headers.get('etag');
  if (etag) response.set('ETag', etag);
  const lastModified = upstream.headers.get('last-modified');
  if (lastModified) response.set('Last-Modified', lastModified);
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

export async function pdfResponse(request: Pick<IncomingMessage, 'url' | 'method' | 'headers'>, signal: AbortSignal) {
  const response = new Headers();
  const params = new URL(request.url || '/', 'http://localhost').searchParams;
  const file = params.get('file') ?? '';
  const report = reportUrls.get(file);
  const url = report ?? (noticeUrls.has(file) ? file : documentUrl(file));
  response.set('Cache-Control', 'no-store');
  if (request.method !== 'GET' || !url) {
    return new Response(null, { status: 400, headers: response });
  }

  const conditionalHeaders = getConditionalHeaders(request.headers);
  const hasConditional = Object.keys(conditionalHeaders).length > 0;
  try {
    const upstream = await fetchDocument(
      url,
      AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      conditionalHeaders,
    );
    if (upstream.status === 304) {
      await upstream.body?.cancel();
      if (!hasConditional) throw new Error('Unexpected not modified');
      applyCacheHeaders(upstream, response);
      return new Response(null, { status: 304, headers: response });
    }
    const limit = report ? 128 * 1024 * 1024 : maxBytes;
    if (upstream.status !== 200 || !upstream.body) {
      await upstream.body?.cancel();
      throw new Error('Document unavailable');
    }
    if (Number(upstream.headers.get('content-length')) > limit) {
      await upstream.body.cancel();
      return new Response(null, { status: 413, headers: response });
    }
    // Stream large scans without buffering a copy in the serverless function.
    const reader = upstream.body.getReader();
    let prefix = Buffer.alloc(0);
    while (prefix.length < 5) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Empty PDF');
      if (prefix.length + chunk.value.length > limit) {
        await reader.cancel();
        return new Response(null, { status: 413, headers: response });
      }
      prefix = Buffer.concat([prefix, chunk.value]);
    }
    if (prefix.toString('latin1', 0, 5) !== '%PDF-') {
      await reader.cancel();
      throw new Error('Invalid PDF');
    }

    let size = prefix.length;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(prefix); },
      async pull(controller) {
        const chunk = await reader.read();
        if (chunk.done) return controller.close();
        size += chunk.value.length;
        if (size > limit) {
          await reader.cancel();
          throw new Error('PDF too large');
        }
        controller.enqueue(chunk.value);
      },
      cancel(reason) { return reader.cancel(reason); },
    });
    applyCacheHeaders(upstream, response);
    response.set('Content-Type', 'application/pdf');
    response.set('X-Content-Type-Options', 'nosniff');
    const disposition = params.has('inline') ? 'inline' : 'attachment';
    const name = report ? file + '.pdf' : file.startsWith('/site_uploads/') ? file.split('/').pop() : 'notice.pdf';
    response.set('Content-Disposition', `${disposition}; filename="${name}"`);
    return new Response(body, { headers: response });
  } catch {
    return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Local Vite middleware uses the same streaming response as Workers.
export default async function pdf(request: IncomingMessage, response: ServerResponse) {
  const controller = new AbortController();
  response.once('close', () => controller.abort());
  try {
    const result = await pdfResponse(request, controller.signal);
    result.headers.forEach((value, key) => response.setHeader(key, value));
    response.statusCode = result.status;
    if (result.body) await pipeline(result.body, response);
    else response.end();
  } catch {
    if (!response.headersSent && !response.destroyed) response.writeHead(502).end();
    else response.destroy();
  } finally {
    controller.abort();
  }
}
