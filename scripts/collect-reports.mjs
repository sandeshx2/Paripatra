import categories from './report-categories.json' with { type: 'json' };
import { load } from 'cheerio';
import NepaliDate from 'nepali-date-converter';
import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { origins, isReportFile, governmentCdn, publishers } from '../server/report-sources.ts';

const macro = origins.nrb + '/category/current-macroeconomic-situation/?department=red';
const clean = (text) => text.replace(/\s+/g, ' ').trim();
const months = [
  'बैशाख|वैशाख',
  'जेठ|जेष्ठ',
  'असार|आषाढ',
  'साउन|श्रावण',
  'भदौ|भाद्र',
  'असोज|आश्विन',
  'कात्तिक|कार्तिक',
  'मंसिर|मङ्सिर',
  'पुष|पौष|पुस',
  'माघ',
  'फागुन|फाल्गुण',
  'चैत|चैत्र',
];

export function publishedDate(raw) {
  const english = clean(raw).match(/^[A-Za-z]+ \d{1,2}, \d{4}/);
  if (english) return new Date(english[0] + ' UTC').toISOString().slice(0, 10);
  const parts = clean(raw)
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .replace(/^(\S+) (\d+), (\d{4}).*$/, '$2 $1, $3')
    .match(/^(\d+) (\S+), (\d{4})$/);
  if (!parts) throw Error('Unknown publication date: ' + raw);
  const index = months.findIndex((names) => names.split('|').includes(parts[2]));
  if (index < 0) throw Error('Unknown BS month: ' + parts[2]);
  const { year, month, date } = new NepaliDate(+parts[3], index, +parts[1]).getAD();
  return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
}

function official(link, base) {
  if (!link?.trim()) throw Error('Missing source URL');
  const url = new URL(link, base);
  if (url.origin !== new URL(base).origin || url.username || url.password)
    throw Error('Unexpected source URL');
  return url.href;
}

// Limit redirects and retry the whole read once for transient failures.
export async function request(url, delay = pause) {
  for (let hop = 0; hop <= 3; hop++) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (hop > 0 || attempt > 0) await delay(350);
      let response;
      try {
        response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
        if (response.ok) return await response.text();
      } catch (err) {
        if (!attempt) continue;
        throw Error(url + ': ' + (err.cause?.message || err.message));
      }
      await response.body?.cancel();
      const { status } = response;
      if ([301, 302, 303, 307, 308].includes(status)) {
        url = official(response.headers.get('location'), url);
        break;
      }
      if (attempt || (status < 500 && status !== 429)) throw Error(url + ': HTTP ' + status);
    }
  }
  throw Error('Too many redirects: ' + url);
}

const page = async (url) => load(await request(url));

export function parseGovernmentPage($, url, category) {
  const title = clean($('h1.news__title').first().text());
  if (!title) return;
  const source = Object.keys(origins).find(key => origins[key] === new URL(url).origin);
  const embedded = $('script')
    .text()
    .match(/\bvar\s+pdf\s*=\s*['"]([^'"]+)['"]/)?.[1];
  const links = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href'));
  for (const raw of [embedded, ...links]) {
    if (!raw || !URL.canParse(raw, url)) continue;
    const fileUrl = new URL(raw, url).href;
    if (!isReportFile(source, fileUrl)) continue;
    return {
      title,
      category,
      url,
      fileUrl,
      date: publishedDate($('.detail__page-inner-seperator .meta.date').first().text()),
    };
  }
}

// Some archives put the entire fiscal year's spreadsheets on one detail page.
export function governmentAttachments($, url, category, source) {
  const primary = parseGovernmentPage($, url, category);
  const items = primary ? [primary] : [];
  const seen = new Set(items.map(r => r.fileUrl));
  const title = clean($('h1.news__title').first().text());
  if (!title) return items;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href');
    if (!URL.canParse(href, url)) continue;
    const file = new URL(href, url);
    if (file.origin !== governmentCdn || file.username || file.password || seen.has(file.href)) continue;
    const resource = /\.(xlsx?|csv)$/i.test(file.pathname);
    if (!resource && !isReportFile(source, file.href)) continue;
    const name = clean($(a).text()) || file.pathname.split('/').pop();
    seen.add(file.href);
    items.push({
      title: title === name ? title : title + ' · ' + name,
      date: primary?.date ?? publishedDate($('.detail__page-inner-seperator .meta.date').first().text()),
      category, url, fileUrl: file.href, resource, attachment: true,
    });
  }
  return items;
}

