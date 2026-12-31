import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { isArcChart, resolveLabels, resolveValues } from '../src/charts.ts';
import { governmentCdn, isReportFile, origins, publishers } from '../server/report-sources.ts';
import { collect, mergeReports, parseBankPage, parseGovernmentPage, publishedDate, request } from '../scripts/collect-reports.mjs';

test('dates are converted from Nepali digits and BS months locally', () => {
  assert.equal(publishedDate('१६ भदौ, २०८३'), '2026-09-01');
  assert.equal(publishedDate('४ साउन, २०८३'), '2026-07-20');
  assert.throws(() => publishedDate('unknown'));
});

test('government detail pages supply the PDF and correct date', () => {
  const url = 'https://mof.gov.np/content/1803/economic-survey/';
  const html = '<h1 class="news__title">Economic survey</h1><div class="detail__page-inner-seperator"><p class="meta date">१६ भदौ, २०८३</p></div>';
  const parse = link => parseGovernmentPage(load(html + '<script>var pdf = "' + link + '";</script>'), url, 'Economic survey');
  const fileUrl = 'https://giwmscdnone.gov.np/media/survey.pdf';
  assert.deepEqual(parse(fileUrl), { title: 'Economic survey', fileUrl, url, date: '2026-09-01', category: 'Economic survey' });
  assert.equal(parse('https://unrelated.example/survey.pdf'), undefined);
  assert.equal(parse('https://mof.gov.np/survey.pdf'), undefined);
  assert.equal(parse('https://user@giwmscdnone.gov.np/survey.pdf'), undefined);
  const anchor = '<a href="https://giwmscdnone.gov.np/media/Survey.PDF?v=1">Download</a>';
  assert.match(parseGovernmentPage(load(html + anchor), url, 'Survey').fileUrl, /Survey\.PDF/);
});

test('NRB listings exclude spreadsheets, retain older issues and deduplicate reruns', () => {
  const $ = load('<ul class="card-bt-section"><li><span class="text-primary"><a href="/red/report/">Report</a></span><span class="text-muted">December 15, 2026</span><i class="icon-pdf"></i></li><li>Tables.xlsx</li></ul>');
  const rows = parseBankPage($, 'https://www.nrb.org.np/category/list/');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-12-15');
  assert.equal(rows[0].fileUrl, 'https://www.nrb.org.np/red/report/');
  const old = { id: 'old', date: '2023-12-01' };
  const item = { ...rows[0], id: 'new' };
  const found = new Map([[item.id, item]]);
  assert.deepEqual(mergeReports(mergeReports([old], found), found), [item, old]);
});

async function entries(folder) {
  const files = (await readdir(folder)).filter(f => f.endsWith('.json'));
  return (await Promise.all(files.map(async file => {
    const data = JSON.parse(await readFile(folder + '/' + file, 'utf8'));
    assert.ok(Array.isArray(data), file);
    return data;
  }))).flat();
}

