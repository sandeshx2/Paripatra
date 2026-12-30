import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import './register-ts.mjs';
import { normalizeFeedItem, officialPdfUrl } from '../src/utils.ts';

const { default: pdf, documentUrl } = await import('../api/pdf.ts');

const { default: bankReports } = await import('../data/reports/nrb.json', { with: { type: 'json' } });
const bankPdfs = bankReports.filter(r => !r.resource && r.fileUrl.startsWith('https://www.nrb.org.np/red/'));

const id = '0a08a4d4-1627-4a18-b4ef-32ff251c12de';
const attachment = '2c76f458-bc04-4fe0-a188-77d662b59df2';
const path = `/api/updates/${id}/attachments/${attachment}`;

test('notices preserve PDF names and IDs alongside other attachments', () => {
  const story = normalizeFeedItem({ id, attachments: [
    { id: attachment, filename: 'Notice.PDF' },
    { id, filename: 'Circular', mimeType: 'application/pdf' },
    { id: 'image', filename: 'photo.jpg' },
    null,
  ] }, 'government', 0);
  assert.equal(story.attachmentsCount, 4);
  assert.deepEqual(story.pdfs, [
    { path, name: 'Notice.PDF' },
    { path: `/api/updates/${id}/attachments/${id}`, name: 'Circular' },
  ]);
  assert.equal(officialPdfUrl(story.pdfs[0]), documentUrl(path));
  assert.equal(documentUrl(path), 'https://nepal.gov.np' + path);
});

test('Loksewa supports official document paths and rejects other hosts', () => {
  const fileUrl = 'https://psc.gov.np/site_uploads/files/Result%201.pdf';
  const story = normalizeFeedItem({ fileUrl }, 'loksewa', 0);
  assert.equal(documentUrl(story.pdfs[0].path), fileUrl);
  assert.equal(officialPdfUrl(story.pdfs[0]), fileUrl);
  assert.equal(story.pdfs[0].name, 'Result 1.pdf');
  assert.equal(normalizeFeedItem({ fileUrl: 'https://example.org/a.pdf' }, 'loksewa', 0).pdfs, undefined);
  for (const invalid of ['https://example.org/doc.pdf', '//example.org', '/site_uploads/../a.pdf',
    '/site_uploads/files/test.html', path + '?other', '/site_uploads/files/%2e%2e/a.pdf']) {
    assert.equal(documentUrl(invalid), null);
  }
});

