/**
 * Manually curated reports rendered in the /reports section.
 *
 * Reports are not fetched from any API: add, edit or remove entries here
 * directly. Fields other than id, category, title, date and summary are
 * optional and render only when present.
 */
export interface Report {
  id: string;
  category: string;
  title: string;
  /** ISO date, e.g. '2026-12-24'. */
  date: string;
  summary: string;
  highlights?: string[];
  body?: string[];
  tags?: string[];
  /** Link to an external report or source. */
  url?: string;
  /** Link to a downloadable file (PDF, spreadsheet, etc.). */
  fileUrl?: string;
}

export const REPORTS: readonly Report[] = [
  // Add new reports here, for example:
  // {
  //   id: 'economic-status-2026-12',
  //   category: 'Economic Status',
  //   title: 'Nepal Economic Status — December 2026',
  //   date: '2026-12-24',
  //   summary: 'A short overview of the latest economic indicators and outlook.',
  //   highlights: ['Key point one', 'Key point two'],
  //   tags: ['Economy', 'Nepal'],
  // },
];
