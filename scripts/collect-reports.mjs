import { load } from 'cheerio';
import NepaliDate from 'nepali-date-converter';
import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { origins, isReportFile } from '../server/report-sources.ts';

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
  const parts = clean(raw)
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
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
  const source = new URL(url).origin === origins.mof ? 'mof' : 'nso';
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

export async function collect(source, old, readPage = page) {
  const found = new Map();
  const known = new Map(old.map((item) => [item.url, item]));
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
    const key = source === 'nrb' ? item.fileUrl : item.url;
    const id = source + '-' + createHash('sha256').update(key).digest('hex').slice(0, 16);
    found.set(id, { id, source, ...item });
  }
  if (source === 'nrb') {
    const $ = await readPage(macro);
    const years = $('.arrowed-list a[href*="fy="]').toArray().slice(0, 2);
    const monthlyUrls = [];
    for (const year of years)
      await attempt(async () => {
        const annual = await readPage(official($(year).attr('href'), macro));
        const links = annual('.card-bt-body a[href*="subcategory="]').toArray();
        if (!links.length) throw Error('Missing NRB monthly listings');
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
          const items = parseBankPage(await readPage(url), url, warn);
          if (!items.length) throw Error('No NRB PDFs on ' + url);
          for (const item of items) add(item);
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, monthlyUrls.length) }, worker));
  } else {
    const origin = origins[source];
    const path = source === 'mof' ? '/category/economic-survey/' : '/category/publication/';
    const urls = new Set();
    for (let i = 1; i <= 3; i++) {
      const listing = origin + path + (i === 1 ? '' : '?page=' + i);
      const $ = await attempt(() => readPage(listing));
      if (!$) break;
      for (const a of $('.category-1-grid .card__title a[href]').toArray()) {
        await attempt(() => urls.add(official($(a).attr('href'), listing)));
      }
      if (!$('.next__pagination').length) break;
    }
    if (source === 'nso')
      await attempt(async () => {
        const $ = await readPage(origin + '/');
        $('a[href^="/content/"]').each((_, a) => {
          const href = $(a).attr('href');
          if (/national-accounts|analytical-report|annual-report|report-of-the/.test(href))
            urls.add(official(href, origin));
        });
      });
    for (const url of urls)
      await attempt(async () => {
        if (known.has(url) && !refresh) return add(known.get(url));
        const category =
          source === 'mof'
            ? 'Economic survey'
            : url.includes('national-accounts')
              ? 'National accounts'
              : 'Statistics';
        add(parseGovernmentPage(await readPage(url), url, category));
      });
  }
  if (!found.size) throw Error('No PDF reports found, retaining previous snapshot');
  return { found, failed };
}

export function mergeReports(old, found) {
  const merged = new Map(old.map((r) => [r.id, r]));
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
  await Promise.all(
    Object.keys(origins).map((source) =>
      update(source).catch((err) => {
        console.error(source, err.message);
        process.exitCode = 1;
      }),
    ),
  );
}
