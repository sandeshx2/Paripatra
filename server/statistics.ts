import districts from '../src/district-populations.json' with { type: 'json' };
import type { Report, Statistic, StatisticsPage } from '../src/reports';

// Reuse the district map's verified 2021 census records. Only the seven
// province totals and the reports actually cited belong in the reader.
export function statisticsPage(entries: Statistic[], reports: Report[]): StatisticsPage {
  const population = new Map<string, number>();
  for (const { province, population: count } of districts) {
    population.set(province, (population.get(province) ?? 0) + count);
  }
  const byId = new Map(reports.map(report => [report.id, report]));
  return {
    provinces: [...population].sort((a, b) => b[1] - a[1]),
    entries: entries.map(entry => {
      const report = byId.get(entry.reportId);
      if (!report) throw Error('Missing statistics citation: ' + entry.reportId);
      return { ...entry, report };
    }),
  };
}