test('checked-in reports are unique and every curated entry cites a published PDF page', async () => {
  const reports = await entries('data/reports');
  const ids = new Set(reports.map(r => r.id));
  assert.equal(ids.size, reports.length);
  for (const source of Object.keys(origins)) assert.ok(reports.some(r => r.source === source));
  for (const r of reports) {
    assert.ok(r.title && r.category && r.id.startsWith(r.source + '-'));
    assert.equal(new URL(r.url).origin, origins[r.source]);
    assert.equal(r.publisher, publishers[r.source]);
    if (r.resource) {
      const file = new URL(r.fileUrl);
      assert.equal(file.origin, r.source === 'nrb' ? origins.nrb : governmentCdn);
      if (r.source !== 'nrb') assert.match(file.pathname, /\.(xlsx?|csv)$/i);
      assert.ok(!isReportFile(r.source, r.fileUrl));
      continue;
    }
    if (!r.date) assert.ok(r.source === 'oag' && ['Provincial audit', 'Local government audit'].includes(r.category));
    else assert.equal(new Date(r.date).toISOString().slice(0, 10), r.date);
    assert.ok(isReportFile(r.source, r.fileUrl), r.fileUrl);
  }
  const citations = new Set();
  for (const entry of await entries('data/statistics')) {
    const citation = [entry.reportId, entry.page, entry.title].join(':');
    assert.ok(!citations.has(citation), citation);
    citations.add(citation);
    assert.ok(ids.has(entry.reportId), entry.reportId);
    assert.ok(entry.title && entry.period && Number.isInteger(entry.page) && entry.page > 0);
    assert.equal(new Date(entry.updated).toISOString().slice(0, 10), entry.updated);
    assert.ok(entry.stats?.length || entry.charts?.length);
    for (const stat of entry.stats ?? []) {
      assert.ok(stat.label && stat.value);
      if (stat.sparkline) validateSeries(stat.sparkline);
    }
    for (const chart of entry.charts ?? []) {
      assert.ok(['line', 'bar', 'radar', 'pie', 'doughnut', 'polarArea'].includes(chart.type));
      const labels = resolveLabels(chart.labels);
      assert.ok(labels.length && labels.every(Boolean) && chart.datasets?.length);
      if (isArcChart(chart.type)) assert.equal(chart.datasets.length, 1);
      for (const dataset of chart.datasets) {
        const values = validateSeries(dataset.values);
        assert.equal(labels.length, values.length, entry.title);
        if (isArcChart(chart.type)) assert.ok(values.every(v => v !== null && v >= 0));
      }
    }
  }
});

test('malformed NRB rows do not discard the rest of the monthly listing', () => {
  const row = (href, date) => `<li><span class="text-primary"><a href="${href}">Report</a></span>
    <span class="text-muted">${date}</span><i class="icon-pdf"></i></li>`;
  const warnings = [];
  const good = row('/red/report/', 'December 15, 2026');
  const $ = load('<ul class="card-bt-section">' + row('/red/bad/', 'unknown') +
    row('https://example.org/', 'January 1, 2025') + good + '</ul>');
  const rows = parseBankPage($, origins.nrb, message => warnings.push(message));
  assert.equal(warnings.length, 2);
  assert.deepEqual(rows.map(r => r.fileUrl), [origins.nrb + '/red/report/']);
});

test('failed pagination and homepage preserve earlier discoveries', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const { found, failed } = await collect('nso', [], async url => {
    if (url.includes('/category/') && !url.includes('/category/publication/')) return load('');
    if (url.includes('?page=2') || url === origins.nso + '/') throw Error('Unavailable');
    if (url.endsWith('/content/1/')) return load(`
      <h1 class="news__title">Survey</h1>
      <div class="detail__page-inner-seperator"><p class="meta date">१६ भदौ, २०८३</p></div>
      <a href="https://giwmscdnone.gov.np/media/file.pdf">Download</a>`);
    return load(`<div class="category-1-grid"><div class="card__title">
      <a href="/content/1/">Survey</a></div></div><span class="next__pagination"></span>`);
  });
  assert.ok(failed);
  assert.equal(warning.mock.callCount(), 2);
  assert.deepEqual([...found.values()].map(r => r.title), ['Survey']);
});

test('collector bounds same-origin redirects and only retries transient failures', async t => {
  const url = origins.mof + '/listing';
  const run = () => request(url, async () => {});
  const responses = [];
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return result;
  });
  const redirect = location => new Response(null, { status: 302, headers: { location } });
  responses.push(redirect('/canonical/'), new Response('page'));
  assert.equal(await run(), 'page');
  assert.equal(fetch.mock.calls[1].arguments[0], origins.mof + '/canonical/');
  responses.push(redirect('https://example.org/'));
  await assert.rejects(run(), /Unexpected source URL/);
  responses.push(...Array.from({ length: 4 }, () => redirect('/listing')));
  await assert.rejects(run(), /Too many redirects/);
  for (const status of [403, 404]) {
    const calls = fetch.mock.callCount();
    responses.push(new Response(null, { status }));
    await assert.rejects(run(), new RegExp('HTTP ' + status));
    assert.equal(fetch.mock.callCount(), calls + 1);
  }
  for (const failure of [new Error('reset'), new Response(null, { status: 429 }), new Response(null, { status: 503 })]) {
    responses.push(failure, new Response('recovered'));
    assert.equal(await run(), 'recovered');
  }
});

