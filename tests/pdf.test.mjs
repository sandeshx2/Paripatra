import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import pdf, { documentUrl } from '../api/pdf.ts';
import { normalizeFeedItem, officialPdfUrl } from '../src/utils.ts';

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
  upstream = new Response('%PDF-', { headers: { 'Content-Length': '50000000' } });
  assert.equal((await fetchLocal(endpoint + path)).status, 413);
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
