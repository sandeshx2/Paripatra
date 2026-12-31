import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNews, notices, noticeDocuments } from '../scripts/collect-news.mjs';
import { collectTopics } from '../scripts/collect-topics.mjs';
import offices from '../scripts/news-offices.json' with { type: 'json' };
import rows from '../data/department-news.json' with { type: 'json' };
import previews from '../data/feed-previews.json' with { type: 'json' };
import indexed from '../data/topic-news.json' with { type: 'json' };
import { collectPreviews, latestHeadlines } from '../server/news-preview.ts';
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
  assert.ok(matchesSubject({ title: 'बचतकर्ताले पाए रकम फिर्ता' }, 'banking'));
  assert.ok(matchesSubject({ title: 'विकास ऋणपत्र बिक्री खुला' }, 'banking'));
  assert.equal(matchesSubject({ title: 'Solar power bank giveaway' }, 'banking'), false);
  assert.equal(matchesSubject({ title: 'अनुभव बैंक' }, 'banking'), false);
  assert.equal(matchesSubject({ title: 'Invitation for bids', source: 'Department of Health Service' }, 'health'), false);
});

test('topic collection follows sparse pages, sanitizes records and refreshes the overlap', async () => {
  const bank = { id: 'bank', status: 'APPROVED', title: 'Bank interest rates' };
  const other = { ...bank, id: 'other', title: 'Staff transfers', tags: ['banking'] };
  const page = (items, nextCursor) => ({ status: 200, body: JSON.stringify({ items, nextCursor }) });
  const pages = new Map([
    [undefined, page([other], 'more/+')],
    ['more/+', page([{ ...bank, status: 'PENDING', id: 'pending' }], 'last')],
    ['last', page([{
      ...bank, author: { department: 'Finance', userId: 'private' },
      attachments: [{ id: 'file', filename: 'rates.pdf', mimeType: 'application/pdf', owner: 'private' }],
      likes: [{ userId: 'private' }], comments: ['private'], documents: [{ path: 'untrusted' }],
    }, { ...bank, id: 'old' }])],
  ]);
  const saved = await collectTopics([], async cursor => pages.get(cursor));
  assert.deepEqual(saved.map(row => row.id), ['bank', 'old']);
  assert.deepEqual(saved[0].author, { department: 'Finance' });
  assert.equal(saved[0].likesCount, 1);
  assert.equal(saved[0].attachments[0].filename, 'rates.pdf');
  assert.doesNotMatch(JSON.stringify(saved), /private|untrusted|tags|comments/);
  const refreshed = await collectTopics(saved, async cursor => {
    assert.equal(cursor, undefined);
    return page([{ ...bank, id: 'new' }, { ...other, id: 'bank' }], 'unused');
  });
  assert.deepEqual(refreshed.map(row => row.id), ['new', 'old']);
  await assert.rejects(collectTopics([], async () => page([other], 'loop')), /Repeated/);
  await assert.rejects(collectTopics(saved, async () => ({ status: 503 })), /503/);
  await assert.rejects(collectTopics(saved, async () => page([])), /Empty/);
  // Empty follow-up page must retry once and recover on transient glitches,
  // or reject if the follow-up page remains empty.
  let p2Attempts = 0;
  const retried = await collectTopics([], async cursor => {
    if (!cursor) return page([bank], 'p2');
    p2Attempts += 1;
    return p2Attempts === 1 ? page([]) : page([{ ...bank, id: 'old' }]);
  });
  assert.equal(p2Attempts, 2);
  assert.deepEqual(retried.map(row => row.id), ['bank', 'old']);
  await assert.rejects(collectTopics([], async cursor => cursor ? page([]) : page([bank], 'p2')), /Empty/);
  // Incremental run ending without overlapping saved history must fail.
  await assert.rejects(collectTopics(saved, async () => page([{ ...bank, id: 'unrelated' }])), /overlapping/);
  // Full recheck (previous=[]) rejects unexpected archive truncation against existing history.
  const archive = Array.from({ length: 10 }, (_, i) => ({ ...bank, id: 'row-' + i }));
  await assert.rejects(collectTopics([], async () => page(archive.slice(0, 4)), archive), /truncated/);
  const withdrawn = await collectTopics([], async () => page(archive.slice(0, 8)), archive);
  assert.equal(withdrawn.length, 8);
  assert.deepEqual(await collectTopics(saved, async () => ({ ...page([bank]), noStore: true })), []);
  assert.deepEqual(await collectTopics([], async cursor => cursor
    ? { ...page([bank]), noStore: true }
    : page([bank], 'p2'), archive), []);
});

