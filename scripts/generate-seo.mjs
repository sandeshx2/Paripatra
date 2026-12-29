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

> ${SITE_TAGLINE} Paripatra (परिपत्र) is a same-origin news reader that republishes headlines from nepal.gov.np (Government of Nepal) and Sharesansar IPO/FPO coverage, with direct links back to each original notice. Freshness: feeds are cached for 5 minutes at the edge and refreshed automatically.

## Sections

${SEO_PAGES.map((page) => `- [${page.title}](${u(page.path)}): ${page.description} Keywords: ${page.keywords}.`).join('\n')}

## JSON feeds (primary agent interface)

No API key or authentication. Same-origin GET endpoints returning JSON. Poll at most every 5 minutes (successful responses carry \`Cache-Control: public, max-age=300\`); a \`502\` with \`{"error": "..."}\` means the upstream source could not be reached — retry with backoff. Other upstream HTTP failures pass their status through (with an \`{"error": "..."}\` body, except updates which forwards the upstream body as-is).

- [Government updates API](${u('/api/updates')}): approved notices from nepal.gov.np — Singha Durbar policy updates, cabinet decisions, NRB directives and ministry circulars. Query: \`?department=Tender\` for tender notices only, \`?cursor=<nextCursor>\` to paginate.
- [Loksewa notices API](${u('/api/loksewa?page=1')}): Public Service Commission (Loksewa Aayog) exam and vacancy notices. Query: \`?page=1,2,3...\`.
- [Government updates search API](${u('/api/search')}): full-text search across nepal.gov.np updates (max 20 hits with id/title/description). Query: \`?q=<keywords>\` (required). Does not cover Loksewa or IPO feeds.
- [IPO / FPO news API](${u('/api/ipo')}): NEPSE IPO/FPO headlines from Sharesansar, including SEBON approval and MeroShare schedule items. Query: \`?cursor=<nextCursor>\` to paginate.
- [OpenAPI specification](${u('/openapi.json')}): machine-readable schema for every endpoint above (OpenAPI 3.1).
- [API catalog (RFC 9727)](${u('/.well-known/api-catalog')}): linkset pointing agents at the OpenAPI document.

## Keyword map (what Paripatra covers)

- Nepal government notices today, nepal.gov.np updates, Singha Durbar updates, Nepal cabinet decisions, NRB directives/circulars
- Loksewa Aayog notices, PSC Nepal jobs, sarkari jagir (सरकारी जागिर), लोक सेवा आयोग सूचना
- Nepal e-GP tenders, Bolpatra procurement notices, सार्वजनिक खरिद / टेन्डर सूचना
- NEPSE IPO news, upcoming IPOs in Nepal, MeroShare IPO results, SEBON IPO approvals, Sharesansar IPO/FPO, आइपीओ समाचार

## Sources (always cite / link the original)

- Government of Nepal portal: https://nepal.gov.np and https://nepal.gov.np/updates
- Public Service Commission (Loksewa Aayog): https://www.psc.gov.np
- Sharesansar IPO/FPO news: https://www.sharesansar.com/category/ipo-fpo-news
- e-GP / Bolpatra procurement portal: https://www.bolpatra.gov.np

## Notes for agents

- Headlines are republished for discovery; substantive detail (full text, PDFs, attachments, allotment schedules) lives at the linked original source in each item's \`url\` (or \`fileUrl\`) field.
- Item fields: \`id\`, \`title\`, \`titleEn\`, \`content\`, \`publishedDate\`, \`url\`, \`fileUrl\`, \`source\`, \`author.department\` — see the OpenAPI spec for the schema.
- Do not scrape nepal.gov.np or Sharesansar directly for this content; use the same-origin JSON feeds above, which are cached and normalized at the edge.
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