test('request skips the initial delay and pauses on retries and redirects', async t => {
  const url = origins.mof + '/listing';
  const delays = [];
  const responses = [];
  const run = () => {
    delays.length = 0;
    return request(url, async ms => delays.push(ms));
  };
  t.mock.method(globalThis, 'fetch', async () => {
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return result;
  });
  const redirect = location => new Response(null, { status: 302, headers: { location } });

  responses.push(new Response('ok'));
  assert.equal(await run(), 'ok');
  assert.deepEqual(delays, []);

  responses.push(new Response(null, { status: 404 }));
  await assert.rejects(run(), /HTTP 404/);
  assert.deepEqual(delays, []);

  responses.push(redirect('/canonical/'), new Response('redirected'));
  assert.equal(await run(), 'redirected');
  assert.deepEqual(delays, [350]);

  responses.push(new Response(null, { status: 503 }), new Response('retried'));
  assert.equal(await run(), 'retried');
  assert.deepEqual(delays, [350]);

  responses.push(redirect('/canonical/'), new Response(null, { status: 429 }), new Response('both'));
  assert.equal(await run(), 'both');
  assert.deepEqual(delays, [350, 350]);

  responses.push(new Error('reset'), new Error('still down'));
  await assert.rejects(run(), /still down/);
  assert.deepEqual(delays, [350]);
});

test('NRB collector fetches monthly listings with bounded concurrency and preserves partial failures', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  let active = 0;
  let maxActive = 0;
  let monthlyFetches = 0;
  const macroHtml = '<ul class="arrowed-list">' +
    '<a href="/category/current-macroeconomic-situation/?department=red&fy=1">FY1</a>' +
    '<a href="/category/current-macroeconomic-situation/?department=red&fy=2">FY2</a></ul>';
  const annualHtml = {
    1: '<div class="card-bt-body">' +
      [1, 2, 3, 4].map(m => `<a href="/category/current-macroeconomic-situation/?department=red&fy=1&subcategory=${m}">M${m}</a>`).join('') +
      '<a href="https://example.org/?subcategory=bad">Bad</a></div>',
    2: '<div class="card-bt-body">' +
      [1, 2, 3, 4].map(m => `<a href="/category/current-macroeconomic-situation/?department=red&fy=2&subcategory=${m}">M${m}</a>`).join('') +
      '</div>',
  };
  const monthlyHtml = (fy, m) => `<ul class="card-bt-section"><li>
    <span class="text-primary"><a href="/red/fy${fy}-m${m}.pdf">Report ${fy}-${m}</a></span>
    <span class="text-muted">December ${String(Number(m)).padStart(2, '0')}, 2025</span>
    <i class="icon-pdf"></i></li></ul>`;

  const { found, failed } = await collect('nrb', [], async url => {
    const parsed = new URL(url);
    const fy = parsed.searchParams.get('fy');
    const sub = parsed.searchParams.get('subcategory');
    if (sub) {
      monthlyFetches++;
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        await new Promise(resolve => setImmediate(resolve));
        if (fy === '1' && sub === '2') throw Error('Unavailable');
        if (fy === '2' && sub === '4') return load('<ul class="card-bt-section"></ul>');
        return load(monthlyHtml(fy, sub));
      } finally {
        active--;
      }
    }
    if (fy) return load(annualHtml[fy]);
    return load(macroHtml);
  });

  assert.equal(monthlyFetches, 8);
  assert.ok(maxActive > 1, `expected concurrency > 1, got ${maxActive}`);
  assert.ok(maxActive <= 3, `expected concurrency <= 3, got ${maxActive}`);
  assert.equal(failed, true);
  assert.equal(warning.mock.callCount(), 3);
  assert.equal(found.size, 6);
  const titles = mergeReports([], found).map(r => r.title).sort();
  assert.deepEqual(titles, [
    'Report 1-1', 'Report 1-3', 'Report 1-4',
    'Report 2-1', 'Report 2-2', 'Report 2-3',
  ]);
});

function validateSeries(input) {
  const tokens = typeof input === 'string' ? input.split(',').map(s => s.trim() || null) : input;
  const values = resolveValues(input);
  assert.ok(values.some(v => v !== null), 'a series must have at least one observation');
  values.forEach((v, i) => {
    if (v === null) assert.equal(tokens[i], null, 'use null or an empty cell for a missing observation');
  });
  return values;
}

