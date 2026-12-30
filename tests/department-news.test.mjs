import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNews, notices, noticeDocuments } from '../scripts/collect-news.mjs';
import offices from '../scripts/news-offices.json' with { type: 'json' };
import rows from '../data/department-news.json' with { type: 'json' };
import { classifyNotice, frequentFilters, matchesSubject } from '../server/news-topics.ts';
import { fetchUpdates, searchNews } from '../server/news.ts';

test('department links belong to listed national publishers and carry posting dates', () => {
  assert.ok(rows.length);
  assert.equal(new Set(rows.map(row => row.url)).size, rows.length);
  const hosts = new Map(Object.entries(offices).map(([url, name]) => [name, new URL(url).hostname.replace(/^www\./, '')]));
  for (const row of rows) {
    const url = new URL(row.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname.replace(/^www\./, ''), hosts.get(row.author.department));
    assert.equal(new Date(row.publishedDate).toISOString().slice(0, 10), row.publishedDate);
    if (url.hostname === 'dor.gov.np') assert.match(url.pathname, /^\/home\/news\//);
  }
});

test('department notices require a local URL and a real publication date', () => {
  const card = (href, date) => `<div class="card__details"><a href="${href}">Official notice</a>
    <div class="date">${date}</div></div>`;
  const result = notices(card('/content/42/test/', '१४ पुष, २०८३, १५:४१ बजे') +
    card('/content/42/test/', '१४ पुष, २०८३') + card('/content/2/', 'unknown') +
    card('https://foreign.example/content/1/', '१४ पुष, २०८३'), 'https://ird.gov.np/', 'IRD');
  assert.equal(result.length, 1);
  assert.equal(result[0].publishedDate, '2026-12-29');
});

test('department pagination preserves the national cursor and search source links', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.pathname === '/api/search') return Response.json({updates: []});
    return Response.json({items: [{title: rows[0].title}], nextCursor: calls.length === 1 ? 'next/+' : null});
  });
  const first = JSON.parse((await fetchUpdates('')).body);
  assert.equal(first.items.filter(item => item.title === rows[0].title).length, 1);
  const next = JSON.parse((await fetchUpdates('?' + new URLSearchParams({cursor: first.nextCursor}))).body);
  assert.equal(calls[1].searchParams.get('cursor'), 'next/+');
  await fetchUpdates('?' + new URLSearchParams({cursor: next.nextCursor}));
  assert.equal(calls.length, 2);
  const filtered = JSON.parse((await fetchUpdates('?department=Tender')).body);
  assert.equal(filtered.items.length, 1);
  const query = new URLSearchParams({q: rows[0].author.department});
  const matches = JSON.parse((await searchNews('?' + query)).body);
  assert.ok(matches.updates.some(item => item.url === rows[0].url));
});

test('department detail pages retain the flipbook and distinct supporting PDFs', () => {
  const cdn = 'https://giwmscdnone.gov.np/media';
  const primary = cdn + '/pdf_upload/notice%20one.pdf';
  const tender = cdn + '/files/tender.PDF';
  const html = `
    <a href="${cdn}/files/unrelated.pdf">Navigation</a>
    <div class="details__desc">
      <a href="${tender}">Tender document</a>
      <iframe src="${primary}#page=2"></iframe>
      <a href="https://example.com/media/other.pdf">External</a>
      <a href="${cdn}/files/other.doc">Word</a>
    </div>
    <script>var pdf = '${primary}';</script>`;
  assert.deepEqual(noticeDocuments(html, 'https://doed.gov.np/content/1722/'), [
    { path: primary, embedded: true }, { path: tender, embedded: false },
  ]);
});

test('news subjects overlap and match Nepali and English titles', () => {
  const recall = { title: 'औषधि फिर्ता गर्ने सूचना' };
  assert.ok(matchesSubject(recall, 'health'));
  assert.ok(matchesSubject(recall, 'safety'));
  assert.ok(matchesSubject({ title: 'विदेशी मुद्रा सम्बन्धी सूचना' }, 'banking'));
  assert.ok(matchesSubject({ title: 'New interest rates' }, 'banking'));
  assert.equal(matchesSubject({ title: 'Invitation for bids', source: 'Department of Health Service' }, 'health'), false);
});

