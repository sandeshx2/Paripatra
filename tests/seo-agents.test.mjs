import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  DEFAULT_SITE_URL,
  SEO_PAGES,
  buildApiCatalog,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeSiteUrl,
} from '../scripts/generate-seo.mjs';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

test('index.html carries SEO head tags, social cards and parseable JSON-LD', async () => {
  const html = await read('index.html');

  assert.match(html, /<title>Paripatra — Nepal Govt Notices, Loksewa, Tenders &amp; IPO News<\/title>/);
  assert.match(html, /<meta\s+name="description"[^>]*content="[^"]*Nepal government notices[^"]*"/s);
  assert.doesNotMatch(html, /name="keywords"/);
  assert.match(html, /<link rel="canonical" href="%SITE_URL%\/" \/>/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:image" content="%SITE_URL%\/og-image\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /name="twitter:image" content="%SITE_URL%\/og-image\.png"/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /href="\/llms\.txt" title="Paripatra llms\.txt/);
  assert.match(html, /href="\/openapi\.json"/);
  // Static crawlable fallback for non-JS agents/engines.
  assert.match(html, /<noscript>[\s\S]*Loksewa[\s\S]*<\/noscript>/);

  const ldJson = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldJson, 'JSON-LD block present');
  const graph = JSON.parse(ldJson[1]);
  const types = graph['@graph'].map((node) => node['@type']);
  assert.deepEqual(types.sort(), ['ItemList', 'Organization', 'WebApplication', 'WebSite']);
});

test('generated robots/sitemap/llms/catalog cover search + AI crawlers', () => {
  const siteUrl = 'https://paripatra.example.com';

  const robots = buildRobotsTxt(siteUrl);
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /Disallow: \/api\//);
  for (const bot of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
    assert.match(robots, new RegExp(`User-agent: ${bot}\\nAllow: /`));
  }
  // "*" group + every named AI group disallow the internal embed frame.
  assert.equal((robots.match(/Disallow: \/feed-frame\.html/g) ?? []).length, 14);
  assert.match(robots, new RegExp(`Sitemap: ${siteUrl.replaceAll('.', '\\.')}/sitemap\\.xml`));

  const sitemap = buildSitemapXml(siteUrl, '2026-12-10');
  for (const page of SEO_PAGES) {
    assert.ok(
      sitemap.includes(`<loc>${`${siteUrl}${page.path}`.replaceAll('&', '&amp;')}</loc>`),
      `sitemap lists ${page.path}`,
    );
  }
  assert.doesNotMatch(sitemap, /feed=saved/);

  const llms = buildLlmsTxt(siteUrl);
  assert.ok(llms.startsWith('# Paripatra'));
  assert.match(llms, /\/api\/updates/);
  assert.match(llms, /\/api\/loksewa/);
  assert.match(llms, /\/api\/ipo/);
  assert.match(llms, /sarkari jagir/);

  const catalog = JSON.parse(buildApiCatalog(siteUrl));
  assert.ok(Array.isArray(catalog.linkset));
  const anchors = catalog.linkset.map((entry) => entry.anchor);
  assert.ok(anchors.includes(`${siteUrl}/api/updates`));
});

test('openapi.json is valid and documents every feed endpoint', async () => {
  const spec = JSON.parse(await read('public/openapi.json'));
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(Object.keys(spec.paths).sort(), ['/api/ipo', '/api/loksewa', '/api/updates']);
  for (const path of Object.values(spec.paths)) {
    assert.ok(path.get, 'each endpoint has a GET');
    assert.ok(path.get.responses['200'], 'each endpoint documents 200');
    assert.ok(path.get.responses['502'], 'each endpoint documents upstream 502');
    assert.ok(path.get.responses.default, 'each endpoint documents upstream status passthrough');
  }
});