export function parseBankPage($, url, warn = console.warn) {
  const items = [];
  for (const row of $('.card-bt-section li').has('.icon-pdf').toArray()) {
    try {
      const a = $(row).find('.text-primary a').first();
      const title = clean(a.text());
      const fileUrl = official(a.attr('href'), url);
      if (!title || !isReportFile('nrb', fileUrl)) throw Error('Invalid NRB attachment');
      const date = new Date(clean($(row).find('.text-muted').first().text()) + ' UTC')
        .toISOString()
        .slice(0, 10);
      items.push({ title, category: 'Macroeconomy', url, fileUrl, date });
    } catch (err) {
      warn('Skipping NRB row on ' + url + ': ' + err.message);
    }
  }
  return items;
}

export function bankDownloads($, url, category) {
  const resources = [];
  $('.card-bt-section li').each((_, row) => {
    const title = clean($(row).find('.text-primary a').first().text());
    const date = new Date(clean($(row).find('.text-muted').first().text()) + ' UTC');
    if (!title || isNaN(date.getTime())) return;
    $(row).find('a[href]').each((_, a) => {
      const raw = $(a).attr('href');
      if (!/\.(?:xlsx?|csv)$/i.test(raw)) return;
      const fileUrl = official(raw, url);
      resources.push({ title, category, url, fileUrl, date: date.toISOString().slice(0, 10), resource: true });
    });
  });
  return resources;
}

