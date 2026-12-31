import type { ReportChartConfig, ReportStat } from './charts';

import type { origins } from '../server/report-sources';

export interface Report {
  id: string;
  source: keyof typeof origins;
  publisher: string;
  category: string;
  title: string;
  date: string;
  url: string;
  fileUrl: string;
  resource?: boolean;
}

export interface Statistic {
  reportId: string;
  page: number;
  title: string;
  period: string;
  updated: string;
  summary?: string;
  stats?: ReportStat[];
  charts?: ReportChartConfig[];
}

export interface StatisticsPage {
  provinces: [string, number][];
  entries: (Statistic & { report: Report })[];
}

interface ReportFilters {
  sources: string[];
  publisherNames?: Record<string, string>;
  categoriesBySource: Record<string, string[]>;
}

export interface ReportIndex extends ReportFilters {
  total: number;
  items: Report[];
}

export const REPORT_META_CHUNK_SIZE = 240;

export type ReportSearchRow =
  | [sourceIdx: number, categoryIdx: number, date: string, title: string]
  | [sourceIdx: number, categoryIdx: number, date: string, title: string, fiscalSub: string];

export interface ReportSearchIndex {
  chunkSize: number;
  sources: string[];
  publishers: string[];
  categories: string[];
  rows: ReportSearchRow[];
}

// Bit flags preserve an explicit resource boolean without inflating every row.
export type ReportMetaTuple =
  | [id: string, url: string, fileUrl: string]
  | [id: string, url: string, fileUrl: string, resource: 1 | 2];

// The preview and the full directory must offer the same filters.
export function reportFilters(reports: Report[]): ReportFilters {
  const publisherNames: Record<string, string> = {};
  const categoriesBySource: Record<string, string[]> = {};
  for (const { source, publisher, category } of reports) {
    publisherNames[source] = publisher;
    const list = (categoriesBySource[source] ??= []);
    if (!list.includes(category)) list.push(category);
  }
  const sources = Object.keys(categoriesBySource).sort();
  for (const source of sources) categoriesBySource[source].sort();
  return { sources, publisherNames, categoriesBySource };
}

export function publisherOptions(filters: ReportFilters) {
  return filters.sources.map((key) => {
    // Older offline indexes only have the publisher code.
    const name = filters.publisherNames?.[key] ?? key.toUpperCase();
    return [key, name, `${key} ${name}`] as const;
  }).sort(([, a], [, b]) => a.localeCompare(b));
}

// Fold spelling and plural variants found in the archives, keeping the
// original labels on report cards and distinct subjects in separate groups.
const categoryKeys = new Map<string, string>();
function categoryKey(label: string) {
  const cached = categoryKeys.get(label);
  if (cached !== undefined) return cached;
  const key = label.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').trim().replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/\b(report|publication)s$/, '$1')
    .replace(/हर[ुू]$/, '')
    .replace(/^स्वत\s*[:ः]\s*/, 'स्वतः ')
    .replace(/^बार्षिक /, 'वार्षिक ')
    .replace(/प्रगती /g, 'प्रगति ');
  categoryKeys.set(label, key);
  return key;
}

export function categoryOptions(filters: ReportFilters, publisher: string) {
  const { categoriesBySource } = filters;
  const labels = publisher ? categoriesBySource[publisher] ?? [] : Object.values(categoriesBySource).flat();
  const groups = new Map<string, string[]>();
  for (const label of new Set(labels)) {
    const key = categoryKey(label);
    const variants = groups.get(key);
    if (variants) variants.push(label);
    else groups.set(key, [label]);
  }
  return [...groups].map(([key, variants]) => {
    const label = variants.find(name => name.toLowerCase() === key) ?? variants[0];
    return [key, label, variants.join(' ')] as const;
  }).sort(([a], [b]) => a.localeCompare(b));
}

