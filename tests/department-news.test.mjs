import test from 'node:test';
import assert from 'node:assert/strict';
import { notices } from '../scripts/collect-news.mjs';
import offices from '../scripts/news-offices.json' with { type: 'json' };
import rows from '../data/department-news.json' with { type: 'json' };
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
