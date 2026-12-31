import { load } from 'cheerio';
import { saveTopics } from './collect-topics.mjs';
import { collectPreviews } from '../server/news-preview.ts';
import { readFile, writeFile } from 'node:fs/promises';
import NepaliDate from 'nepali-date-converter';
import { publishedDate } from './collect-reports.mjs';
import { isNoticeDocument } from '../src/document-url.js';
import offices from './news-offices.json' with { type: 'json' };

const clean = text => text.replace(/\s+/g, ' ').trim();
const host = url => new URL(url).hostname.replace(/^www\./, '');
const digits = text => text.replace(/[०-९]/g, d => String('०१२३४५६७८९'.indexOf(d)));

function posted(raw) {
  const text = digits(clean(raw));
  const bs = text.match(/^(20[78]\d)-(\d\d)-(\d\d)$/);
  if (bs) {
    const {year, month, date} = new NepaliDate(+bs[1], +bs[2] - 1, +bs[3]).getAD();
    return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
  }
  const iso = text.match(/\b(20[0-3]\d-\d\d-\d\d)\b/);
  if (iso) return iso[1];
  const yearFirst = text.match(/(20[78]\d) (\S+) (\d{1,2})(?: गते|$)/);
  if (yearFirst) return publishedDate(yearFirst[3] + ' ' + yearFirst[2] + ', ' + yearFirst[1]);
  return publishedDate(text.replace(/(, 20[78]\d).*/, '$1'));
}