test('PDF endpoint streams only verified, bounded official files', async t => {
  const fetchLocal = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/pdf?file=`;
  let upstream;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://nepal.gov.np' + path);
    assert.equal(options.redirect, 'error');
    return upstream;
  });
  assert.equal((await fetchLocal(endpoint + 'invalid')).status, 400);
  upstream = new Response('<html>Unavailable</html>');
  const invalid = await fetchLocal(endpoint + path);
  assert.equal(invalid.status, 502);
  assert.equal(invalid.headers.get('cache-control'), 'no-store');
  let cancelled = false;
  upstream = new Response(new ReadableStream({ cancel() { cancelled = true; } }),
    { headers: { 'Content-Length': '50000000' } });
  assert.equal((await fetchLocal(endpoint + path)).status, 413);
  assert.ok(cancelled, 'release the oversized upstream without reading its body');
  upstream = new Response(new ReadableStream({ start(controller) {
    for (const part of ['%P', 'DF-1.7', ' body']) controller.enqueue(Buffer.from(part));
    controller.close();
  } }));
  const response = await fetchLocal(endpoint + path);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'private, max-age=300, must-revalidate');
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  assert.equal(await response.text(), '%PDF-1.7 body');
  upstream = new Response('%PDF-1.7 body', { headers: { 'Cache-Control': 'no-store' } });
  const inline = await fetchLocal(endpoint + path + '&inline');
  assert.match(inline.headers.get('content-disposition'), /^inline;/);
  assert.equal(inline.headers.get('cache-control'), 'no-store');
  assert.equal(await inline.text(), '%PDF-1.7 body');
  upstream = new Response('%PDF-1.7 body', { headers: { 'Cache-Control': 'max-age=90', Age: '20' } });
  const short = await fetchLocal(endpoint + path + '&inline');
  assert.equal(short.headers.get('cache-control'), 'private, max-age=70, must-revalidate');
});

test('unsupported files remain source attachments without a broken preview action', () => {
  const story = normalizeFeedItem({ id, attachments: [
    { id: 'not-an-id', filename: 'Invalid.pdf' },
    { id: attachment, filename: 'Valid.pdf' },
  ] }, 'government', 0);
  assert.equal(story.attachmentsCount, 2);
  assert.deepEqual(story.pdfs, [{ name: 'Valid.pdf', path }]);
  assert.equal(officialPdfUrl({ path: '/site_uploads/../file.pdf' }), undefined);
  for (const suffix of ['a.pdf', 'files/with,comma.pdf', 'files/notice%3F.pdf', 'files/%252e%252e/a.pdf']) {
    const fileUrl = 'https://psc.gov.np/site_uploads/' + suffix;
    const notice = normalizeFeedItem({ fileUrl }, 'loksewa', 0);
    assert.equal(notice.pdfs, undefined);
    assert.equal(notice.url, fileUrl);
  }
});

test('report viewer resolves catalog IDs and follows only NRB PDF redirects', async t => {
  const bank = bankPdfs[0];
  const { default: [ministry] } = await import('../data/reports/mof.json', { with: { type: 'json' } });
  const request = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const read = file => request(`http://127.0.0.1:${server.address().port}/api/pdf?inline&file=${encodeURIComponent(file)}`);
  let location = 'https://example.com/not-an-official.pdf';
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === bank.fileUrl) {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 301, headers: { location } });
    }
    assert.equal(options.redirect, 'error');
    if (url === ministry.fileUrl) {
      if (++attempts === 1) throw new TypeError('Connection reset');
    } else assert.equal(url, 'https://www.nrb.org.np/contents/uploads/report.pdf');
    return new Response('%PDF-1.7 report');
  });
  assert.equal((await read(bank.fileUrl)).status, 400);
  assert.equal((await read(bank.id)).status, 502);
  location = '/contents/uploads/report.pdf';
  const response = await read(bank.id);
  assert.match(response.headers.get('content-disposition'), /^inline;/);
  assert.equal(await response.text(), '%PDF-1.7 report');
  assert.equal(await (await read(ministry.id)).text(), '%PDF-1.7 report');
  assert.equal(attempts, 2);
});

