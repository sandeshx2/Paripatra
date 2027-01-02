import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { load } from 'cheerio';
import { renderMap } from '../server/map-page.ts';
import paths from '../src/district-paths.json' with { type: 'json' };
import populations from '../src/district-populations.json' with { type: 'json' };
import local from '../src/district-local.json' with { type: 'json' };
import seats from '../src/district-seats.json' with { type: 'json' };

test('all district outlines have census, region and constituency data', () => {
  const districts = Object.keys(seats).sort();
  assert.equal(districts.length, 77);
  for (const rows of [paths, populations]) {
    assert.deepEqual(rows.map(row => row.name).sort(), districts);
  }
  assert.equal(new Set(populations.map(row => row.province)).size, 7);
  assert.equal(populations.reduce((sum, row) => sum + row.population, 0), 29164578);
  const byRegion = { Himal: [16, 1772948], Pahad: [40, 11757624], Tarai: [21, 15634006] };
  for (const [region, [count, total]] of Object.entries(byRegion)) {
    const rows = populations.filter(row => row.region === region);
    assert.equal(rows.length, count);
    assert.equal(rows.reduce((sum, row) => sum + row.population, 0), total);
  }
  assert.deepEqual(Object.keys(local).sort(), districts);
  for (const [results, total] of [[seats, 165], [local, 753]]) {
    assert.equal(Object.values(results).flatMap(Object.values).reduce((a, b) => a + b), total);
  }
  for (const { path } of paths) assert.match(path, /^M.+z$/i);
});

const html = renderMap(await readFile(new URL('../map.html', import.meta.url), 'utf8'));
const $ = load(html);
const script = $('script').last().text();

test('map page joins all districts to the right paths, options, panels and results', () => {
  const data = JSON.parse($('#map-data').text());
  assert.deepEqual(data.districts, populations.map(row => ({
    ...row, seats: seats[row.name], local: local[row.name],
  })));
  assert.deepEqual($('#district option:not([value=""])').toArray().map(o => o.attribs.value), populations.map(d => d.name).sort());
  assert.equal($('svg path[data-district]').length, 77);
  assert.ok($('svg path').last().hasClass('active-outline'));
  for (const row of populations) {
    assert.equal($(`[data-district="${row.name}"]`).attr('fill'), data.colors[row.province]);
    const panel = $(`[data-name="${row.name}"]`);
    assert.equal(panel.find('strong').text(), row.population.toLocaleString('en-US'));
    assert.equal(panel.find('h2').text(), row.name);
    assert.ok(panel.find('.province').text().includes(row.region));
  }
});

