import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { isArcChart, resolveLabels, resolveValues } from '../src/charts.ts';
import { isReportFile, origins } from '../server/report-sources.ts';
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
  for (const source of ['mof', 'nso', 'nrb']) assert.ok(reports.some(r => r.source === source));
  for (const r of reports) {
    assert.ok(r.title && r.category && r.id.startsWith(r.source + '-'));
    assert.equal(new Date(r.date).toISOString().slice(0, 10), r.date);
    assert.ok(isReportFile(r.source, r.fileUrl), r.fileUrl);
    assert.equal(new URL(r.url).origin, origins[r.source]);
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