test('one banking request includes older matching headlines without walking the general feed', async t => {
  const isBank = row => matchesSubject(row, 'banking');
  const previous = indexed.filter(isBank);
  const id = previous[0]?.id ?? 'fresh';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    requests.push(String(input));
    return Response.json({ items: [
      { id, title: 'Updated deposit rates', status: 'APPROVED' },
      { id: 'other', title: 'Staff transfers', tags: ['banking'] },
      { id: 'draft', title: 'New bank', status: 'DRAFT' },
    ], nextCursor: 'unfiltered' });
  });
  const data = JSON.parse((await fetchUpdates('?topic=banking')).body);
  assert.equal(data.stale, false);
  assert.equal(data.nextCursor, null);
  assert.ok(data.items.every(row => isBank(row) && row.tags.includes('banking')));
  assert.equal(data.items[0].title, 'Updated deposit rates');
  assert.deepEqual(data.items.filter(row => row.id).map(row => row.id), [id, ...previous.slice(1).map(row => row.id)]);
  for (const row of rows.filter(isBank)) {
    assert.ok(data.items.some(item => item.title === row.title));
  }
  for (const search of ['?topic=unknown', '?topic=banking&cursor=x', '?topic=banking&department=Tender']) {
    assert.equal((await fetchUpdates(search)).status, 400);
  }
  assert.deepEqual(requests, ['https://nepal.gov.np/api/updates']);
});

test('an unavailable live portal leaves the collected subject usable and marked stale', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const result = await fetchUpdates('?topic=banking');
  const data = JSON.parse(result.body);
  assert.equal(result.status, 200);
  assert.equal(result.noStore, true);
  assert.equal(data.stale, true);
  assert.deepEqual(data.items.filter(row => row.id).map(row => row.id),
    indexed.filter(row => matchesSubject(row, 'banking')).map(row => row.id));
});

test('hanging or malformed upstream falls back quickly to indexed topic data while genuine no-store stays non-stale', async t => {
  const expectedIds = indexed.filter(row => matchesSubject(row, 'banking')).map(row => row.id);

  // Malformed 200 bodies / shapes fall back to indexed topic data instead of crashing.
  for (const body of ['<html>error</html>', '{"unexpected":true}', 'null']) {
    t.mock.method(globalThis, 'fetch', async () => new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    const result = await fetchUpdates('?topic=banking');
    const data = JSON.parse(result.body);
    assert.equal(result.status, 200);
    assert.equal(result.noStore, true);
    assert.equal(data.stale, true);
    assert.deepEqual(data.items.filter(row => row.id).map(row => row.id), expectedIds);
  }

  // Genuine upstream private/no-store stays noStore: true with stale: false.
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }, {
    headers: { 'Cache-Control': 'private, no-store' },
  }));
  const privateResult = await fetchUpdates('?topic=banking');
  assert.equal(privateResult.status, 200);
  assert.equal(privateResult.noStore, true);
  assert.equal(JSON.parse(privateResult.body).stale, false);

  // Hanging upstream returns indexed topic data after the short topic timeout.
  let releaseHang;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => {
    releaseHang = () => resolve(Response.json({ items: [] }));
  }));
  try {
    const pending = fetchUpdates('?topic=banking');
    await Promise.resolve();
    t.mock.timers.tick(2_500);
    const result = await pending;
    const data = JSON.parse(result.body);
    assert.equal(result.status, 200);
    assert.equal(result.noStore, true);
    assert.equal(data.stale, true);
    assert.deepEqual(data.items.filter(row => row.id).map(row => row.id), expectedIds);
  } finally {
    releaseHang?.();
  }
});