test('manifest, headers and feed-frame hygiene hold', async () => {
  const manifest = JSON.parse(await read('public/manifest.webmanifest'));
  assert.equal(manifest.short_name, 'Paripatra');
  assert.equal(manifest.start_url, '/');
  const iconSizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(iconSizes.includes('192x192'), 'manifest declares a 192px icon');
  assert.ok(iconSizes.includes('512x512'), 'manifest declares a 512px icon');
  assert.ok(
    manifest.icons.some((icon) => icon.purpose === 'maskable'),
    'manifest declares a maskable icon',
  );
  for (const icon of manifest.icons.filter((entry) => entry.src.endsWith('.png'))) {
    const bytes = await readFile(new URL(`../public${icon.src}`, import.meta.url));
    assert.ok(bytes.length > 0, `${icon.src} exists and is non-empty`);
  }

  const vercel = JSON.parse(await read('vercel.json'));
  const flat = JSON.stringify(vercel);
  assert.match(flat, /llms\.txt/);
  assert.match(flat, /X-Robots-Tag/);
  assert.match(flat, /\/\.well-known\/api-catalog/);
  assert.match(flat, /application\/linkset\+json/);

  const feedFrame = await read('feed-frame.html');
  assert.match(feedFrame, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(feedFrame, /<title>Paripatra feed frame<\/title>/);
});

test('runtime seo.ts uses shared SEO_PAGES, defaults to production URL and noindexes Saved', async () => {
  assert.equal(DEFAULT_SITE_URL, 'https://paripatra.sandeshx2.com');
  const seo = await read('src/seo.ts');
  assert.match(seo, /from '\.\.\/scripts\/seo-pages\.mjs'/);
  assert.match(seo, /DEFAULT_SITE_URL/);
  assert.match(seo, /noindex, nofollow/);
  assert.match(seo, /VITE_SITE_URL/);
});

test('runtime applyViewSeo maps each view to its canonical/title/robots', async () => {
  const elements = [];
  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName;
      this.attrs = new Map();
    }
    setAttribute(name, value) {
      this.attrs.set(name, value);
    }
    getAttribute(name) {
      return this.attrs.get(name);
    }
  }
  const matches = (el, selector) => {
    const parsed = selector.match(/^(meta|link)\[(name|property|rel)="([^"]+)"\]$/);
    return Boolean(parsed) && el.tagName === parsed[1] && el.getAttribute(parsed[2]) === parsed[3];
  };
  globalThis.document = {
    title: '',
    head: {
      querySelector: (selector) => elements.find((el) => matches(el, selector)) ?? null,
      appendChild: (el) => {
        elements.push(el);
      },
    },
    createElement: (tag) => new FakeElement(tag),
  };
  try {
    const { SITE_BASE, applyViewSeo } = await import('../src/seo.ts');
    const canonical = () =>
      elements.find((el) => el.tagName === 'link')?.getAttribute('href');
    const metaContent = (name) =>
      elements
        .find((el) => el.tagName === 'meta' && el.getAttribute('name') === name)
        ?.getAttribute('content');

    applyViewSeo('ipo', 'ipo');
    assert.match(globalThis.document.title, /IPO/);
    assert.equal(canonical(), `${SITE_BASE}/?feed=ipo`);
    assert.match(metaContent('robots'), /^index, follow/);

    applyViewSeo('latest', 'tender');
    assert.equal(canonical(), `${SITE_BASE}/?department=Tender`);

    applyViewSeo('latest', 'loksewa');
    assert.equal(canonical(), `${SITE_BASE}/?feed=loksewa`);

    applyViewSeo('top', 'all');
    assert.equal(canonical(), `${SITE_BASE}/`);

    applyViewSeo('saved', 'all');
    assert.equal(canonical(), `${SITE_BASE}/?feed=saved`);
    assert.equal(metaContent('robots'), 'noindex, nofollow');
  } finally {
    delete globalThis.document;
  }
});

test('built dist output substitutes configured site URL and emits discovery files', async () => {
  const expectedBase = normalizeSiteUrl(process.env.VITE_SITE_URL) || DEFAULT_SITE_URL;
  const escapedBase = expectedBase.replaceAll('.', '\\.');
  const distHtml = await read('dist/index.html');
  assert.doesNotMatch(distHtml, /%SITE_URL%/);
  assert.match(distHtml, new RegExp(`<link rel="canonical" href="${escapedBase}/" />`));
  assert.match(
    distHtml,
    new RegExp(`property="og:image" content="${escapedBase}/og-image\\.png"`),
  );

  const distRobots = await read('dist/robots.txt');
  assert.match(distRobots, new RegExp(`Sitemap: ${escapedBase}/sitemap\\.xml`));

  const distSitemap = await read('dist/sitemap.xml');
  assert.match(distSitemap, new RegExp(`<loc>${escapedBase}/</loc>`));

  const distCatalog = JSON.parse(await read('dist/.well-known/api-catalog'));
  assert.ok(Array.isArray(distCatalog.linkset));
});
