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

interface ReportFilters {
  sources: string[];
  publisherNames?: Record<string, string>;
  categoriesBySource: Record<string, string[]>;
}

export interface ReportIndex extends ReportFilters {
  total: number;
  items: Report[];
}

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
function categoryKey(label: string) {
  return label.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').trim().replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/\b(report|publication)s$/, '$1')
    .replace(/हर[ुू]$/, '')
    .replace(/^स्वत\s*[:ः]\s*/, 'स्वतः ')
    .replace(/^बार्षिक /, 'वार्षिक ')
    .replace(/प्रगती /g, 'प्रगति ');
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
export const statistics = snapshot<Statistic[]>('/data/statistics.json');

export function filterReports(reports: Report[], query: string, category: string, publisher: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  if (!terms[0] && !category && !publisher) return reports;
  const selected = categoryKey(category);
  return reports.filter((r) => {
    if (publisher && publisher !== r.source) return false;
    if (selected && selected !== categoryKey(r.category)) return false;
    if (!terms[0]) return true;
    const text = [r.title, r.source, r.publisher, r.category, r.date, fiscalMonths(r)].join(' ').toLowerCase();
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
  const count = periods.indexOf(params.get('subcategory') ?? '') + 1;
  return count ? fiscalOrder.slice(0, count).join(', ') : '';
}
