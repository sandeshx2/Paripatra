// Shared SEO constants and landing page definitions used by both the build-time
// generator (scripts/generate-seo.mjs) and runtime metadata (src/seo.ts).

export const SITE_NAME = 'Paripatra';
export const DEFAULT_SITE_URL = 'https://paripatra.sandeshx2.com';
export const SITE_TAGLINE =
  'Nepal government notices, Loksewa vacancies, e-GP tenders and NEPSE IPO news — tracked live from official sources.';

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

/**
 * Indexable landing pages. Paths mirror the query-param routing in
 * src/main.tsx (syncUrlParams / getInitialRouteState), except 'faq',
 * which is the static faq.html entry served at the clean /faq route.
 */
export const SEO_PAGES = [
  {
    key: 'home',
    path: '/news',
    priority: '1.0',
    changefreq: 'hourly',
    title: 'Paripatra — Nepal Govt Notices, Loksewa, Tenders & IPO News',
    description:
      'Live Nepal government notices in one feed: Paripatra tracks nepal.gov.np policy updates, Loksewa job notices, e-GP tenders, NRB directives and Sharesansar IPO/FPO news.',
    keywords:
      'Nepal government notices, nepal.gov.np updates, Singha Durbar policy updates, Nepal cabinet decisions, सरकारी सूचना, परिपत्र',
  },
  {
    key: 'ipo',
    path: '/news?feed=ipo',
    priority: '0.9',
    changefreq: 'hourly',
    title: 'NEPSE IPO News — SEBON Approvals, MeroShare & Sharesansar IPO/FPO | Paripatra',
    description:
      'Track upcoming and open IPOs in Nepal: SEBON IPO approvals, MeroShare issue schedules, allotment dates and Sharesansar IPO/FPO coverage for NEPSE investors.',
    keywords:
      'NEPSE IPO news today, upcoming IPO Nepal, MeroShare IPO result, SEBON IPO approval, Sharesansar IPO FPO, IPO allotment Nepal, आइपीओ समाचार',
  },
  {
    key: 'loksewa',
    path: '/news?feed=loksewa',
    priority: '0.9',
    changefreq: 'daily',
    title: 'Loksewa Aayog Notices & Nepal Govt Job Vacancies (Sarkari Jagir) | Paripatra',
    description:
      'Latest Loksewa Aayog (Public Service Commission) exam notices and government job vacancies in Nepal — PSC application deadlines, syllabus notices and result announcements.',
    keywords:
      'Loksewa Aayog notice, PSC Nepal job vacancy, Public Service Commission exam notice, sarkari jagir Nepal, government jobs Nepal, लोक सेवा आयोग सूचना, सरकारी जागिर',
  },
  {
    key: 'tender',
    path: '/news?department=Tender',
    priority: '0.8',
    changefreq: 'daily',
    title: 'Nepal Government Tenders & e-GP Procurement Notices | Paripatra',
    description:
      'Nepal government tender notices from e-GP / Bolpatra and federal procurement portals: construction, supply and service contracts with deadlines and documents.',
    keywords:
      'Nepal government tender notice, e-GP tender Nepal, Bolpatra tenders, procurement notice Nepal, सार्वजनिक खरिद सूचना, टेन्डर सूचना',
  },
  {
    key: 'reports',
    path: '/reports',
    priority: '0.8',
    changefreq: 'daily',
    title: 'Reports — Nepal Economic Status & Policy Briefings | Paripatra',
    description:
      'Browse Nepal Rastra Bank, Ministry of Finance and National Statistics Office publications and statistics curated by Paripatra.',
    keywords:
      'Nepal economic reports, NRB reports, Ministry of Finance Nepal, National Statistics Office Nepal, Nepal statistics, आर्थिक सर्वेक्षण, प्रतिवेदन',
  },
  {
    key: 'calendar',
    path: '/calander',
    priority: '0.8',
    changefreq: 'daily',
    title: 'Nepali Calendar — Paripatra',
    description:
      'Convert between Bikram Sambat (BS) and Gregorian (AD) dates and browse holidays in Nepal.',
    keywords:
      'Nepali calendar, Bikram Sambat calendar, BS to AD converter, Nepal public holidays, नेपाली पात्रो, मिति परिवर्तन',
  },
  {
    // Static crawlable page (faq.html, served at /faq) — keep its
    // <title>/description in sync with the strings below.
    key: 'faq',
    path: '/faq',
    priority: '0.7',
    changefreq: 'monthly',
    title: 'Paripatra FAQ | Finding and reading notices',
    description:
      'Find older notices on Paripatra, check deadlines at the source, open PDF attachments, read notices in English and install the app.',
    keywords:
      'Paripatra FAQ, Nepal government notices FAQ, Loksewa Aayog notices, sarkari jagir, e-GP tenders Nepal, NEPSE IPO news, MeroShare IPO, SEBON approvals, नेपाली सरकारी सूचना प्रश्नोत्तर',
  },
];