export function notices(html, origin, department) {
  const $ = load(html);
  const found = new Map();
  function add(link, title, raw) {
    const href = link.attr('href')?.trim();
    if (!href || !title || !raw || !URL.canParse(href, origin)) return;
    const url = new URL(href, origin);
    if (url.protocol !== 'https:' || host(url) !== host(origin) || url.port || url.username || url.password) return;
    url.hash = '';
    try {
      const publishedDate = posted(raw);
      if (publishedDate > new Date(Date.now() + 20700000).toISOString().slice(0,10)) return;
      found.set(url.href, { title: clean(title), url: url.href, publishedDate, author: { department } });
    } catch { /* Never substitute collection time for an unknown publication date. */ }
  }
  $('a[href*="/content/"]').each((_, a) => {
    const link = $(a);
    const card = link.closest('.card__details, .grid__card, li, tr');
    const date = link.find('.date').first().text() || card.find('.date, .post__date').first().text();
    const title = link.find('h4, h3').first().text() || link.attr('title') || link.text();
    if (/^\/content\/\d+\//.test(link.attr('href').trim())) add(link, title, date);
  });
  $('.notice-card__body, li:has(a[href*="/detail/"]), .text:has(a[href*="/noticedetail/"])').each((_, el) => {
    const row = $(el);
    const link = row.find('a.notice-card__title, a[href*="/detail/"], a[href*="/noticedetail/"]').first();
    add(link, link.text(), row.find('.notice-card__date, small, p').first().text());
  });
  $('a[href*="/noticefiles/"]:has(h3)').each((_, a) => add($(a), $(a).find('h3').text(), $(a).find('p').text()));
  $('li h3 a[href^="/home/news/"]').each((_, a) => {
    add($(a), $(a).text(), $(a).closest('li').find('p').first().text());
  });
  $('.home-notice-box').each((_, el) => {
    const row = $(el);
    const date = new Date(clean(row.find('.c-date').text()) + ' ' + clean(row.find('.c-month').text()) + ' UTC');
    if (Number.isFinite(+date)) add(row.find('a.vdetails'), row.find('.fw-bold').first().text(), date.toISOString().slice(0,10));
  });
  return [...found.values()].filter(r => r.title.length >= 6).sort((a,b) => b.publishedDate.localeCompare(a.publishedDate));
}

// GIWMS notices can have both a flipbook and separate supporting documents.
export function noticeDocuments(html, url) {
  const $ = load(html);
  const files = new Map();
  function add(raw, embedded) {
    if (!raw || !URL.canParse(raw, url)) return;
    const file = new URL(raw, url);
    file.hash = '';
    if (!isNoticeDocument(file.href)) return;
    if (embedded || !files.has(file.href)) files.set(file.href, { path: file.href, embedded });
  }
  for (const match of $('script').text().matchAll(/\b(?:var|let|const)\s+pdf\s*=\s*['"]([^'"]+)['"]/g)) add(match[1], true);
  $('.details__desc a, .details__desc iframe, .details__desc embed, .details__desc object').each((_, el) => {
    add($(el).attr('href') || $(el).attr('src') || $(el).attr('data'), !$(el).is('a'));
  });
  return [...files.values()];
}

// Check new and changed notices immediately. Split the remaining PDF checks
// across the three daily runs in collect-news.yml.
const intervalHours = 8;
const runsPerDay = 24 / intervalHours;

// An empty documents array means a page was checked and contained no PDF.
export async function collectNews(read, previous = new Map(), now = new Date()) {
  const slot = Math.floor(now.getUTCHours() / intervalHours);
  const entries = Object.entries(offices).values();
  const rows = [];
  async function worker() {
    for (const [url, name] of entries) {
      try {
        const html = await read(url);
        const items = notices(html, url, name);
        if (host(url) === 'dmpc.moha.gov.np') {
          const $ = load(html);
          const seen = new Set();
          for (const a of $('dd a[href*="/post/"]').toArray()) {
            const link = new URL($(a).attr('href'), url);
            if (link.origin !== new URL(url).origin || seen.has(link.href)) continue;
            seen.add(link.href);
            if (seen.size > 12) break;
            try {
              const page = load(await read(link.href));
              const date = posted(page('span.ms-auto:has(i.fa-calendar)').first().text());
              const title = clean($(a).clone().children().remove().end().text());
              if (title) items.push({title, url: link.href, publishedDate: date, author: { department: name }});
            } catch (error) { console.warn(link.href, error.message); }
          }
        }
        if (!items.length) console.warn('No dated notices:', url);
        for (const item of items.slice(0, 12)) {
          const content = new URL(item.url).pathname.match(/^\/content\/(\d+)\//);
          if (content) {
            const old = previous.get(item.url);
            const unchanged = old?.title === item.title && old.publishedDate === item.publishedDate;
            if (unchanged) item.documents = old.documents;
            if (!item.documents || Number(content[1]) % runsPerDay === slot) {
              try {
                item.documents = noticeDocuments(await read(item.url), item.url);
              } catch (error) { console.warn(item.url, error.message); }
            }
          }
          rows.push(item);
        }
      } catch (error) { console.warn(url, error.message); }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  return rows;
}

const file = 'data/department-news.json';
const savedNews = async () => new Map(JSON.parse(await readFile(file, 'utf8')).map(row => [row.url, row]));

export async function saveNews(rows, previous) {
  if (!rows.length) throw Error('No updates collected');
  const unique = previous ?? await savedNews();
  for (const row of rows) unique.set(row.url, row);
  const counts = new Map();
  const latest = [...unique.values()].sort((a,b) =>
    b.publishedDate.localeCompare(a.publishedDate) || a.url.localeCompare(b.url)).filter(row => {
      const name = row.author.department;
      if (!Object.values(offices).includes(name)) return false;
      counts.set(name, (counts.get(name) ?? 0) + 1);
      return counts.get(name) <= 12;
    });
  await writeFile(file, JSON.stringify(latest, null, 2) + '\n');
  console.log(latest.length, 'notices from', counts.size, 'departments');
}

if (import.meta.main) {
  const previous = await savedNews();
  const rows = await collectNews(async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(18000) });
    if (!response.ok || host(response.url) !== host(url) || !response.url.startsWith('https:')) throw Error('Unavailable');
    return response.text();
  }, previous);
  await saveNews(rows, previous);
  const previews = 'data/feed-previews.json';
  const updated = await collectPreviews(JSON.parse(await readFile(previews, 'utf8')));
  await writeFile(previews, JSON.stringify(updated, null, 2) + '\n');
  try {
    await saveTopics();
  } catch (error) {
    console.warn('Keeping the previous topic index:', error.message);
  }
}
