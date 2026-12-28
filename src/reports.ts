import type { ReportChartConfig, ReportStat } from './charts';

export const publishers = {
  nrb: 'Nepal Rastra Bank',
  mof: 'Ministry of Finance',
  nso: 'National Statistics Office',
};

export interface Report {
  id: string;
  source: keyof typeof publishers;
  category: string;
  title: string;
  date: string;
  url: string;
  fileUrl: string;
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

// Match the public five-minute cache window when returning to a tab.
function snapshot<T>(url: string) {
  let cached: T[] | undefined;
  let expires = 0;
  const read = () => Date.now() < expires ? cached : undefined;
  return {
    read,
    async load(signal: AbortSignal): Promise<T[]> {
      const rows = read();
      if (rows) return rows;
      const response = await fetch(url, { signal });
      if (!response.ok) throw Error('Report directory unavailable');
      const data = await response.json();
      if (!Array.isArray(data)) throw Error('Invalid report data');
      signal.throwIfAborted();
      cached = data;
      expires = Date.now() + 300_000;
      return data;
    },
  };
}

export const directory = snapshot<Report>('/data/reports.json');
export const statistics = snapshot<Statistic>('/data/statistics.json');

export function filterReports(reports: Report[], query: string, category: string, publisher: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  if (!terms[0] && !category && !publisher) return reports;
  return reports.filter((r) => {
    if ((category && category !== r.category) || (publisher && publisher !== r.source)) return false;
    const text = [r.title, r.source, publishers[r.source], r.category, r.date].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