test('NRB redirect cache reuses verified PDF URLs and re-resolves once on stale target', async t => {
  const bank = bankPdfs[1];
  const request = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const read = (file, inline = true) => request(
    `http://127.0.0.1:${server.address().port}/api/pdf?${inline ? 'inline&' : ''}file=${encodeURIComponent(file)}`,
  );

  let location = '/contents/uploads/cached-v1.pdf';
  let staleMode = null;
  let staleCancelled = false;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, redirect: options.redirect });
    if (url === bank.fileUrl) {
      assert.equal(options.redirect, 'manual');
      return new Response(null, { status: 302, headers: { location } });
    }
    assert.equal(options.redirect, 'error');
    if (staleMode === '404' && url.endsWith('/cached-v1.pdf')) {
      return new Response(new ReadableStream({ cancel() { staleCancelled = true; } }), { status: 404 });
    }
    if (staleMode === 'throw' && url.endsWith('/cached-v2.pdf')) {
      throw new TypeError('Connection reset');
    }
    return new Response('%PDF-1.7 cached');
  });

  // Cold open resolves /red/ and fetches the verified PDF (2 upstream requests).
  assert.equal(await (await read(bank.id, true)).text(), '%PDF-1.7 cached');
  assert.deepEqual(calls, [
    { url: bank.fileUrl, redirect: 'manual' },
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v1.pdf', redirect: 'error' },
  ]);

  // Warm second open (e.g., Download after Preview) skips /red/ (1 upstream request).
  calls.length = 0;
  const download = await read(bank.id, false);
  assert.equal(await download.text(), '%PDF-1.7 cached');
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert.equal(download.headers.get('cache-control'), 'private, max-age=300, must-revalidate');
  assert.deepEqual(calls, [
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v1.pdf', redirect: 'error' },
  ]);

  // 404 on cached target cancels its body, evicts it, and re-resolves /red/ once.
  calls.length = 0;
  staleMode = '404';
  location = '/contents/uploads/cached-v2.pdf';
  assert.equal(await (await read(bank.id)).text(), '%PDF-1.7 cached');
  assert.ok(staleCancelled, 'cancel the stale 404 upstream body');
  assert.deepEqual(calls, [
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v1.pdf', redirect: 'error' },
    { url: bank.fileUrl, redirect: 'manual' },
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v2.pdf', redirect: 'error' },
  ]);

  // Network throw on cached target evicts it and re-resolves /red/ once.
  calls.length = 0;
  staleMode = 'throw';
  location = '/contents/uploads/cached-v3.pdf';
  assert.equal(await (await read(bank.id)).text(), '%PDF-1.7 cached');
  assert.deepEqual(calls, [
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v2.pdf', redirect: 'error' },
    { url: bank.fileUrl, redirect: 'manual' },
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v3.pdf', redirect: 'error' },
  ]);

  // Next warm open reuses the newly cached target directly (1 upstream request).
  calls.length = 0;
  staleMode = null;
  assert.equal(await (await read(bank.id)).text(), '%PDF-1.7 cached');
  assert.deepEqual(calls, [
    { url: 'https://www.nrb.org.np/contents/uploads/cached-v3.pdf', redirect: 'error' },
  ]);
});