export async function collect(source, old, readPage = page) {
  const found = new Map();
  const known = new Map(old.filter(item => !item.attachment).map((item) => [item.url, item]));
  const refresh = process.argv.includes('--refresh');
  let failed = false;
  function warn(message) {
    failed = true;
    console.warn(source, message);
  }
  async function attempt(fn) {
    try {
      return await fn();
    } catch (err) {
      warn(err.message);
    }
  }
  function add(item) {
    if (!item?.title) return;
    const key = item.attachment || ['nrb', 'oag'].includes(source) ? item.fileUrl : item.url;
    const id = source + '-' + createHash('sha256').update(key).digest('hex').slice(0, 16);
    found.set(id, { id, source, ...item, publisher: publishers[source] });
  }
  if (source === 'nrb') {
    const $ = await readPage(macro);
    const years = $('.arrowed-list a[href*="fy="]').toArray();
    const monthlyUrls = [];
    for (const year of years)
      await attempt(async () => {
        const annual = await readPage(official($(year).attr('href'), macro));
        const links = annual('.card-bt-body a[href*="subcategory="]').toArray();
        if (!links.length && !annual('.card-bt-body').text().includes('No posts'))
          throw Error('Missing NRB monthly listings');
        for (const link of links)
          await attempt(() => {
            monthlyUrls.push(official(annual(link).attr('href'), macro));
          });
      });
    let next = 0;
    const worker = async () => {
      while (next < monthlyUrls.length) {
        const url = monthlyUrls[next++];
        await attempt(async () => {
          const listing = await readPage(url);
          for (const item of bankDownloads(listing, url, 'Macroeconomy')) add(item);
          const items = parseBankPage(listing, url, warn);
          if (!items.length) throw Error('No NRB PDFs on ' + url);
          for (const item of items) add(item);
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, monthlyUrls.length) }, worker));
    for (const [path, category] of [
      ['annual-reports/?department=red', 'Annual reports'],
      ['annual-reports/?department=bsd', 'Bank supervision'],
      ['annual-financial-statements/?department=fmd', 'Financial statements'],
      ['economic-activities-study-reports/?department=red', 'Economic activity'],
      ['economic-bulletin/?department=red', 'Economic bulletin'],
      ['study-reports/?department=red', 'Research studies'],
      ['nrb-working-paper/?department=red', 'Working papers'],
      ['current-microfinance-activities/?department=mfd', 'Microfinance'],
      ['sources-uses-and-progress-report/?department=mfd', 'Microfinance progress'],
      ['financial-corporations-survey/?department=red', 'Financial corporations survey'],
      ['monthly-statistics/?department=bfr', 'Monthly banking statistics'],
      ['key-financial-indicators/?department=bsd', 'Bank financial indicators'],
      ['key-financial-indicators/?department=mfd', 'Microfinance indicators'],
      ['key-financial-highlights/?department=fisd', 'Financial highlights'],
      ['indicators/?department=psd', 'Payment indicators'],
      ['quarterly-interest-rate/?department=mfd', 'Quarterly interest rates'],
      ['interest-rate-structure/?department=bfr', 'Interest rate structure'],
      ['concessional-loan/?department=bfr', 'Concessional loans'],
      ['economic-review/?department=red', 'Economic review'],
      ['erd-macroeconomic-reports/?department=red', 'Economic research'],
      ['anniversary-publications/?department=ofg', 'Anniversary publications'],
      ['special-publications/', 'Special publications'],
      ['golden-jubilee-publications/', 'Golden jubilee publications'],
      ['balance-sheet/', 'Monthly balance sheet'],
      ['financial-stability-report/?department=bfr', 'Financial stability'],
      ['annual-supervision-report/?department=fisd', 'Supervision'],
    ]) await attempt(async () => {
      let url = origins.nrb + '/category/' + path;
      const visited = new Set();
      while (!visited.has(url)) {
        visited.add(url);
        const listing = await readPage(url);
        for (const item of bankDownloads(listing, url, category)) add(item);
        const rows = parseBankPage(listing, url, warn);
        for (const row of rows) add({ ...row, category });
        const next = listing('link[rel="next"]').attr('href');
        if (!next) break;
        url = official(next, url);
        const department = new URL(origins.nrb + '/category/' + path).searchParams.get('department');
        if (department) {
          const nextPage = new URL(url);
          nextPage.searchParams.set('department', department);
          url = nextPage.href;
        }
      }
    });
    for (const [path, category, selector] of [
      ['/database-on-nepalese-economy/', 'Database on Nepalese Economy', 'p a[href*="/database-on-nepalese-economy/"]'],
      ['/nsdp/', 'Nepal Summary Data Page', 'tr a[href^="https://www.nrb.org.np/contents/uploads/"][href$=".xlsx"], tr a[href^="https://www.nrb.org.np/contents/uploads/"][href$=".xml"]'],
    ]) await attempt(async () => {
      const url = origins.nrb + path;
      const listing = await readPage(url);
      for (const link of listing(selector).toArray()) {
        const a = listing(link);
        const fileUrl = official(a.attr('href'), url);
        const title = clean(path === '/nsdp/' ? a.closest('tr').find('td').first().text() : a.text());
        add({ title, category, url, fileUrl, date: '', resource: true });
      }
    });
  } else if (source === 'oag') {
    for (const type of ['Performance-Audit-Report', 'Annual-Report', 'Report-Summary', 'province-report', 'local-level-report']) {
      await attempt(async () => {
        for (let i = 1; ; i++) {
          const local = type === 'local-level-report';
          const path = local ? 'local-level-report?page=' + i + '&per_page=100' : 'report/' + type + '?page=' + i;
          const { reports } = JSON.parse(await request('https://oag.gov.np/api/front/' + path));
          if (!Number.isInteger(reports.last_page) || !Array.isArray(reports.data) ||
              Number(reports.current_page) !== i) throw Error('Invalid audit pagination: ' + path);
          for (const row of reports.data) {
            for (const file of row.files ?? []) {
              if (!isReportFile(source, file.location)) continue;
              add({
                title: local ? [row.name, row.fiscal_year?.name].filter(Boolean).join(' · ') : row.name,
                category: local ? 'Local government audit' : row.report_type?.name ?? 'Provincial audit',
                date: row.published_date ?? '',
                url: origins.oag + '/reports/' + type,
                fileUrl: file.location,
              });
            }
          }
          if (i >= reports.last_page) break;
        }
      });
    }
  } else {
    const origin = origins[source];
    const paths = { ...categories[source] };
    // The shared government CMS adds new annual collections to the navigation.
    if (source !== 'nso') await attempt(async () => {
      const home = await readPage(origin + '/');
      home('a[href*="/category/"]').each((_, a) => {
        const href = home(a).attr('href').trim();
        const label = clean(home(a).text());
        if (!label || !/^\/category\/[^/?#]+\/?$/.test(href)) return;
        if (!/report|statistic|survey|bulletin|publication|fts-|प्रतिवेदन|तथ्या[ङं]्क|प्रकाशन|बुलेटिन/i.test(href + label)) return;
        const path = href.replace(/\/?$/, '/');
        if (href.endsWith('/') || /fts-/.test(href)) paths[path] ??= label;
      });
    });
    const inspected = new Set();
    let denied = 0;
    for (const [path, label] of Object.entries(paths)) {
      const urls = new Set();
      for (let i = 1; ; i++) {
        const listing = origin + path + (i === 1 ? '' : '?page=' + i);
        const $ = await attempt(() => readPage(listing));
        if (!$) break;
        const before = urls.size;
        for (const row of $('.org-table-wrapper tbody tr').toArray()) {
          await attempt(() => {
            const link = $(row).find('a[href*="/content/"]').first();
            if (!link.length) return;
            const url = official(link.attr('href'), listing);
            urls.add(url);
            const fileUrl = $(row).find('a[href$=".pdf" i]').first().attr('href');
            if (!fileUrl || !isReportFile(source, fileUrl)) return;
            const cells = $(row).find('td');
            const title = clean(link.attr('data-title') || cells.eq(1).text());
            const date = publishedDate(cells.eq(2).text());
            known.set(url, { title, category: label, url, fileUrl, date });
          });
        }
        for (const a of $('.category-1-grid .card__title a[href]').toArray()) {
          await attempt(() => urls.add(official($(a).attr('href'), listing)));
        }
        if (before === urls.size || !$('.next__pagination').length) break;
      }
      if (source === 'nso' && path === '/category/publication/')
        await attempt(async () => {
          const $ = await readPage(origin + '/');
          $('a[href^="/content/"]').each((_, a) => {
            const href = $(a).attr('href');
            if (/national-accounts|analytical-report|annual-report|report-of-the/.test(href))
              urls.add(official(href, origin));
          });
        });
      const pending = urls.values();
      async function details() {
        for (const url of pending) await attempt(async () => {
          if (inspected.has(url)) return;
          inspected.add(url);
          if (known.has(url) && !refresh) return add(known.get(url));
          const category = source === 'nso' && url.includes('national-accounts') ? 'National accounts' : label;
          if (denied >= 3) return;
          try {
            const detail = await readPage(url);
            denied = 0;
            for (const item of governmentAttachments(detail, url, category, source)) add(item);
          } catch (error) {
            if (error.message.endsWith('HTTP 403')) denied++;
            throw error;
          }
        });
      }
      await Promise.all([details(), details()]);
    }
  }
  if (!found.size) throw Error('No PDF reports found, retaining previous snapshot');
  return { found, failed };
}

export function mergeReports(old, found) {
  // A partial listing or a new release must not erase historical datasets.
  const merged = new Map(old.map(r => [r.id, r]));
  for (const item of found.values()) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

async function update(source) {
  const file = 'data/reports/' + source + '.json';
  const old = JSON.parse(await readFile(file, 'utf8'));
  const { found, failed } = await collect(source, old);
  const reports = mergeReports(old, found);
  await writeFile(file + '.tmp', JSON.stringify(reports, null, 2) + '\n');
  await rename(file + '.tmp', file);
  console.log(source, reports.length, 'reports');
  if (failed) process.exitCode = 1;
}

if (import.meta.main) {
  // Several ministries share hosting. Limit simultaneous publishers.
  const sources = Object.keys(origins).values();
  async function worker() {
    for (const source of sources) {
      try {
        await update(source);
      } catch (err) {
        console.error(source, err.message);
        process.exitCode = 1;
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}
