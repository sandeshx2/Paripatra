// Build-time SEO + agent-discovery file generation for Paripatra.
//
// Absolute URLs (canonical, sitemap <loc>, llms.txt links) default to
// DEFAULT_SITE_URL (https://paripatra.sandeshx2.com) and can be overridden
// via VITE_SITE_URL in the environment or .env file.
//
// This module is imported by vite.config.ts and by tests/seo-agents.test.mjs.

import {
  DEFAULT_SITE_URL,
  SEO_PAGES,
  SITE_NAME,
  SITE_TAGLINE,
  absoluteUrl,
  normalizeSiteUrl,
} from './seo-pages.mjs';

export { DEFAULT_SITE_URL, SEO_PAGES, SITE_NAME, SITE_TAGLINE, absoluteUrl, normalizeSiteUrl };

export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'anthropic-ai',
  'Google-Extended',
  'PerplexityBot',
  'Perplexity-User',
  'cohere-ai',
  'Meta-ExternalAgent',
  'Applebot-Extended',
  'CCBot',
  'Bytespider',
];

export function buildRobotsTxt(siteUrl = '') {
  const lines = [
    `# Paripatra — ${SITE_TAGLINE}`,
    '# Search engines and AI agents are welcome to crawl and cite this site.',
    `# Agent guide: ${absoluteUrl(siteUrl, '/llms.txt')} · API spec: ${absoluteUrl(siteUrl, '/openapi.json')}`,
    '',
    'User-agent: *',
    'Allow: /',
    '# Rendering the reader requires /api/ feeds. Their HTTP headers prevent indexing.',
    '# Internal embed frame, not a standalone page.',
    'Disallow: /feed-frame.html',
    '',
    '# AI assistants and training/search crawlers: full access, including the',
    '# same-origin JSON feeds documented in llms.txt / openapi.json.',
    ...AI_CRAWLERS.flatMap((bot) => [
      `User-agent: ${bot}`,
      'Allow: /',
      '# Internal embed frame stays out of every crawl.',
      'Disallow: /feed-frame.html',
      '',
    ]),
  ];
  if (normalizeSiteUrl(siteUrl)) {
    lines.push(`Sitemap: ${absoluteUrl(siteUrl, '/sitemap.xml')}`, '');
  }
  return lines.join('\n');
}

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

// lastmod is omitted unless a real content date is supplied: stamping the
// build date on every deploy teaches crawlers to distrust the field.
export function buildSitemapXml(siteUrl = '', lastmod = '') {
  const urls = SEO_PAGES.map(
    (page) =>
      `  <url>\n    <loc>${escapeXml(absoluteUrl(siteUrl, page.path))}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n    <changefreq>${page.changefreq}</changefreq>\n    <priority>${page.priority}</priority>\n  </url>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function buildLlmsTxt(siteUrl = '') {
  const u = (path) => absoluteUrl(siteUrl, path);
  return `# ${SITE_NAME}

> ${SITE_TAGLINE} Paripatra (परिपत्र) links to the issuing office or publisher. Check the original notice for deadlines, attachments and corrections.

## Sections

${SEO_PAGES.map((page) => `- [${page.title}](${u(page.path)}) — ${page.description}`).join('\n')}

## Feeds and data

The News HTML includes the ten newest portal and department notices saved at build time. The collector checks sources every eight hours. For current portal and market coverage, use the JSON feeds below. They accept GET requests without an API key. Allow five minutes between requests and back off on upstream errors.

- [Government updates](${u('/api/updates')}) — National portal notices and department announcements. Pass the returned nextCursor as the cursor parameter to read more.
- [Banking notices](${u('/api/updates?topic=banking')}) — The topic parameter selects matching portal and department notices across the collected history. Other topics include health, safety, transport, energy, education and tech.
- [Tenders](${u('/api/updates?department=Tender')}) — Procurement notices from the national portal.
- [Loksewa Aayog](${u('/api/loksewa?page=1')}) — Public Service Commission exams and vacancies (sarkari jagir). Increase page while hasMore is true.
- [IPO and FPO news](${u('/api/ipo')}) — Sharesansar headlines. Pass nextCursor as cursor for the next page.
- [Notice search](${u('/api/search')}) — Supply a search term in q. Searches portal updates and department notices. Use the separate feeds for Loksewa and IPO news.
- [Department notices](${u('/data/department-news.json')}) — Dated notices, issuing offices and available PDF links.
- [Recent reports and publishers](${u('/data/reports-index.json')}) — Selected publications and filters for the [full directory](${u('/data/reports.json')}).
- [OpenAPI specification](${u('/openapi.json')}) — Request parameters and response fields.
- [API catalog](${u('/.well-known/api-catalog')}) — RFC 9727 linkset for the API.
- [Sitemap](${u('/sitemap.xml')}) — Canonical page URLs.

## Citing a notice

Use the original title, publisher, publishedDate and url or fileUrl when available. Department PDFs appear in documents[].path. Keep publication dates separate from application deadlines. Paripatra is an independent index.

- [Government of Nepal](https://nepal.gov.np/updates)
- [Public Service Commission](https://psc.gov.np/)
- [Sharesansar IPO/FPO](https://www.sharesansar.com/category/ipo-fpo-news)
- [e-GP procurement portal](https://www.bolpatra.gov.np/)
`;
}

export function buildApiCatalog(siteUrl = '') {
  const u = (path) => absoluteUrl(siteUrl, path);
  return `${JSON.stringify(
    {
      linkset: [
        {
          anchor: u('/openapi.json'),
          'service-desc': [
            {
              href: u('/openapi.json'),
              type: 'application/vnd.oai.openapi+json',
              title: 'Paripatra API — OpenAPI 3.1 specification',
            },
          ],
          'service-doc': [
            { href: u('/llms.txt'), type: 'text/plain', title: 'Paripatra llms.txt agent guide' },
          ],
        },
        ...['/api/updates', '/api/search', '/api/loksewa', '/api/ipo'].map((path) => ({
          anchor: u(path),
          'service-desc': [{ href: u('/openapi.json'), type: 'application/vnd.oai.openapi+json' }],
        })),
      ],
    },
    null,
    2,
  )}\n`;
}

// Standalone use: `node scripts/generate-seo.mjs [siteUrl]` writes the
// generated files into public/ for hosts that do not run the Vite build.
import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { writeFile, mkdir } = await import('node:fs/promises');
  const siteUrl = normalizeSiteUrl(process.argv[2] ?? process.env.VITE_SITE_URL ?? DEFAULT_SITE_URL);
  const files = {
    'robots.txt': buildRobotsTxt(siteUrl),
    'sitemap.xml': buildSitemapXml(siteUrl),
    'llms.txt': buildLlmsTxt(siteUrl),
    '.well-known/api-catalog': buildApiCatalog(siteUrl),
  };
  for (const [name, content] of Object.entries(files)) {
    const target = new URL(`../public/${name}`, import.meta.url);
    await mkdir(new URL(`../public/${name.split('/').slice(0, -1).join('/') || '.'}`, import.meta.url), {
      recursive: true,
    }).catch(() => {});
    await writeFile(target, content);
    console.log(`wrote public/${name} (siteUrl: ${siteUrl || 'relative'})`);
  }
}
