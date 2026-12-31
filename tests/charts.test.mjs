import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  arcSlicePath,
  buildHuePalette,
  computeNiceScale,
  formatChartValue,
  normalizeChartData,
  parseCsvLabels,
  parseCsvNumbers,
  smoothLinePath,
} from '../src/charts.ts';

let server;
let ReportChart;
let ReportChartGrid;
let ReportStats;
let ReportsSection;

test.before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  const chartMod = await server.ssrLoadModule('/src/components/ReportChart.tsx');
  ReportChart = chartMod.ReportChart;
  ReportChartGrid = chartMod.ReportChartGrid;
  ReportStats = chartMod.ReportStats;
  const reportsMod = await server.ssrLoadModule('/src/components/ReportsSection.tsx');
  ReportsSection = reportsMod.ReportsSection;
});

test.after(async () => {
  await server?.close();
});

test('CSV parsers handle whitespace, negatives, decimals, and invalid tokens', () => {
  assert.deepEqual(parseCsvLabels(' 2022 , 2023,, 2024 '), ['2022', '2023', '', '2024']);
  assert.deepEqual(parseCsvNumbers(' -2.4, 4.8, abc, 5.6, , 0 '), [-2.4, 4.8, null, 5.6, null, 0]);
});

test('buildHuePalette returns deterministic hex colors of requested length', () => {
  const palette = buildHuePalette('#B42343', 5);
  assert.equal(palette.length, 5);
  for (const hex of palette) {
    assert.match(hex, /^#[0-9a-f]{6}$/);
  }
  assert.deepEqual(palette, buildHuePalette('#B42343', 5));
});

test('formatChartValue supports prefix, suffix, decimals, compact notation, and non-finite fallback', () => {
  assert.equal(formatChartValue(4.86, { suffix: '%', decimals: 1 }), '4.9%');
  assert.equal(formatChartValue(1250000, { prefix: 'NPR ', compact: true, decimals: 1 }), 'NPR 1.3M');
  assert.equal(formatChartValue(Number.NaN, { prefix: '$' }), '—');
});

test('computeNiceScale handles positive, negative, mixed, equal, and empty datasets', () => {
  const mixed = computeNiceScale([-2.4, 5.6], { includeZero: true });
  assert.ok(mixed.min <= -2.4 && mixed.max >= 5.6);
  assert.ok(mixed.ticks.includes(0));

  const equal = computeNiceScale([4, 4, 4]);
  assert.ok(equal.min < 4 && equal.max > 4);

  const empty = computeNiceScale([]);
  assert.equal(empty.min, 0);
  assert.equal(empty.max, 1);
});

test('smoothLinePath and arcSlicePath generate valid SVG paths', () => {
  const pts = [
    { x: 0, y: 10 },
    { x: 50, y: 20 },
    { x: 100, y: 5 },
  ];
  assert.match(smoothLinePath(pts, 0), /^M 0 10 L 50 20 L 100 5$/);
  assert.match(smoothLinePath(pts, 0.35), /^M 0 10 C /);

  const fullDonut = arcSlicePath(100, 100, 80, 50, 0, Math.PI * 2);
  assert.equal((fullDonut.match(/A /g) ?? []).length, 4);

  const wedge = arcSlicePath(100, 100, 80, 0, 0, Math.PI / 2);
  assert.match(wedge, /^M 100 100 L 100 20 A 80 80/);
});

test('normalizeChartData pads labels/values and respects goalLine and negative bar zero baseline', () => {
  const normalized = normalizeChartData({
    type: 'bar',
    labels: '2022, 2023',
    datasets: [{ label: 'GDP', values: '-2.4, 4.8, 5.6' }],
    goalLine: { value: 7, label: 'Target' },
  });
  assert.deepEqual(normalized.labels, ['2022', '2023', 'Item 3']);
  assert.deepEqual(normalized.datasets[0].values, [-2.4, 4.8, 5.6]);
  assert.ok(normalized.scale.min <= -2.4);
  assert.ok(normalized.scale.max >= 7);
});

test('ReportChart renders all 6 chart types, goal line, legend, values list, and sparkline', () => {
  const types = ['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea'];
  for (const type of types) {
    const html = renderToStaticMarkup(
      React.createElement(ReportChart, {
        config: {
          type,
          title: `${type} sample`,
          description: 'Sample description',
          source: 'NSO Nepal',
          labels: ['A', 'B', 'C'],
          datasets: [
            { label: '2025', values: [12, 24, 18] },
            { label: '2026', values: [15, 21, 27] },
          ],
          goalLine: type === 'bar' || type === 'line' ? { value: 25, label: 'Goal' } : undefined,
          format: { suffix: '%', decimals: 1 },
        },
      }),
    );
    assert.match(html, /class="rc-card/);
    assert.match(html, new RegExp(`${type} sample`));
    assert.match(html, /<svg[^>]*role="group"/);
    assert.match(html, /role="graphics-symbol"[^>]*aria-label="A:/);
    assert.doesNotMatch(html, /role="status"/);
    assert.match(html, /Source: NSO Nepal/);
    if (type === 'bar' || type === 'line') {
      assert.match(html, /Goal \(25\.0%\)/);
      assert.match(html, /rc-legend/);
    }
    if (type === 'pie' || type === 'doughnut' || type === 'polarArea') {
      assert.match(html, /rc-values-list/);
    }
    if (type === 'doughnut') {
      assert.match(html, /Total/);
    }
  }

  const spark = renderToStaticMarkup(
    React.createElement(ReportChart, {
      config: {
        type: 'line',
        labels: ['1', '2', '3'],
        datasets: [{ label: 'Trend', values: [3, 5, 4] }],
        display: { sparkline: true },
      },
    }),
  );
  assert.match(spark, /class="rc-sparkline"/);
  assert.match(spark, /role="img"/);
  assert.doesNotMatch(spark, /tabindex/i);
  assert.doesNotMatch(spark, /rc-header|rc-legend|rc-values-list/);
});

test('ReportChart handles empty arc data gracefully and ReportStats/ReportChartGrid render', () => {
  const emptyArc = renderToStaticMarkup(
    React.createElement(ReportChart, {
      config: {
        type: 'pie',
        title: 'Empty Pie',
        labels: ['A', 'B'],
        datasets: [{ label: 'Zero', values: [0, 0] }],
      },
    }),
  );
  assert.match(emptyArc, /No data to display\./);

  const statsHtml = renderToStaticMarkup(
    React.createElement(ReportStats, {
      stats: [{ label: 'GDP Growth', value: '4.9%', delta: '+0.6 pp', trend: 'up', sparkline: [2, 3, 4.9] }],
    }),
  );
  assert.match(statsHtml, /GDP Growth/);
  assert.match(statsHtml, /rc-stat-delta--up/);
  assert.match(statsHtml, /rc-sparkline/);

  const gridHtml = renderToStaticMarkup(
    React.createElement(ReportChartGrid, {
      charts: [
        { type: 'bar', span: 2, labels: ['A', 'B'], datasets: [{ label: 'X', values: [1, 2] }] },
      ],
    }),
  );
  assert.match(gridHtml, /is-span-2/);

  const barHtml = renderToStaticMarkup(
    React.createElement(ReportChart, {
      config: {
        type: 'bar',
        title: 'GDP Growth',
        labels: ['2020', '2021', '2022'],
        datasets: [{ label: 'GDP', values: [-2.4, 4.8, 5.6], color: '#B42343' }],
        format: { suffix: '%', decimals: 1 },
        display: { showValues: true },
      },
    }),
  );
  assert.match(barHtml, /<linearGradient/);
  assert.match(barHtml, /class="rc-bv"[^>]*>-2\.4%/);
  assert.match(barHtml, /class="rc-bv"[^>]*>5\.6%/);
  assert.match(barHtml, /class="rc-z"/);
});

test('ReportsSection shows the accessible Paripatra mark while publications load', () => {
  const html = renderToStaticMarkup(React.createElement(ReportsSection));
  assert.match(html, /role="status" aria-label="Loading reports"/);
  assert.match(html, /folio-brand-stroke--2/);
});

test('pie slice spacing preserves small categories and explicit colors', () => {
  const config = {
    type: 'pie',
    labels: ['Main', 'Other'],
    format: { decimals: 1 },
    datasets: [{ label: 'Share', values: [99.9, 0.1] }],
    segmentColors: ['#124578', '#CE3467'],
  };
  const html = renderToStaticMarkup(React.createElement(ReportChart, { config }));
  assert.match(html, /<path[^>]*fill="#CE3467"/);
  assert.match(html, /Other: 0.1/);
});

test('directory search combines source, category and title and PDF citations retain their page', async () => {
  const { filterReports } = await server.ssrLoadModule('/src/reports.ts');
  const { Sources, Directory } = await server.ssrLoadModule('/src/components/ReportsSection.tsx');
  const report = { id: 'mof-example', title: 'Economic Survey 2025/26', category: 'Economic survey',
    source: 'mof', publisher: 'Ministry of Finance', date: '2026-09-01', url: 'https://mof.gov.np/', fileUrl: 'https://mof.gov.np/report.pdf' };
  assert.deepEqual(filterReports([report], 'finance SURVEY', 'Economic survey', 'mof'), [report]);
  assert.deepEqual(filterReports([report], '2025', '', 'nrb'), []);
  assert.deepEqual(filterReports([report], '', 'Statistics', ''), []);
  const html = renderToStaticMarkup(React.createElement(Directory, { reports: [report] }));
  assert.match(html, /<input[^>]*id="publisher"[^>]*aria-autocomplete="list"/);
  assert.match(html, /<input[^>]*id="category"[^>]*aria-autocomplete="list"/);
  assert.match(html, /Economic Survey 2025/);
  assert.match(html, /Ministry of Finance/);
  const citation = renderToStaticMarkup(React.createElement(Sources, { report, page: 14 }));
  assert.match(citation, /aria-haspopup="dialog"/);
  assert.match(citation, /PDF · Page 14/);
});

test('preview directory keeps complete filters and show more before the full directory loads', async () => {
  const { Directory } = await server.ssrLoadModule('/src/components/ReportsSection.tsx');
  const { reportFilters } = await server.ssrLoadModule('/src/reports.ts');
  const report = { id: 'mof-preview', title: 'Preview report', category: 'Annual Report', source: 'mof',
    publisher: 'Ministry of Finance', date: '2026-09-01', url: 'https://mof.gov.np/',
    fileUrl: 'https://mof.gov.np/report.pdf' };
  const html = renderToStaticMarkup(React.createElement(Directory, {
    index: { total: 11464, ...reportFilters([report]), items: [report] },
  }));
  assert.match(html, /Preview report/);
  assert.match(html, /11464 results/);
  assert.match(html, /id="publisher"[^>]*aria-autocomplete="list"/);
  assert.match(html, /id="category"[^>]*aria-autocomplete="list"/);
  assert.match(html, />Show more</);
});

test('returning to Reports renders cached publications immediately after a successful load', async t => {
  const { directory: { load: loadReports, read: getCachedReports } } = await server.ssrLoadModule('/src/reports.ts');
  const signal = new AbortController().signal;
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(loadReports(signal), /directory unavailable/);
  assert.equal(getCachedReports(), undefined);
  request.mock.mockImplementation(async url => Response.json([{
    id: String(url), title: 'Cached survey', date: '2026-09-01', source: 'mof', category: 'Economy',
  }]));
  const reports = await loadReports(signal);
  const calls = request.mock.callCount();
  assert.equal(calls, 2, 'one failed request and one successful retry');
  assert.equal(request.mock.calls[1].arguments[0], '/data/reports.json');
  assert.equal(await loadReports(signal), reports);
  const html = renderToStaticMarkup(React.createElement(ReportsSection));
  assert.match(html, /Cached survey/);
  assert.doesNotMatch(html, /Loading reports/);
  assert.equal(request.mock.callCount(), calls);
  const later = Date.now() + 301_000;
  t.mock.method(Date, 'now', () => later);
  assert.equal(getCachedReports(), undefined);
  await loadReports(signal);
  assert.equal(request.mock.callCount(), calls + 1);
});

test('blank and invalid observations stay in place without inventing zeros', () => {
  const config = {
    type: 'line', labels: '2023,2024,2025',
    datasets: [{ label: 'Growth', values: '4.2,,5.6' }], format: { decimals: 1 },
  };
  assert.deepEqual(normalizeChartData(config).datasets[0].values, [4.2, null, 5.6]);
  const short = normalizeChartData({ ...config, datasets: [{ label: 'Test', values: [0, NaN] }] });
  assert.deepEqual(short.datasets[0].values, [0, null, null]);
  const render = type => renderToStaticMarkup(React.createElement(ReportChart, { config: { ...config, type } }));
  const line = render('line');
  assert.doesNotMatch(line, /class="rc-line"/, 'no connection across the gap');
  assert.equal((line.match(/<circle /g) ?? []).length, 2);
  for (const type of ['line', 'bar', 'radar']) {
    const html = render(type);
    assert.match(html, /2024: Growth unavailable/);
    assert.match(html, /2025: Growth 5.6/);
    assert.doesNotMatch(html, /NaN|Infinity/);
  }
  assert.equal(render('bar').match(/class="rc-bar"/g).length, 2);
  assert.match(render('pie'), /Incomplete data/);
});

test('line and area paths split at gaps and edge hit regions do not overlap', () => {
  const html = renderToStaticMarkup(React.createElement(ReportChart, { config: {
    type: 'line', labels: 'A,B,C,D,E', datasets: [{ label: 'Count', values: [1, 2, null, 3, 4] }],
    goalLine: { value: 5, label: 'लक्ष्य' },
  } }));
  assert.equal(html.match(/class="rc-line"/g).length, 2);
  assert.equal(html.match(/fill="url\(#g/g).length, 2);
  const hits = [...html.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*class="rc-h"/g)];
  assert.equal(hits.length, 5);
  for (let i = 1; i < hits.length; i++) {
    assert.equal(+hits[i-1][1] + +hits[i-1][2], +hits[i][1]);
  }
  assert.equal(hits[0][2], hits.at(-1)[2]);
  assert.match(html, /<foreignObject [^>]*y="[\d.]+".*लक्ष्य/);
});

test('very small ticks remain distinct and a zero-only bar scale starts at zero', () => {
  const tiny = computeNiceScale([0, 5e-110]);
  assert.ok(tiny.ticks.length >= 2 && tiny.ticks.every(Number.isFinite));
  assert.equal(new Set(tiny.ticks).size, tiny.ticks.length);
  const scale = computeNiceScale([0, 0], { includeZero: true });
  assert.deepEqual([scale.min, scale.max], [0, 1]);
});

test('default goal and delta colors meet 4.5:1 contrast in both themes', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile('src/styles.css', 'utf8');
  const hex = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
  const luminance = rgb => rgb.map(v => v / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
  for (const [selector, background] of [[':root', '#ffffff'], ["html[data-theme='dark']", '#1C1C1C']]) {
    const theme = css.slice(css.indexOf(selector)).split('}')[0];
    for (const token of ['--rc-up', '--error', '--primary']) {
      const fg = hex(theme.match(new RegExp(token + ': (#[0-9a-f]{6})', 'i'))[1]);
      const tint = token === '--primary' ? 0 : 0.09;
      const bg = hex(background).map((v, i) => v * (1 - tint) + fg[i] * tint);
      const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
      assert.ok((high + .05) / (low + .05) >= 4.5, selector + ' ' + token);
    }
  }
});
