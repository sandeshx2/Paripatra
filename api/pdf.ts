import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { documentUrl } from '../src/document-url.js';

export { documentUrl };

const maxBytes = 32 * 1024 * 1024;

export default async function pdf(request: IncomingMessage, response: ServerResponse) {
  const params = new URL(request.url || '/', 'http://localhost').searchParams;
  const file = params.get('file') ?? '';
  const url = documentUrl(file);
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET' || !url) {
    response.writeHead(400).end();
    return;
  }

  const controller = new AbortController();
  response.once('close', () => controller.abort());
  try {
    const upstream = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
    });
    if (upstream.status !== 200 || !upstream.body) throw new Error('Document unavailable');
    if (Number(upstream.headers.get('content-length')) > maxBytes) {
      response.writeHead(413).end();
      return;
    }
    // Stream large scans without buffering a copy in the serverless function.
    const reader = upstream.body.getReader();
    let prefix = Buffer.alloc(0);
    while (prefix.length < 5) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Empty PDF');
      if (prefix.length + chunk.value.length > maxBytes) {
        response.writeHead(413).end();
        return;
      }
      prefix = Buffer.concat([prefix, chunk.value]);
    }
    if (prefix.toString('latin1', 0, 5) !== '%PDF-') throw new Error('Invalid PDF');

    async function* checked() {
      let size = prefix.length;
      yield prefix;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) return;
        size += chunk.value.length;
        if (size > maxBytes) throw new Error('PDF too large');
        yield chunk.value;
      }
    }
    // Reopens can reuse a verified scan in this browser, never a shared cache.
    const policy = upstream.headers.get('cache-control') ?? '';
    if (!/\b(?:no-cache|no-store)\b/i.test(policy)) {
      const maxAge = Number(policy.match(/\bmax-age=(\d+)/i)?.[1] ?? 300);
      const ttl = Math.min(300, maxAge - Number(upstream.headers.get('age')));
      if (ttl > 0) response.setHeader('Cache-Control', `private, max-age=${ttl}, must-revalidate`);
    }
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const disposition = params.has('inline') ? 'inline' : 'attachment';
    const name = file.startsWith('/site_uploads/') ? file.split('/').pop() : 'notice.pdf';
    response.setHeader('Content-Disposition', `${disposition}; filename="${name}"`);
    await pipeline(checked(), response);
  } catch {
    if (!response.headersSent && !response.destroyed) response.writeHead(502).end();
    else response.destroy();
  } finally {
    controller.abort();
  }
}