test('PDF endpoint forwards validators and supports conditional 304 revalidation', async t => {
  const fetchLocal = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/pdf?inline&file=${encodeURIComponent(path)}`;
  const etag = '"notice-v1"';
  const lastModified = 'Tue, 01 Dec 2026 00:00:00 GMT';
  const sentHeaders = [];
  let upstream;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://nepal.gov.np' + path);
    assert.equal(options.redirect, 'error');
    sentHeaders.push(options.headers);
    return upstream;
  });

  // 200 forwards ETag and Last-Modified when cacheable.
  upstream = new Response('%PDF-1.7 body', {
    headers: { 'Cache-Control': 'max-age=120', Age: '20', ETag: etag, 'Last-Modified': lastModified },
  });
  const cacheable = await fetchLocal(endpoint);
  assert.equal(cacheable.status, 200);
  assert.equal(cacheable.headers.get('cache-control'), 'private, max-age=100, must-revalidate');
  assert.equal(cacheable.headers.get('etag'), etag);
  assert.equal(cacheable.headers.get('last-modified'), lastModified);
  assert.equal(sentHeaders.at(-1), undefined);
  assert.equal(await cacheable.text(), '%PDF-1.7 body');

  // 200 omits ETag and Last-Modified when upstream forbids caching.
  for (const directive of ['no-store', 'no-cache']) {
    upstream = new Response('%PDF-1.7 body', {
      headers: { 'Cache-Control': directive, ETag: etag, 'Last-Modified': lastModified },
    });
    const uncacheable = await fetchLocal(endpoint);
    assert.equal(uncacheable.status, 200);
    assert.equal(uncacheable.headers.get('cache-control'), 'no-store');
    assert.equal(uncacheable.headers.get('etag'), null);
    assert.equal(uncacheable.headers.get('last-modified'), null);
    assert.equal(await uncacheable.text(), '%PDF-1.7 body');
  }

  // Conditional If-None-Match returns 304 with empty body and validators, without Content-Type/Disposition.
  let cancelled304 = false;
  upstream = {
    status: 304,
    headers: new Headers({ 'Cache-Control': 'max-age=200', Age: '50', ETag: etag, 'Last-Modified': lastModified }),
    body: new ReadableStream({ cancel() { cancelled304 = true; } }),
  };
  const notModified = await fetchLocal(endpoint, { headers: { 'If-None-Match': etag } });
  assert.equal(notModified.status, 304);
  assert.ok(cancelled304, 'cancel any upstream body on 304');
  assert.deepEqual(sentHeaders.at(-1), { 'If-None-Match': etag });
  assert.equal(notModified.headers.get('cache-control'), 'private, max-age=150, must-revalidate');
  assert.equal(notModified.headers.get('etag'), etag);
  assert.equal(notModified.headers.get('last-modified'), lastModified);
  assert.equal(notModified.headers.get('content-type'), null);
  assert.equal(notModified.headers.get('content-disposition'), null);
  assert.equal((await notModified.arrayBuffer()).byteLength, 0);

  // Conditional If-Modified-Since works and respects upstream no-store/no-cache.
  upstream = new Response(null, {
    status: 304,
    headers: { 'Cache-Control': 'no-cache', ETag: etag, 'Last-Modified': lastModified },
  });
  const notModifiedNoCache = await fetchLocal(endpoint, { headers: { 'If-Modified-Since': lastModified } });
  assert.equal(notModifiedNoCache.status, 304);
  assert.deepEqual(sentHeaders.at(-1), { 'If-Modified-Since': lastModified });
  assert.equal(notModifiedNoCache.headers.get('cache-control'), 'no-store');
  assert.equal(notModifiedNoCache.headers.get('etag'), null);
  assert.equal(notModifiedNoCache.headers.get('last-modified'), null);
  assert.equal((await notModifiedNoCache.arrayBuffer()).byteLength, 0);

  // Upstream 304 without client conditional header is treated as 502.
  let cancelledUnexpected = false;
  upstream = {
    status: 304,
    headers: new Headers({ ETag: etag }),
    body: new ReadableStream({ cancel() { cancelledUnexpected = true; } }),
  };
  const unexpected = await fetchLocal(endpoint, { headers: { 'If-None-Match': '   ' } });
  assert.equal(unexpected.status, 502);
  assert.ok(cancelledUnexpected, 'cancel upstream body on unexpected 304');
  assert.equal(sentHeaders.at(-1), undefined);
  assert.equal(unexpected.headers.get('cache-control'), 'no-store');

  // Non-string (array) and empty conditional headers are never forwarded.
  upstream = new Response('%PDF-1.7 body');
  let statusCode;
  const responseHeaders = new Map();
  const chunks = [];
  const mockRes = Object.assign(new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  }), {
    headersSent: false,
    setHeader(k, v) { responseHeaders.set(k.toLowerCase(), v); },
    writeHead(code) { statusCode = code; return this; },
  });
  await pdf({
    method: 'GET',
    url: `/api/pdf?inline&file=${encodeURIComponent(path)}`,
    headers: { 'if-none-match': [etag, '"other"'], 'if-modified-since': '' },
  }, mockRes);
  assert.equal(sentHeaders.at(-1), undefined);
  assert.equal(statusCode, undefined);
  assert.equal(responseHeaders.get('content-type'), 'application/pdf');
  assert.equal(Buffer.concat(chunks).toString(), '%PDF-1.7 body');
});

test('NRB warm redirect cache retains target on conditional 304 and skips /red/', async t => {
  const bank = bankPdfs[2];
  const request = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const read = headers => request(
    `http://127.0.0.1:${server.address().port}/api/pdf?inline&file=${encodeURIComponent(bank.id)}`,
    headers ? { headers } : undefined,
  );
  const etag = '"nrb-report-v1"';
  const lastModified = 'Wed, 02 Dec 2026 00:00:00 GMT';
  const pdfUrl = 'https://www.nrb.org.np/contents/uploads/conditional-v1.pdf';
  const calls = [];
  let mode = '200';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, redirect: options.redirect, headers: options.headers });
    if (url === bank.fileUrl) {
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers, undefined, 'never send conditional headers to /red/');
      return new Response(null, { status: 302, headers: { location: '/contents/uploads/conditional-v1.pdf' } });
    }
    assert.equal(options.redirect, 'error');
    assert.equal(url, pdfUrl);
    if (mode === '304') {
      return new Response(null, {
        status: 304,
        headers: { 'Cache-Control': 'max-age=300', ETag: etag, 'Last-Modified': lastModified },
      });
    }
    return new Response('%PDF-1.7 nrb-conditional', {
      headers: { ETag: etag, 'Last-Modified': lastModified },
    });
  });

  // Cold conditional miss resolves /red/ without conditional headers, forwards them only to the PDF URL, and caches redirect on 200.
  const cold = await read({ 'If-None-Match': '"stale"' });
  assert.equal(cold.status, 200);
  assert.equal(cold.headers.get('etag'), etag);
  assert.equal(cold.headers.get('last-modified'), lastModified);
  assert.equal(await cold.text(), '%PDF-1.7 nrb-conditional');
  assert.deepEqual(calls, [
    { url: bank.fileUrl, redirect: 'manual', headers: undefined },
    { url: pdfUrl, redirect: 'error', headers: { 'If-None-Match': '"stale"' } },
  ]);

  // Warm conditional hit returning 304 skips /red/ and returns 304 with empty body.
  calls.length = 0;
  mode = '304';
  const revalidated = await read({ 'If-None-Match': etag });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.headers.get('cache-control'), 'private, max-age=300, must-revalidate');
  assert.equal(revalidated.headers.get('etag'), etag);
  assert.equal(revalidated.headers.get('last-modified'), lastModified);
  assert.equal(revalidated.headers.get('content-type'), null);
  assert.equal(revalidated.headers.get('content-disposition'), null);
  assert.equal((await revalidated.arrayBuffer()).byteLength, 0);
  assert.deepEqual(calls, [
    { url: pdfUrl, redirect: 'error', headers: { 'If-None-Match': etag } },
  ]);

  // Following warm request still reuses the cached PDF URL without re-fetching /red/.
  calls.length = 0;
  mode = '200';
  const warmAfter304 = await read();
  assert.equal(warmAfter304.status, 200);
  assert.equal(await warmAfter304.text(), '%PDF-1.7 nrb-conditional');
  assert.deepEqual(calls, [
    { url: pdfUrl, redirect: 'error', headers: undefined },
  ]);

  // Warm 304 when client sent NO conditional header evicts and fails with 502 if still 304.
  calls.length = 0;
  mode = '304';
  const bad = await read();
  assert.equal(bad.status, 502);
  assert.deepEqual(calls, [
    { url: pdfUrl, redirect: 'error', headers: undefined },
    { url: bank.fileUrl, redirect: 'manual', headers: undefined },
    { url: pdfUrl, redirect: 'error', headers: undefined },
  ]);
});