test('publication validation permits explicit gaps but rejects typos', () => {
  assert.deepEqual(validateSeries('4.2,,5.6'), [4.2, null, 5.6]);
  assert.throws(() => validateSeries('1,abc,3'));
  assert.throws(() => validateSeries([null, null]));
});

test('publisher names are displayed in full and abbreviations remain searchable', async () => {
  const { reportFilters, publisherOptions } = await import('../src/reports.ts');
  const filters = reportFilters(['nrb', 'mof', 'mof'].map(source => ({
    source, publisher: publishers[source], category: 'Annual report',
  })));
  const options = publisherOptions(filters);
  assert.deepEqual(options.map(([, label]) => label), ['Ministry of Finance', 'Nepal Rastra Bank']);
  assert.match(options[1][2], /nrb/i);
  assert.match(options[1][2], /rastra/i);
});

test('a shared category includes every spelling and still respects the publisher', async () => {
  const { reportFilters, categoryOptions, filterReports } = await import('../src/reports.ts');
  const rows = [
    { source: 'oag', category: 'Annual Report' },
    { source: 'mofa', category: 'Annual Reports' },
    { source: 'nrb', category: 'Annual reports' },
    { source: 'npc', category: ' ANNUAL  REPORTS ' },
    { source: 'npc', category: 'Annual progress report' },
  ].map(row => ({ ...row, publisher: publishers[row.source] }));
  const filters = reportFilters(rows);
  const options = categoryOptions(filters, '');
  assert.equal(options.length, 2);
  const [annual] = options.find(([, label]) => label === 'Annual Report');
  assert.deepEqual(filterReports(rows, '', annual, ''), rows.slice(0, 4));
  assert.deepEqual(filterReports(rows, '', annual, 'npc'), [rows[3]]);
  assert.deepEqual(categoryOptions(filters, 'mofa').map(([key]) => key), [annual]);
});

test('Nepali category variants share a filter without swallowing more specific categories', async () => {
  const { reportFilters, categoryOptions, filterReports } = await import('../src/reports.ts');
  const rows = ['प्रकाशन', 'प्रकाशनहरु', 'प्रकाशनहरू', 'स्वत : प्रकाशन', 'स्वतःप्रकाशन', 'स्वत: प्रकाशन']
    .map((category, i) => ({ category, source: i % 2 ? 'mof' : 'moics' }));
  const options = categoryOptions(reportFilters(rows), '');
  assert.equal(options.length, 2);
  assert.deepEqual(filterReports(rows, '', 'प्रकाशनहरू', ''), rows.slice(0, 3));
  assert.deepEqual(filterReports(rows, '', 'स्वतः प्रकाशन', ''), rows.slice(3));
});

test('NRB coverage follows the fiscal year and is searchable', async () => {
  const { fiscalMonths, filterReports } = await import('../src/reports.ts');
  const rows = await entries('data/reports');
  const three = rows.find(r => r.url.includes('subcategory=three-months'));
  assert.equal(fiscalMonths(three), 'Shrawan, Bhadra, Ashwin');
  assert.deepEqual(filterReports([three], 'ashwin', '', ''), [three]);
  assert.equal(fiscalMonths(rows.find(r => r.url.includes('subcategory=annual'))).split(', ').length, 12);
  for (const category of ['Nepal Summary Data Page', 'Database on Nepalese Economy', 'Monthly balance sheet',
    'National Pride Projects', 'Nepal Human Development Reports', 'Performance Audit Report']) {
    assert.ok(rows.some(r => r.category === category), category);
  }
});