// Run the shipped event handlers against the options and geometry emitted by the renderer.
function mapControls(restored = {}) {
  const control = () => Object.assign(new EventTarget(), {
    value: '', focus() { this.focused = true; },
    change(value) { this.value = value; this.dispatchEvent(new Event('change')); },
  });
  const province = control(), region = control(), district = control();
  district.options = $('#district option').toArray().map(o => ({
    value: o.attribs.value,
    remove() { district.options = district.options.filter(option => option !== this); },
  }));
  district.replaceChildren = function (...options) { this.options = options; this.value = options[0].value; };
  const reset = control(), summary = control();
  summary.querySelector = selector => {
    if (selector === '.summary') return summary;
    if (selector === '.reset-btn' && summary.innerHTML.includes('reset-btn')) return reset;
  };
  const panels = $('aside [data-name]').toArray().map(el => ({
    dataset: { name: el.attribs['data-name'] }, hidden: 'hidden' in el.attribs,
  }));
  const classList = () => {
    const classes = new Set();
    return {
      contains: key => classes.has(key),
      add: key => classes.add(key),
      remove: key => classes.delete(key),
      toggle: (key, enabled) => enabled ? classes.add(key) : classes.delete(key),
    };
  };
  const shapes = $('svg [data-district]').toArray().map(el => Object.assign(new EventTarget(), {
    dataset: { district: el.attribs['data-district'] },
    getAttribute: key => el.attribs[key],
    classList: classList(),
  }));
  const outline = {
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
  };
  const svg = Object.assign(control(), {
    classList: classList(),
    querySelector: selector => selector === '.active-outline' ? outline : undefined,
    querySelectorAll: selector => selector === '[data-district]' ? shapes : [],
  });
  const aside = { querySelectorAll: () => panels, classList: { toggle() {} } };
  const csvPrompt = Object.assign(control(), {
    style: {}, offsetWidth: 266, offsetHeight: 90, scrollHeight: 88,
    matches: selector => selector === ':popover-open' && Boolean(csvPrompt.open),
    hidePopover() { csvPrompt.open = false; },
  });
  const csvDescription = { textContent: '' };
  const confirmDownload = control();
  const download = Object.assign(control(), {
    getBoundingClientRect: () => ({ top: 100, bottom: 136, left: 400, right: 526 }),
  });
  const elements = {
    '#download': download, '#csv-confirm': csvPrompt, '#csv-description': csvDescription,
    '#confirm-download': confirmDownload, '#district': district, '#province': province, '#region': region, 'main svg': svg, aside,
    '#summary': summary, '#map-data': { textContent: $('#map-data').text() },
  };
  const legend = $('#legend button').toArray().map(el => Object.assign(control(), {
    value: el.attribs.value, setAttribute(key, value) { this[key] = value; },
  }));
  const saved = [];
  const createdUrls = [];
  const document = {
    documentElement: { clientWidth: 1150, clientHeight: 760 },
    querySelector: selector => elements[selector],
    querySelectorAll: () => legend,
    createElement: () => ({ click() { saved.push({ download: this.download, href: this.href }); } }),
  };
  const window = new EventTarget();
  const context = {
    document, window, Blob, setTimeout: () => 0,
    URL: { createObjectURL: blob => { const url = 'blob:' + createdUrls.length; createdUrls.push(blob); return url; }, revokeObjectURL() {} },
  };
  runInNewContext(script, context);
  for (const [key, value] of Object.entries(restored)) elements['#' + key].value = value;
  window.dispatchEvent(new Event('pageshow'));
  return {
    csv: context.districtCsv, download, csvPrompt, csvDescription, confirmDownload,
    saved, createdUrls, legend, province, region, district, panels, shapes, summary, outline, reset, svg,
  };
}

const enter = pointerType => Object.assign(new Event('pointerenter'), { pointerType });

test('rapid mouse entries update the district in the same event without delaying touch clicks', () => {
  const { district, panels, shapes, outline } = mapControls();
  for (const shape of shapes) {
    shape.dispatchEvent(enter('mouse'));
    assert.equal(district.value, shape.dataset.district);
    assert.equal(outline.d, shape.getAttribute('d'));
    assert.deepEqual(shapes.filter(s => s.classList.contains('active')), [shape]);
    assert.deepEqual(panels.filter(panel => !panel.hidden).map(panel => panel.dataset.name), [district.value]);
  }
  shapes[0].dispatchEvent(enter('touch'));
  assert.equal(district.value, shapes.at(-1).dataset.district);
  shapes[0].dispatchEvent(new Event('click'));
  assert.equal(district.value, shapes[0].dataset.district);
});

