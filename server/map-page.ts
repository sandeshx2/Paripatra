import paths from '../src/district-paths.json' with { type: 'json' };
import populations from '../src/district-populations.json' with { type: 'json' };
import local from '../src/district-local.json' with { type: 'json' };
import seats from '../src/district-seats.json' with { type: 'json' };

const colors: Record<string, string> = {
  Koshi: '#6fc5b0',
  Madhesh: '#f2b462',
  Bagmati: '#81adea',
  Gandaki: '#e08bb8',
  Lumbini: '#e99185',
  Karnali: '#77c1d9',
  Sudurpashchim: '#a5c776',
};
const regions = ['Himal', 'Pahad', 'Tarai'];

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function results(data: Record<string, number>) {
  return Object.entries(data).map(([party, count]) =>
    `<li>${escapeHtml(party)}<b>${count}</b></li>`).join('');
}

function swatch(name: string) {
  return `<i style="--color:${colors[name]}"></i>${escapeHtml(name)}`;
}

function option(name: string) {
  const label = escapeHtml(name);
  return `<option value="${label}">${label}</option>`;
}

export function renderMap(html: string) {
  const federalByDistrict = new Map(Object.entries(seats));
  const localByDistrict = new Map(Object.entries(local));
  const districts = populations.map(row => {
    const federal = federalByDistrict.get(row.name);
    const mayors = localByDistrict.get(row.name);
    if (!federal || !mayors || !colors[row.province] || !regions.includes(row.region)) {
      throw new Error(`Incomplete map data for ${row.name}`);
    }
    return { ...row, seats: federal, local: mayors };
  });
  const number = new Intl.NumberFormat('en-US');
  const byName = new Map(districts.map(row => [row.name, row]));
  const maxPopulation = Math.max(...districts.map(row => row.population));
  const minPopulation = Math.min(...districts.map(row => row.population));
  const flagDefs = [
    { key: 'high', label: 'Most populated', rows: districts.filter(row => row.population === maxPopulation) },
    { key: 'low', label: 'Least populated', rows: districts.filter(row => row.population === minPopulation) },
  ];
  const flagsByDistrict = new Map<string, Array<{ key: string; label: string }>>();
  for (const { key, label, rows } of flagDefs) {
    for (const row of rows) {
      const list = flagsByDistrict.get(row.name) ?? [];
      list.push({ key, label });
      flagsByDistrict.set(row.name, list);
    }
  }
  const outlines = paths.map(({ name, path }) => {
    const district = byName.get(name);
    if (!district) throw new Error(`Missing census record for ${name}`);
    return `<path data-district="${escapeHtml(name)}" fill="${colors[district.province]}" d="${escapeHtml(path)}"/>`;
  });
  const panels = districts.map(({ name, province, region, population, seats, local }) => {
    const flags = flagsByDistrict.get(name) ?? [];
    const flagHtml = flags.length
      ? `<div class="flags">${flags.map(({ key, label }) => `<span class="flag flag-${key}">${escapeHtml(label)}</span>`).join('')}</div>`
      : '';
    return `
    <section data-name="${escapeHtml(name)}" hidden>
      <div class="province">${swatch(province)} · ${region}</div>
      <h2>${escapeHtml(name)}</h2>${flagHtml}
      <p>Population · 2021 census</p>
      <strong>${number.format(population)}</strong>
      <h3>Federal seats won · 2026</h3>
      <ul class="seats">${results(seats)}</ul>
      <h3>Mayors and chairs elected · 2022</h3>
      <ul>${results(local)}</ul>
    </section>`;
  });
  const payload = JSON.stringify({ colors, districts }).replaceAll('<', '\\u003c');
  return html
    .replace('<!--provinces-->', () => Object.keys(colors).map(name => option(name)).join(''))
    .replace('<!--regions-->', () => regions.map(name => option(name)).join(''))
    .replace('<!--districts-->', () => [...byName.keys()].sort().map(name => option(name)).join(''))
    .replace('<!--outlines-->', () => outlines.join(''))
    .replace('<!--legend-->', () => Object.keys(colors).map(name => `<li><button type="button" value="${escapeHtml(name)}" aria-pressed="false">${swatch(name)}</button></li>`).join(''))
    .replace('<!--panels-->', () => panels.join(''))
    .replace('<!--data-->', () => payload);
}