test('NRB cold conditional 304 caches redirect target while unrequested cold 304 does not', async t => {
  const bank = bankPdfs[3];
  const request = globalThis.fetch;
  const server = createServer(pdf).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const read = headers => request(
    `http://127.0.0.1:${server.address().port}/api/pdf?inline&file=${encodeURIComponent(bank.id)}`,
    headers ? { headers } : undefined,
  );
  const etag = '"nrb-cold-304-v1"';
  const lastModified = 'Wed, 02 Dec 2026 00:00:00 GMT';
  const pdfUrl = 'https://www.nrb.org.np/contents/uploads/cold-conditional-304-v1.pdf';
  const calls = [];
  let mode = '304';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, redirect: options.redirect, headers: options.headers });
    if (url === bank.fileUrl) {
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers, undefined, 'never send conditional headers to /red/');
      return new Response(null, { status: 302, headers: { location: '/contents/uploads/cold-conditional-304-v1.pdf' } });
    }
    assert.equal(options.redirect, 'error');
    assert.equal(url, pdfUrl);
    if (mode === '304') {
      return new Response(null, {
        status: 304,
        headers: { 'Cache-Control': 'max-age=300', ETag: etag, 'Last-Modified': lastModified },
      });
    }
    return new Response('%PDF-1.7 nrb-cold-304', {
      headers: { ETag: etag, 'Last-Modified': lastModified },
    });
  });

  // Unrequested cold 304 (hasConditional === false) returns 502 and does NOT cache the redirect target.
  const unrequested = await read();
  assert.equal(unrequested.status, 502);
  assert.deepEqual(calls, [
    { url: bank.fileUrl, redirect: 'manual', headers: undefined },
    { url: pdfUrl, redirect: 'error', headers: undefined },
  ]);

  // Cold conditional 304 still resolves /red/ without conditional headers (proving nothing was cached above), returns 304, and caches the redirect target.
  calls.length = 0;
  const cold = await read({ 'If-None-Match': etag });
  assert.equal(cold.status, 304);
  assert.equal(cold.headers.get('cache-control'), 'private, max-age=300, must-revalidate');
  assert.equal(cold.headers.get('etag'), etag);
  assert.equal(cold.headers.get('last-modified'), lastModified);
  assert.equal(cold.headers.get('content-type'), null);
  assert.equal(cold.headers.get('content-disposition'), null);
  assert.equal((await cold.arrayBuffer()).byteLength, 0);
  assert.deepEqual(calls, [
    { url: bank.fileUrl, redirect: 'manual', headers: undefined },
    { url: pdfUrl, redirect: 'error', headers: { 'If-None-Match': etag } },
  ]);

  // Immediately following conditional reopen hits the cached PDF URL directly (0 requests to /red/).
  calls.length = 0;
  const warm304 = await read({ 'If-None-Match': etag });
  assert.equal(warm304.status, 304);
  assert.equal((await warm304.arrayBuffer()).byteLength, 0);
  assert.deepEqual(calls, [
    { url: pdfUrl, redirect: 'error', headers: { 'If-None-Match': etag } },
  ]);

  // Following warm 200 reopen also hits the cached PDF URL directly (0 requests to /red/).
  calls.length = 0;
  mode = '200';
  const warm200 = await read();
  assert.equal(warm200.status, 200);
  assert.equal(await warm200.text(), '%PDF-1.7 nrb-cold-304');
  assert.deepEqual(calls, [
    { url: pdfUrl, redirect: 'error', headers: undefined },
  ]);
});