test('all province and region combinations agree across map, picker and combined totals', () => {
  const { province, region, district, shapes, summary, outline, download } = mapControls();
  for (const p of ['', ...new Set(populations.map(row => row.province))]) {
    province.change(p);
    for (const r of ['', 'Tarai', 'Himal', 'Pahad']) {
      region.change(r);
      const rows = populations.filter(row => (!p || row.province === p) && (!r || row.region === r));
      const names = rows.map(row => row.name).sort();
      const visible = shapes.filter(shape => !shape.classList.contains('dimmed'));
      assert.deepEqual(visible.map(shape => shape.dataset.district).sort(), names);
      assert.deepEqual(district.options.map(o => o.value), ['', ...names]);
      assert.equal(district.disabled, !rows.length);
      assert.equal(download.disabled, !rows.length);
      assert.equal(outline.d, undefined);
      assert.equal(district.value, '');
      assert.ok(!summary.hidden);
      const view = load(summary.innerHTML);
      assert.equal(view('.summary[tabindex="0"]').length, 1);
      if (!rows.length) {
        assert.equal(view('.reset-btn').length, 1);
        continue;
      }
      assert.equal(view('strong').text(), rows.reduce((total, row) => total + row.population, 0).toLocaleString('en-US'));
      for (const [index, results] of [seats, local].entries()) {
        const expected = names.flatMap(name => Object.values(results[name])).reduce((a, b) => a + b);
        assert.equal(Number(view('h3 span').eq(index).text()), expected);
      }
    }
  }
});

test('filtered districts cannot be activated and summary and reset controls restore focus', () => {
  const { province, region, district, shapes, summary, outline, reset, svg } = mapControls();
  province.change('Koshi');
  region.change('Himal');
  const excluded = shapes.find(shape => shape.dataset.district === 'Khotang');
  excluded.dispatchEvent(enter('mouse'));
  excluded.dispatchEvent(new Event('click'));
  district.change('Khotang');
  assert.equal(district.value, '');
  assert.ok(!summary.hidden);
  assert.equal(outline.d, undefined);
  district.change('Solukhumbu');
  assert.ok(summary.hidden);
  district.change('Taplejung');
  svg.dispatchEvent(new Event('click'));
  assert.ok(!summary.hidden);
  province.change('Madhesh');
  assert.ok(district.disabled);
  reset.dispatchEvent(new Event('click'));
  assert.equal(district.value, '');
  assert.equal(district.options.length, 78);
  assert.ok(!district.disabled && province.focused && !summary.hidden);
  assert.equal(region.value, '');
  assert.equal(province.value, '');
});

test('history restoration synchronizes the filters, active district and combined view', () => {
  const restored = mapControls({ province: 'Koshi', region: 'Himal', district: 'Taplejung' });
  assert.equal(restored.district.options.length, 4);
  assert.equal(restored.district.value, 'Taplejung');
  assert.ok(restored.summary.hidden);
  assert.equal(restored.shapes.filter(shape => shape.classList.contains('dimmed')).length, 74);
  const combined = mapControls({ province: 'Bagmati', region: 'Pahad', district: '' });
  assert.equal(combined.district.value, '');
  assert.ok(!combined.summary.hidden);
});

test('mouse exit restores totals, touch selection persists and legend toggles preserve region', () => {
  const { legend, region, province, shapes, summary, district } = mapControls();
  assert.equal(load(summary.innerHTML)('strong').text(), '29,164,578');
  const shape = shapes.find(s => s.dataset.district === 'Taplejung');
  shape.dispatchEvent(enter('mouse'));
  shape.dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'mouse' }));
  assert.equal(district.value, '');
  assert.ok(!summary.hidden);
  region.change('Himal');
  const koshi = legend.find(button => button.value === 'Koshi');
  koshi.dispatchEvent(new Event('click'));
  assert.equal(province.value, 'Koshi');
  assert.equal(koshi['aria-pressed'], 'true');
  assert.equal(load(summary.innerHTML)('strong').text(), '383,482');
  shape.dispatchEvent(Object.assign(new Event('click'), { pointerType: 'touch' }));
  shape.dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'touch' }));
  assert.equal(district.value, 'Taplejung');
  koshi.dispatchEvent(new Event('click'));
  assert.equal(province.value, '');
  assert.equal(region.value, 'Himal');
  assert.equal(load(summary.innerHTML)('strong').text(), '1,772,948');
});