test('report search normalizes each row once across repeated queries', async () => {
  const { filterReports } = await import('../src/reports.ts');
  let urlReads = 0;
  const report = {
    id: 'nrb-example',
    source: 'nrb',
    publisher: 'Nepal Rastra Bank',
    category: 'Macroeconomy',
    title: 'Monthly economic situation',
    date: '2026-09-01',
    get url() {
      urlReads += 1;
      return 'https://www.nrb.org.np/red/report/?subcategory=three-months';
    },
    fileUrl: 'https://www.nrb.org.np/red/report/example.pdf',
  };
  assert.deepEqual(filterReports([report], 'ashwin', '', ''), [report]);
  assert.equal(urlReads, 1);
  assert.deepEqual(filterReports([report], 'nrb economy', 'Macroeconomy', 'nrb'), [report]);
  assert.deepEqual(filterReports([report], 'baisakh', '', ''), []);
  assert.equal(urlReads, 1, 'later queries reuse the normalized search text');
});

test('government tables retain older pages and stop when a page repeats', async () => {
  const { found } = await collect('ird', [], async url => {
    if (!url.includes('/annual-reports/')) return load('');
    const n = Math.min(5, Number(new URL(url).searchParams.get('page') || 1));
    return load(`<div class="org-table-wrapper"><table><tbody><tr>
      <td>1</td><td>Annual report ${n}</td><td>मंसिर २०, २०८२, शनिबार १४:८</td>
      <td><a href="https://giwmscdnone.gov.np/media/${n}.pdf"></a></td>
      <td><a href="/content/${n}/"></a></td></tr></tbody></table></div>
      <a class="next__pagination"></a>`);
  });
  assert.equal(found.size, 5);
  assert.equal(publishedDate('July 23, 2026, 01:25 PM'), '2026-07-23');
});

test('one archive page can publish multiple distinct spreadsheets', async () => {
  const { found } = await collect('customs', [], async url => {
    if (url.endsWith('/category/fts-2080-081/')) return load(`
      <div class="category-1-grid"><div class="card__title"><a href="/content/45/">Trade</a></div></div>`);
    if (!url.endsWith('/content/45/')) return load('');
    return load(`<h1 class="news__title">Trade</h1>
      <div class="detail__page-inner-seperator"><p class="meta date">१६ भदौ, २०८३</p></div>
      <a href="${governmentCdn}/a.xlsx">Annual</a><a href="${governmentCdn}/b.xls">Monthly</a>
      <a href="${governmentCdn}/b.xls">Duplicate</a><a href="https://example.org/c.csv">Other</a>`);
  });
  assert.deepEqual([...found.values()].map(r => r.title), ['Trade · Annual', 'Trade · Monthly']);
});

test('compact search index and metadata chunks match full report filtering and hydration', async () => {
  const {
    buildReportMetaChunk, buildReportSearchIndex, filterReportIndices, filterReports, hydrateReport,
  } = await import('../src/reports.ts');
  const rows = await entries('data/reports');
  const search = buildReportSearchIndex(rows, 50);
  assert.equal(search.rows.length, rows.length);
  for (const [query, category, publisher] of [
    ['ashwin', '', ''],
    ['nrb economy', 'Macroeconomy', 'nrb'],
    ['प्रकाशन', 'प्रकाशनहरू', ''],
    ['', '', 'mof'],
    ['nonexistent-token-xyz', '', ''],
  ]) {
    const expected = filterReports(rows, query, category, publisher).map(r => r.id);
    const indices = filterReportIndices(search, query, category, publisher);
    const actual = indices.map(i => rows[i].id);
    assert.deepEqual(actual, expected, `${query}|${category}|${publisher}`);
  }
  const resourceIdx = rows.findIndex(r => r.resource);
  const sampleIndices = [0, resourceIdx].filter(i => i >= 0);
  for (const idx of sampleIndices) {
    const chunk = Math.floor(idx / search.chunkSize);
    const offset = idx % search.chunkSize;
    const meta = buildReportMetaChunk(rows, chunk, search.chunkSize)[offset];
    const { attachment: _ignored, ...expected } = rows[idx];
    assert.deepEqual(hydrateReport(search, idx, meta), expected);
  }
});

test('an updated data listing preserves earlier downloads from that page', () => {
  const old = { id: 'old', url: origins.nrb + '/nsdp/', date: '', resource: true, fileUrl: origins.nrb + '/old.xlsx' };
  const latest = { ...old, id: 'new', fileUrl: origins.nrb + '/new.xlsx' };
  assert.deepEqual(mergeReports([old], new Map([[latest.id, latest]])), [latest, old]);
});