const isReportIndex = (data: unknown): data is ReportIndex => {
  const d = data as ReportIndex | null;
  return !!d && typeof d.total === 'number' && Array.isArray(d.sources) &&
    Array.isArray(d.items) && typeof d.categoriesBySource === 'object' && !!d.categoriesBySource;
};

// Match the public five-minute cache window when returning to a tab.
function snapshot<T>(url: string, valid: (data: unknown) => data is T = Array.isArray as (data: unknown) => data is T) {
  let cached: T | undefined;
  let expires = 0;
  const read = () => Date.now() < expires ? cached : undefined;
  return {
    read,
    async load(signal: AbortSignal): Promise<T> {
      const data = read();
      if (data) return data;
      const response = await fetch(url, { signal });
      if (!response.ok) throw Error('Report directory unavailable');
      const parsed: unknown = await response.json();
      if (!valid(parsed)) throw Error('Invalid report data');
      signal.throwIfAborted();
      cached = parsed;
      expires = Date.now() + 300_000;
      return parsed;
    },
  };
}

export const reportIndex = snapshot<ReportIndex>('/data/reports-index.json', isReportIndex);
export const directory = snapshot<Report[]>('/data/reports.json');
export const statistics = snapshot<StatisticsPage>('/data/statistics-index.json', (value): value is StatisticsPage => {
  const data = value as StatisticsPage | null;
  return Array.isArray(data?.entries) && Array.isArray(data?.provinces) && data.provinces.length > 0;
});

const isReportSearchIndex = (data: unknown): data is ReportSearchIndex => {
  const d = data as ReportSearchIndex | null;
  return !!d && d.chunkSize > 0 && Array.isArray(d.sources) && Array.isArray(d.categories) && Array.isArray(d.rows);
};

export const reportSearchIndex = snapshot<ReportSearchIndex>('/data/reports-search.json', isReportSearchIndex);

const metaChunks = new Map<number, [ReportMetaTuple[], number]>();

export const readReportMetaChunk = (chunk: number) => {
  const entry = metaChunks.get(chunk);
  return entry && Date.now() < entry[1] ? entry[0] : undefined;
};

export async function loadReportMetaChunk(chunk: number, signal: AbortSignal) {
  const cached = readReportMetaChunk(chunk);
  if (cached) return cached;
  const r = await fetch(`/data/reports-meta/${chunk}.json`, { signal });
  const data = r.ok ? ((await r.json()) as ReportMetaTuple[]) : null;
  if (!Array.isArray(data)) throw Error('Report metadata unavailable');
  signal.throwIfAborted();
  metaChunks.set(chunk, [data, Date.now() + 300_000]);
  return data;
}

export function buildReportSearchIndex(reports: Report[], chunkSize = REPORT_META_CHUNK_SIZE): ReportSearchIndex {
  const sources: string[] = [];
  const publishers: string[] = [];
  const categories: string[] = [];
  const sourceIds = new Map<string, number>();
  const categoryIds = new Map<string, number>();
  const rows: ReportSearchRow[] = reports.map((r) => {
    let sIdx = sourceIds.get(r.source);
    if (sIdx === undefined) {
      sIdx = sources.length;
      sourceIds.set(r.source, sIdx);
      sources.push(r.source);
      publishers.push(r.publisher);
    }
    let cIdx = categoryIds.get(r.category);
    if (cIdx === undefined) {
      cIdx = categories.length;
      categoryIds.set(r.category, cIdx);
      categories.push(r.category);
    }
    const sub = r.source === 'nrb' && r.category === 'Macroeconomy'
      ? new URL(r.url).searchParams.get('subcategory') ?? ''
      : '';
    return sub ? [sIdx, cIdx, r.date || '', r.title, sub] : [sIdx, cIdx, r.date || '', r.title];
  });
  return { chunkSize, sources, publishers, categories, rows };
}