test('department PDFs keep their source links and only published files can use the proxy', async t => {
  const { default: notices } = await import('../data/department-news.json', { with: { type: 'json' } });
  const { pdfResponse } = await import('../api/pdf.ts');
  const file = notices.flatMap(row => row.documents ?? []).find(doc => doc.embedded);
  const unlisted = 'https://giwmscdnone.gov.np/media/files/not-in-snapshot.pdf';
  const invalid = [
    'https://giwmscdnone.gov.np.example/media/fake.pdf',
    'https://user@giwmscdnone.gov.np/media/fake.pdf',
    'https://giwmscdnone.gov.np/media/../fake.pdf',
    'https://giwmscdnone.gov.np/media/file.html?name=x.pdf',
  ];
  const story = normalizeFeedItem({
    documents: [file ?? { path: unlisted, embedded: true }, ...invalid.map(path => ({ path }))],
  }, 'government', 0);
  assert.equal(story.pdfs.length, 1);
  assert.equal(story.pdfs[0].embedded, true);
  assert.equal(officialPdfUrl(story.pdfs[0]), file?.path ?? unlisted);
  const read = path => pdfResponse({
    method: 'GET', url: '/api/pdf?inline&file=' + encodeURIComponent(path), headers: {},
  }, AbortSignal.timeout(2000));
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, file.path);
    assert.equal(options.redirect, 'error');
    return new Response('%PDF-1.7 notice');
  });
  for (const url of [...invalid, unlisted]) assert.equal((await read(url)).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  if (file) {
    const response = await read(file.path);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(await response.text(), '%PDF-1.7 notice');
  }
});
