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
  assert.deepEqual($('#district option:not([disabled])').toArray().map(o => o.attribs.value), populations.map(d => d.name).sort());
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
  const back = control(), reset = control(), summary = control();
  summary.querySelector = selector => {
    if (selector === '.summary') return summary;
    if (selector === '.reset-btn' && summary.innerHTML.includes('reset-btn')) return reset;
  };
  const panels = $('aside [data-name]').toArray().map(el => ({
    dataset: { name: el.attribs['data-name'] }, hidden: 'hidden' in el.attribs,
  }));
  const shapes = $('svg [data-district]').toArray().map(el => {
    const classes = new Set();
    return Object.assign(new EventTarget(), {
      dataset: { district: el.attribs['data-district'] },
      getAttribute: key => el.attribs[key],
      classList: {
        contains: key => classes.has(key),
        add: key => classes.add(key),
        remove: key => classes.delete(key),
        toggle: (key, enabled) => enabled ? classes.add(key) : classes.delete(key),
      },
    });
  });
  const outline = {
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
  };
  const svg = Object.assign(control(), {
    querySelector: selector => selector === '.active-outline' ? outline : undefined,
    querySelectorAll: selector => selector === '[data-district]' ? shapes : [],
  });
  const aside = { querySelectorAll: () => panels, classList: { toggle() {} } };
  const elements = {
    '#district': district, '#province': province, '#region': region, svg, aside,
    '#summary': summary, '.aside-back': back, '#map-data': { textContent: $('#map-data').text() },
  };
  const document = { querySelector: selector => elements[selector] };
  const window = new EventTarget();
  runInNewContext(script, { document, window });
  for (const [key, value] of Object.entries(restored)) elements['#' + key].value = value;
  window.dispatchEvent(new Event('pageshow'));
  return { province, region, district, panels, shapes, summary, outline, back, reset, svg };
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
  const { province, region, district, shapes, summary, outline } = mapControls();
  for (const p of ['', ...new Set(populations.map(row => row.province))]) {
    province.change(p);
    for (const r of ['', 'Tarai', 'Himal', 'Pahad']) {
      region.change(r);
      const rows = populations.filter(row => (!p || row.province === p) && (!r || row.region === r));
      const names = rows.map(row => row.name).sort();
      const visible = shapes.filter(shape => !shape.classList.contains('dimmed'));
      assert.deepEqual(visible.map(shape => shape.dataset.district).sort(), names);
      assert.deepEqual(district.options.map(o => o.value), p || r ? ['', ...names] : names);
      assert.equal(district.disabled, !rows.length);
      if (!p && !r) {
        assert.equal(district.value, 'Kathmandu');
        assert.ok(summary.hidden);
        continue;
      }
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
  const { province, region, district, shapes, summary, outline, back, reset, svg } = mapControls();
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
  assert.ok(summary.hidden && !back.hidden);
  back.dispatchEvent(new Event('click'));
  assert.ok(!summary.hidden && summary.focused && back.hidden);
  district.change('Taplejung');
  svg.dispatchEvent(new Event('click'));
  assert.ok(!summary.hidden);
  province.change('Madhesh');
  assert.ok(district.disabled);
  reset.dispatchEvent(new Event('click'));
  assert.equal(district.value, 'Taplejung');
  assert.equal(district.options.length, 77);
  assert.ok(!district.disabled && province.focused && summary.hidden);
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