test('CSV keeps stable party columns and quotes names with commas', () => {
  const { csv } = mapControls();
  const rows = JSON.parse($('#map-data').text()).districts;
  const all = csv(rows).trimEnd().split('\r\n');
  assert.equal(all.length, 78);
  assert.match(all[0], /"Mayors and chairs .+ - Janata Samajwadi Party, Nepal"/);
  const single = csv(rows.filter(row => row.name === 'Kathmandu')).trimEnd().split('\r\n');
  assert.equal(single[0], all[0]);
  assert.equal(single.length, 2);
  assert.match(single[1], /^"Kathmandu","Bagmati","Pahad",2041587,10,/);
});

test('CSV confirmation refreshes on open, snapshots scope, cancels empty sets and tracks active state', async () => {
  const {
    csvPrompt, csvDescription, confirmDownload, saved, createdUrls,
    province, region, district, shapes, svg,
  } = mapControls();
  const toggleEvent = (type, newState) => Object.assign(new Event(type, { cancelable: type === 'beforetoggle' }), { newState });

  assert.ok(!svg.classList.contains('has-active'));
  shapes[0].dispatchEvent(enter('mouse'));
  assert.ok(svg.classList.contains('has-active'));
  shapes[0].dispatchEvent(Object.assign(new Event('pointerleave'), {
    pointerType: 'mouse', relatedTarget: { matches: () => true },
  }));
  assert.equal(district.value, shapes[0].dataset.district);
  shapes[0].dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'mouse' }));
  assert.ok(!svg.classList.contains('has-active'));

  // Opening via beforetoggle/toggle reflects current filters and positions synchronously.
  province.change('Koshi');
  region.change('Himal');
  csvPrompt.dispatchEvent(toggleEvent('beforetoggle', 'open'));
  assert.equal(csvDescription.textContent, 'Download Himal region of Koshi Province (3 districts)?');
  csvPrompt.open = true;
  csvPrompt.dispatchEvent(toggleEvent('toggle', 'open'));
  assert.equal(csvPrompt.style.top, '142px');
  assert.equal(csvPrompt.style.left, '260px');

  // Even if active district changes before confirm, the saved CSV matches the prompt text.
  district.change('Taplejung');
  confirmDownload.dispatchEvent(new Event('click'));
  confirmDownload.dispatchEvent(new Event('click'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].download, 'nepal-koshi-himal.csv');
  assert.equal((await createdUrls[0].text()).trimEnd().split('\r\n').length, 4);
  csvPrompt.open = false;
  csvPrompt.dispatchEvent(toggleEvent('toggle', 'closed'));

  // Empty filter combinations cancel popover opening.
  province.change('Madhesh');
  const blocked = toggleEvent('beforetoggle', 'open');
  csvPrompt.dispatchEvent(blocked);
  assert.ok(blocked.defaultPrevented);
});

test('responsive 2-column control grid avoids fixed track overflow', () => {
  const style = $('style').text();
  assert.match(style, /@media\s*\(max-width:\s*700px\)\s*\{\s*\.controls\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1\.2fr\)\s*minmax\(0,\s*1fr\)/);
});

test('touch selection uses a single stable district outline without native tap shading', () => {
  const mobile = html.match(/@media \(max-width: 820px\), \(hover: none\), \(pointer: coarse\) \{([\s\S]*?)\n      \}/)?.[1];
  assert.match(mobile, /-webkit-tap-highlight-color: transparent/);
  assert.match(mobile, /path\[data-district\] \{ transition: none/);
  assert.match(mobile, /path\.active-outline \{ vector-effect: non-scaling-stroke/);
});

test('population flags mark only Kathmandu and Manang in the detail panel', () => {
  assert.equal($('.aside-back').length, 0);
  assert.equal($('#map-flags').length, 0);
  assert.deepEqual($('[data-name] .flag').toArray().map(el => [
    $(el).closest('[data-name]').attr('data-name'),
    $(el).text(),
  ]), [
    ['Kathmandu', 'Most populated'],
    ['Manang', 'Least populated'],
  ]);
});