test('conditional filters require three recent publication days spanning a week in Nepal', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const notice = (date, title = 'Urgent school notice') => classifyNotice({ title, publishedDate: date });
  const rows = [
    notice('2026-12-31'), notice('2026-12-30T19:00:00Z'), notice('2026-12-28'),
    notice('2026-12-01'), notice('2027-01-01'),
  ];
  assert.equal(frequentFilters(rows, now).size, 0);
  rows.push(notice('2026-12-26'));
  assert.equal(frequentFilters(rows, now).size, 0);
  rows.push(notice('2026-12-24'), notice('2026-12-23', 'Hydropower project'));
  assert.deepEqual(frequentFilters(rows, now), new Set(['education', 'urgent']));
});

test('Tech distinguishes routine departmental services from technology news', () => {
  const source = 'Department of Survey';
  assert.equal(matchesSubject({ source, title: 'डिजिटल डाटाको वितरण, प्रयोग र नियमन निर्देशिका' }, 'tech'), false);
  assert.equal(matchesSubject({ source: 'Department of Drug Administration', title: 'अनलाइन सेवाहरूको शुभारम्भ' }, 'tech'), false);
  assert.ok(matchesSubject({ source, title: 'Cybersecurity alert' }, 'tech'));
  assert.ok(matchesSubject({ source: 'Department of Information Technology', title: 'Digital service standards' }, 'tech'));
  assert.equal(matchesSubject({ source: 'Department of Information Technology', title: 'Staff transfers' }, 'tech'), false);
});

test('unchanged detail pages rotate across runs while new and changed notices load immediately', async t => {
  t.mock.method(console, 'warn', () => {});
  const origin = 'https://doed.gov.np/';
  const listing = (id, title = 'Tender notice') =>
    `<li><a href="/content/${id}/tender/">${title}</a><div class="date">2025-12-01</div></li>`;
  const pages = Array.from({ length: 8 }, (_, id) => listing(id)).join('');
  let requests = 0;
  const read = async url => {
    if (url === origin) return pages;
    if (!url.startsWith(origin + 'content/')) return '';
    requests++;
    return '<script>var pdf = "https://giwmscdnone.gov.np/media/tender.pdf";</script>';
  };
  const first = await collectNews(read);
  assert.equal(requests, 8);
  const previous = new Map(first.map(row => [row.url, row]));
  requests = 0;
  const time = new Date('2026-12-31T00:17:00Z');
  const next = await collectNews(read, previous, time);
  assert.equal(requests, 1);
  assert.deepEqual(next, first);
  const changed = await collectNews(async url => {
    if (url === origin) return listing(0) + listing(1, 'New tender notice') + listing(9);
    if (url === first[0].url) throw Error('temporarily unavailable');
    return read(url);
  }, previous, time);
  assert.equal(requests, 3);
  assert.equal(changed.length, 3);
  assert.ok(changed.every(row => row.documents?.[0].embedded));
});

test('updates and search share subject rules and ignore upstream PDF and tag claims', async t => {
  const items = ['2026-12-10', '2026-12-18', '2026-12-25'].map(publishedDate => ({
    title: 'Urgent cybersecurity alert ' + publishedDate, publishedDate,
    tags: ['banking'], documents: [{ path: 'https://example.org/trap.pdf' }],
  }));
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T12:00:00Z'));
  t.mock.method(globalThis, 'fetch', async url =>
    Response.json(String(url).includes('/search?') ? { updates: items } : { items }));
  const firstPage = JSON.parse((await fetchUpdates('')).body);
  const search = JSON.parse((await searchNews('?q=cybersecurity')).body);
  for (const results of [firstPage.items, search.updates]) {
    assert.ok(results[0].tags.includes('tech'));
    assert.ok(results[0].tags.includes('urgent'));
    assert.ok(!results[0].tags.includes('banking'));
    assert.equal(results[0].documents, undefined);
  }
  assert.ok(firstPage.frequent.includes('tech'));
});
