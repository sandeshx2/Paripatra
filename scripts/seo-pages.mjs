// Shared SEO constants and landing page definitions used by both the build-time
// generator (scripts/generate-seo.mjs) and runtime metadata (src/seo.ts).

export const SITE_NAME = 'Paripatra';
export const DEFAULT_SITE_URL = 'https://paripatra.sandeshx2.com';
export const SITE_TAGLINE =
  'Independent reader for Nepal government notices, Loksewa vacancies, tenders, IPO news and public reports.';

/**
 * Normalizes a configured site URL to `origin + pathname` (no trailing slash,
 * query, hash, or credentials). Returns '' for empty/invalid/non-http(s)
 * values so callers can fall back to relative URLs or DEFAULT_SITE_URL.
 * This value is substituted into HTML attributes and JSON-LD, so anything
 * that is not a clean http(s) URL must never reach the output.
 */
export function normalizeSiteUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

export function absoluteUrl(siteUrl, path) {
  const base = normalizeSiteUrl(siteUrl);
  return base ? `${base}${path}` : path;
}

// Keep topic headings, links and metadata identical before and after the reader loads.
function subject(key, heading, description) {
  return {
    heading, sortable: true,
    path: '/news?topic=' + key, title: heading + ' in Nepal | Paripatra', description,
  };
}

export const SUBJECT_VIEWS = {
  safety: subject('safety', 'Safety alerts',
    'Product recalls, road safety notices and disaster warnings.'),
  banking: subject('banking', 'Banking news',
    'Official updates on banking, payments, loans and foreign exchange.'),
  health: subject('health', 'Health notices',
    'Public health updates, medicine recalls and vaccination notices.'),
  education: subject('education', 'Education news',
    'School notices, scholarships and updates for students and teachers.'),
  transport: subject('transport', 'Transport news',
    'Road conditions, driving licences and public transport services.'),
  energy: subject('energy', 'Energy news',
    'Electricity supply, hydropower projects and transmission lines.'),
  tech: subject('tech', 'Tech news',
    'Cybersecurity, telecoms and digital infrastructure updates.'),
};

export const SEO_VIEWS = {
  ...SUBJECT_VIEWS,
  home: {
    path: '/news',
    title: 'Paripatra — Nepal Govt Notices, Loksewa, Tenders & IPO News',
    description:
      'Find Nepal government notices from ministries and departments, Loksewa vacancies, public tenders and IPO news. Open the original notices and PDFs.',
  },
  ipo: {
    path: '/news?feed=ipo',
    title: 'Nepal IPO and FPO News from Sharesansar | Paripatra',
    description:
      'Track upcoming and open IPOs in Nepal: SEBON IPO approvals, MeroShare issue schedules, allotment dates and Sharesansar IPO/FPO coverage for NEPSE investors.',
  },
  loksewa: {
    path: '/news?feed=loksewa',
    title: 'Loksewa Aayog Notices and Government Jobs in Nepal | Paripatra',
    description:
      'Latest Loksewa Aayog (Public Service Commission) exam notices and government job vacancies in Nepal — PSC application deadlines, syllabus notices and result announcements.',
  },
  tender: {
    path: '/news?department=Tender',
    title: 'Nepal Government Tenders & e-GP Procurement Notices | Paripatra',
    description:
      'Browse Nepal government tender notices and invitations to bid. Follow the issuing office’s link to check deadlines, requirements and bidding documents.',
  },
  reports: {
    path: '/reports',
    title: 'Nepal Government Reports | Paripatra',
    description:
      'Search publications from Nepal Rastra Bank, the Ministry of Finance and other government offices.',
  },
  statistics: {
    path: '/statistics',
    title: 'Nepal Statistics and Population by Province | Paripatra',
    description: 'Compare population across Nepal’s seven provinces and explore district figures from the 2021 census.',
  },
  calendar: {
    path: '/calander',
    title: 'Nepali Calendar, BS to AD Converter and Holidays | Paripatra',
    description:
      'Convert between Bikram Sambat (BS) and Gregorian (AD) dates and browse holidays in Nepal.',
  },
};

// Only SEO_VIEWS use the React reader. Other entries have their own HTML files.
export const SEO_PAGES = [
  { key: 'home', ...SEO_VIEWS.home, priority: '1.0', changefreq: 'hourly' },
  { key: 'ipo', ...SEO_VIEWS.ipo, priority: '0.9', changefreq: 'hourly' },
  { key: 'loksewa', ...SEO_VIEWS.loksewa, priority: '0.9', changefreq: 'daily' },
  { key: 'tender', ...SEO_VIEWS.tender, priority: '0.8', changefreq: 'daily' },
  // Activity-dependent filters can be bookmarked, but only permanent topics are promoted.
  ...['safety', 'banking', 'health'].map(key => ({ key, ...SUBJECT_VIEWS[key], priority: '0.7', changefreq: 'daily' })),
  { key: 'reports', ...SEO_VIEWS.reports, priority: '0.8', changefreq: 'daily' },
  { key: 'statistics', ...SEO_VIEWS.statistics, priority: '0.8', changefreq: 'weekly' },
  { key: 'calendar', ...SEO_VIEWS.calendar, priority: '0.8', changefreq: 'daily' },
  {
    key: 'map',
    path: '/map',
    priority: '0.7',
    changefreq: 'monthly',
    title: 'Nepal district map | Paripatra',
    description: 'Explore Nepal’s 77 districts by province, census population and 2026 parliamentary seats.',
  },
  {
    key: 'tools',
    path: '/tools',
    priority: '0.7',
    changefreq: 'monthly',
    title: 'Nepali number and land area converters | Paripatra',
    description: 'Convert lakh and crore to millions and billions, or convert Nepali land units including bigha, kattha, dhur, ropani and aana.',
  },
  {
    key: 'faq',
    path: '/faq',
    priority: '0.7',
    changefreq: 'monthly',
    title: 'Paripatra FAQ | Nepal government notices, reports and tools',
    description:
      'Learn how to find Nepal government notices, search by department, check PDFs and statistics, convert Nepali dates and use Paripatra offline.',
  },
];