test('unfiltered page-one frequentFilters excludes indexed IDs replaced by live items', async t => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const deptFrequent = frequentFilters(rows.map(classifyNotice), now);
  const combinedFrequent = frequentFilters([...rows, ...indexed].map(classifyNotice), now);
  const target = [...combinedFrequent].find(key => !deptFrequent.has(key));
  assert.ok(target, 'fixture has at least one filter driven solely by indexed history');
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  const baseline = JSON.parse((await fetchUpdates('')).body);
  assert.ok(baseline.frequent.includes(target), `${target} is active before replacement`);
  // Replace every indexed notice for that filter with an unrelated live item on page one.
  const replacements = indexed.filter(row => classifyNotice(row).tags?.includes(target)).map(row => ({
    id: row.id,
    title: 'Staff transfer notice',
    publishedDate: row.publishedDate ?? row.createdAt,
    status: 'APPROVED',
  }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: replacements }));
  const firstPage = JSON.parse((await fetchUpdates('')).body);
  assert.ok(!firstPage.frequent.includes(target), `replaced indexed ${target} notices must not keep filter active`);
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
  const requests = [];
  const read = async url => {
    if (url === origin) return pages;
    if (!url.startsWith(origin + 'content/')) return '';
    requests.push(url);
    return '<script>var pdf = "https://giwmscdnone.gov.np/media/tender.pdf";</script>';
  };
  const first = await collectNews(read);
  assert.equal(requests.length, 8);
  const previous = new Map(first.map(row => [row.url, row]));
  requests.length = 0;
  for (const hour of ['00', '08', '16']) {
    const time = new Date(`2026-12-31T${hour}:17:00Z`);
    const before = requests.length;
    assert.deepEqual(await collectNews(read, previous, time), first);
    assert.ok([2, 3].includes(requests.length - before));
  }
  assert.deepEqual(requests.sort(), [...previous.keys()].sort());
  requests.length = 0;
  const changed = await collectNews(async url => {
    if (url === origin) return listing(0) + listing(1, 'New tender notice') + listing(9);
    if (url === first[0].url) throw Error('temporarily unavailable');
    return read(url);
  }, previous, new Date('2026-12-31T00:17:00Z'));
  assert.equal(requests.length, 2);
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

test('published previews contain only public fields and official links', () => {
  for (const [feed, entries] of Object.entries(previews)) {
    assert.deepEqual(latestHeadlines(entries), entries);
    for (const entry of entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['date', 'publisher', 'title', 'url']);
      const source = new URL(entry.url);
      assert.equal(source.origin, feed === 'loksewa' ? 'https://psc.gov.np' : 'https://nepal.gov.np');
      assert.ok(source.pathname.startsWith(feed === 'loksewa' ? '/site_uploads/' : '/updates/'));
    }
  }
});

test('HTML news previews order valid dates, deduplicate links and cap each list at ten', () => {
  const row = { title: 'Notice', publisher: 'Office', date: '2026-12-31', url: 'https://nepal.gov.np/updates/a' };
  const entries = latestHeadlines([
    { ...row, date: '2026-01-01' }, row, { ...row, url: 'javascript:alert(1)' },
    { ...row, url: 'https://example.com', date: '2026-02-31' },
    ...Array.from({length: 12}, (_, i) => ({ ...row, url: row.url + i, date: '2026-06-' + (10 + i) })),
  ]);
  assert.equal(entries.length, 10);
  assert.deepEqual(entries[0], row);
  assert.equal(entries.at(-1).date, '2026-06-13');
  assert.equal(new Set(entries.map(row => row.url)).size, 10);
});

test('news collection saves minimal publishable previews, retains failed feeds and honors no-store', async t => {
  t.mock.method(console, 'warn', () => {});
  const previous = { home: [], tender: [{ title: 'Earlier tender' }], loksewa: [] };
  const item = { id: 'a1', title: 'Notice', createdAt: '2026-12-30T18:15:00Z', status: 'APPROVED', comments: ['omit'] };
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.pathname === '/api/loksewa') return Response.json({ notices: [
      { ...item, fileUrl: 'https://example.org/other.pdf' },
      { ...item, fileUrl: 'https://psc.gov.np/site_uploads/files/notice.pdf' },
    ] });
    if (url.searchParams.has('department')) return new Response('Down', { status: 503 });
    return Response.json({ items: [
      item, { ...item, id: 'x', status: 'DRAFT' },
      { ...item, id: 'b2', createdAt: '2026-12-31T09:15:00Z' },
    ] });
  });
  const result = await collectPreviews(previous);
  assert.deepEqual(result.home, ['b2', 'a1'].map(id => ({
    title: 'Notice', publisher: 'Government of Nepal', date: '2026-12-31', url: 'https://nepal.gov.np/updates/' + id,
  })));
  assert.deepEqual(result.tender, previous.tender);
  assert.equal(result.loksewa.length, 1);
  assert.equal(result.loksewa[0].url, 'https://psc.gov.np/site_uploads/files/notice.pdf');
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [item] }, { headers: { 'Cache-Control': 'no-store' } }));
  assert.deepEqual(await collectPreviews(result), {home: [], tender: [], loksewa: []});
  // Empty 200 and all-unpublishable 200 responses must keep the previous previews.
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.pathname === '/api/loksewa') return Response.json({ notices: [] });
    if (url.searchParams.has('department')) return Response.json({ items: [{ ...item, status: 'DRAFT' }] });
    return Response.json({ items: [] });
  });
  assert.deepEqual(await collectPreviews(result), result);
});