export function buildReportMetaChunk(reports: Report[], chunk: number, chunkSize = REPORT_META_CHUNK_SIZE): ReportMetaTuple[] {
  return reports.slice(chunk * chunkSize, (chunk + 1) * chunkSize)
    .map((r): ReportMetaTuple => {
      if (r.resource === true) return [r.id, r.url, r.fileUrl, 1];
      if (r.resource === false) return [r.id, r.url, r.fileUrl, 2];
      return [r.id, r.url, r.fileUrl];
    });
}

export function hydrateReport(index: ReportSearchIndex, rowIndex: number, meta: ReportMetaTuple): Report {
  const [sIdx, cIdx, date, title] = index.rows[rowIndex];
  const report: Report = {
    id: meta[0], source: index.sources[sIdx] as Report['source'], publisher: index.publishers[sIdx],
    category: index.categories[cIdx], date, title, url: meta[1], fileUrl: meta[2],
  };
  if (meta[3] === 1) report.resource = true;
  else if (meta[3] === 2) report.resource = false;
  return report;
}

const preparedIndexes = new WeakMap<ReportSearchIndex, { catKeys: string[]; texts: string[]; all: number[] }>();

function fiscalMonthsForSub(sub?: string) {
  const count = sub ? periods.indexOf(sub) + 1 : 0;
  return count ? fiscalOrder.slice(0, count).join(', ') : '';
}

export function filterReportIndices(index: ReportSearchIndex, query: string, category: string, publisher: string) {
  let prepared = preparedIndexes.get(index);
  if (!prepared) {
    const catKeys = index.categories.map(categoryKey);
    const all: number[] = [];
    const texts = index.rows.map(([sIdx, cIdx, date, title, sub], i) => {
      all.push(i);
      return `${title} ${index.sources[sIdx]} ${index.publishers[sIdx]} ${index.categories[cIdx]} ${date} ${fiscalMonthsForSub(sub)}`.toLowerCase();
    });
    prepared = { catKeys, texts, all };
    preparedIndexes.set(index, prepared);
  }
  const terms = query.toLowerCase().trim().split(/\s+/);
  if (!terms[0] && !category && !publisher) return prepared.all;
  const targetSource = publisher ? index.sources.indexOf(publisher) : -1;
  if (publisher && targetSource < 0) return [];
  const selectedCat = category ? categoryKey(category) : '';
  return prepared.all.filter((i) => {
    const [sIdx, cIdx] = index.rows[i];
    if (publisher && sIdx !== targetSource) return false;
    if (selectedCat && prepared.catKeys[cIdx] !== selectedCat) return false;
    return !terms[0] || terms.every((t) => prepared.texts[i].includes(t));
  });
}

// Normalize each report's searchable text once; filtering runs repeatedly
// while the reader types and must not rebuild URLs or lowercase every field.
const searchTexts = new WeakMap<Report, string>();
function searchText(report: Report) {
  let text = searchTexts.get(report);
  if (text === undefined) {
    text = [report.title, report.source, report.publisher, report.category, report.date, fiscalMonths(report)]
      .join(' ').toLowerCase();
    searchTexts.set(report, text);
  }
  return text;
}

export function filterReports(reports: Report[], query: string, category: string, publisher: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  if (!terms[0] && !category && !publisher) return reports;
  const selected = categoryKey(category);
  return reports.filter((r) => {
    if (publisher && publisher !== r.source) return false;
    if (selected && selected !== categoryKey(r.category)) return false;
    if (!terms[0]) return true;
    const text = searchText(r);
    return terms.every((term) => text.includes(term));
  });
}

const fiscalOrder = ['Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush',
  'Magh', 'Falgun', 'Chaitra', 'Baisakh', 'Jestha', 'Ashadh'];
const periods = ['one-month', 'two-months', 'three-months', 'four-months', 'five-months',
  'six-months', 'seven-months', 'eight-months', 'nine-months', 'ten-months', 'eleven-months', 'annual'];

export function fiscalMonths(report: Report) {
  if (report.source !== 'nrb' || report.category !== 'Macroeconomy') return '';
  const params = new URL(report.url).searchParams;
  return fiscalMonthsForSub(params.get('subcategory') ?? undefined);
}
