import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import './register-ts.mjs';
import { normalizeFeedItem, officialPdfUrl } from '../src/utils.ts';

const { default: pdf, documentUrl } = await import('../api/pdf.ts');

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
  const { default: [bank] } = await import('../data/reports/nrb.json', { with: { type: 'json' } });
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
  const { default: [, bank] } = await import('../data/reports/nrb.json', { with: { type: 'json' } });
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
