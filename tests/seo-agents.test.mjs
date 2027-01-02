import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { load } from 'cheerio';
import { SEO_VIEWS, SUBJECT_VIEWS } from '../scripts/seo-pages.mjs';
import { subjectNotices } from '../server/news.ts';
import previews from '../data/feed-previews.json' with { type: 'json' };
import departments from '../data/department-news.json' with { type: 'json' };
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
  assert.match(html, /<link rel="canonical" href="%SITE_URL%\/news" \/>/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:image" content="%SITE_URL%\/og-image\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /name="twitter:image" content="%SITE_URL%\/og-image\.png"/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /href="\/llms\.txt" title="Paripatra llms\.txt/);
  assert.match(html, /href="\/openapi\.json"/);
  const $ = load(await read('dist/index.html'));
  assert.equal($('main h1').length, 1);
  assert.equal($('footer a[href="/news?feed=loksewa"]').length, 1);

  const ldJson = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldJson, 'JSON-LD block present');
  const graph = JSON.parse(ldJson[1]);
  const types = graph['@graph'].map((node) => node['@type']);
  assert.deepEqual(types.sort(), ['ItemList', 'Organization', 'WebApplication', 'WebSite']);
});

test('faq.html is a crawlable FAQ page at the clean /faq route', async () => {
  const faq = await read('faq.html');
  const faqPage = SEO_PAGES.find((page) => page.key === 'faq');
  assert.ok(faqPage, 'FAQ is registered in SEO_PAGES (sitemap + llms.txt)');
  assert.equal(faqPage.path, '/faq');

  // Static head mirrors SEO_PAGES; canonical keeps the clean route.
  assert.match(faq, new RegExp(`<link rel="canonical" href="%SITE_URL%/faq" />`));
  assert.equal(faq.match(/<title>([^<]+)<\/title>/)?.[1], faqPage.title);
  assert.equal(faq.match(/<meta\s+name="description"\s+content="([^"]+)"/)?.[1], faqPage.description);
  assert.doesNotMatch(faq, /name="robots" content="noindex/);
  assert.match(faq, /<h1>Frequently asked questions<\/h1>/);
  assert.match(faq, /href="\/news\?feed=loksewa"/, 'links the Loksewa feed');
  assert.match(faq, /href="\/news\?feed=ipo"/, 'links the IPO feed');
  assert.match(faq, /href="\/news\?department=Tender"/, 'links the tenders view');

  assert.match(faq, /href="\/reports"/, 'links the report directory');
  assert.match(faq, /href="\/calander"/, 'links the Nepali calendar');

  // Keep search results in sync with the questions and answers readers see.
  const ldJson = faq.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldJson, 'FAQPage JSON-LD present');
  const schema = JSON.parse(ldJson[1]);
  assert.equal(schema['@type'], 'FAQPage');
  const sections = [...faq.matchAll(/<section class="faq-item">\s*<h2>([^<]+)<\/h2>\s*<p>([\s\S]+?)<\/p>/g)];
  assert.equal(sections.length, 13);
  assert.equal(schema.mainEntity.length, sections.length);
  for (const [index, question] of schema.mainEntity.entries()) {
    const [, heading, answer] = sections[index];
    assert.equal(question['@type'], 'Question');
    assert.equal(question.name, heading);
    assert.equal(question.acceptedAnswer.text, answer.replace(/<[^>]+>/g, '').trim().replace(/\s+/g, ' '));
  }

  // Clean-route wiring: Worker rewrite + Vite dev/preview input entry.
  const pagesConfig = JSON.parse(await read('server/routes.json'));
  assert.ok(pagesConfig.rewrites.some(rule => rule.source === '/faq' && rule.destination === '/faq.html'));
  assert.ok(pagesConfig.rewrites.some(rule => rule.source === '/faq/' && rule.destination === '/faq.html'));
  assert.match(faq, /color-scheme:\s*light;/, 'explicit light color-scheme for light-dark() scrollbars');
  const viteConfig = await read('vite.config.ts');
  assert.match(viteConfig, /faqCleanRoute/, 'dev/preview serve /faq locally');
  assert.match(viteConfig, /\.\/faq\.html/, 'faq.html is a Vite build entry');

  const index = await read('dist/index.html');
  assert.equal(load(index)('footer a[href="/faq"]').text(), 'FAQ');
  assert.match(index, /\/faq/, 'ItemList structured data lists /faq');
  const built = load(await read('dist/faq.html'));
  assert.deepEqual(JSON.parse(built('script[type="application/ld+json"]').text()).mainEntity, schema.mainEntity);
  for (const href of ['/map', '/tools', '/reports', '/news', '/calander']) {
    assert.equal(built(`footer a[href="${href}"]`).length, 1);
  }

  // Sitemap + llms.txt pick /faq up from SEO_PAGES automatically.
  const sitemap = buildSitemapXml('https://paripatra.example.com');
  assert.ok(sitemap.includes('<loc>https://paripatra.example.com/faq</loc>'), 'sitemap lists /faq');
});

test('generated robots/sitemap/llms/catalog cover search + AI crawlers', () => {
  const siteUrl = 'https://paripatra.example.com';

  const robots = buildRobotsTxt(siteUrl);
  assert.match(robots, /^User-agent: \*/m);
  assert.doesNotMatch(robots, /Disallow: \/api/);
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

  const llms = buildLlmsTxt(siteUrl);
  assert.ok(llms.startsWith('# Paripatra'));
  assert.match(llms, /\/api\/updates/);
  assert.match(llms, /\/api\/loksewa/);
  assert.match(llms, /\/api\/ipo/);
  assert.match(llms, /\/api\/search/);
  assert.match(llms, /sarkari jagir/);
  assert.doesNotMatch(llms, /undefined|%SITE_URL%/);
  assert.match(llms, /eight hours/);
  for (const page of SEO_PAGES) assert.ok(llms.includes(`(${siteUrl}${page.path})`));

  const catalog = JSON.parse(buildApiCatalog(siteUrl));
  assert.ok(Array.isArray(catalog.linkset));
  const anchors = catalog.linkset.map((entry) => entry.anchor);
  assert.ok(anchors.includes(`${siteUrl}/api/updates`));
  assert.ok(anchors.includes(`${siteUrl}/api/search`));
});

test('openapi.json is valid and documents every feed endpoint', async () => {
  const spec = JSON.parse(await read('public/openapi.json'));
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(Object.keys(spec.paths).sort(), ['/api/ipo', '/api/loksewa', '/api/search', '/api/updates']);
  for (const path of Object.values(spec.paths)) {
    assert.ok(path.get, 'each endpoint has a GET');
    assert.ok(path.get.responses['200'], 'each endpoint documents 200');
    assert.ok(path.get.responses['502'], 'each endpoint documents upstream 502');
    assert.ok(path.get.responses.default, 'each endpoint documents upstream status passthrough');
  }
});

test('discovery headers and feed-frame indexing rules hold', async () => {
  const pagesConfig = JSON.parse(await read('server/routes.json'));
  const flat = JSON.stringify(pagesConfig);
  assert.match(flat, /llms\.txt/);
  assert.match(flat, /X-Robots-Tag/);
  assert.match(flat, /\/\.well-known\/api-catalog/);
  assert.match(flat, /application\/linkset\+json/);

  const feedFrame = await read('feed-frame.html');
  assert.match(feedFrame, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(feedFrame, /<title>Paripatra feed frame<\/title>/);
});

test('runtime seo.ts uses shared SEO_VIEWS and defaults to production URL', async () => {
  assert.equal(DEFAULT_SITE_URL, 'https://paripatra.sandeshx2.com');
  const seo = await read('src/seo.ts');
  assert.match(seo, /from '\.\.\/scripts\/seo-pages\.mjs'/);
  assert.match(seo, /DEFAULT_SITE_URL/);
  assert.match(seo, /index, follow/);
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
    assert.equal(canonical(), `${SITE_BASE}/news?feed=ipo`);
    assert.match(metaContent('robots'), /^index, follow/);

    applyViewSeo('latest', 'tender');
    assert.equal(canonical(), `${SITE_BASE}/news?department=Tender`);

    applyViewSeo('latest', 'loksewa');
    assert.equal(canonical(), `${SITE_BASE}/news?feed=loksewa`);

    for (const [topic, view] of Object.entries(SUBJECT_VIEWS)) {
      applyViewSeo('top', topic);
      assert.equal(canonical(), SITE_BASE + view.path);
      assert.equal(globalThis.document.title, view.title);
    }

    applyViewSeo('top', 'all', 'calendar');
    assert.match(globalThis.document.title, /Nepali Calendar/);
    assert.equal(canonical(), `${SITE_BASE}/calander`);

    applyViewSeo('top', 'all');
    assert.equal(canonical(), `${SITE_BASE}/news`);
  } finally {
    delete globalThis.document;
  }
});

test('built dist output substitutes configured site URL and emits discovery files', async () => {
  const expectedBase = normalizeSiteUrl(process.env.VITE_SITE_URL) || DEFAULT_SITE_URL;
  const escapedBase = expectedBase.replaceAll('.', '\\.');
  const distHtml = await read('dist/index.html');
  assert.doesNotMatch(distHtml, /%SITE_URL%/);
  assert.match(distHtml, new RegExp(`<link rel="canonical" href="${escapedBase}/news" />`));
  assert.match(
    distHtml,
    new RegExp(`property="og:image" content="${escapedBase}/og-image\\.png"`),
  );

  const distRobots = await read('dist/robots.txt');
  assert.match(distRobots, new RegExp(`Sitemap: ${escapedBase}/sitemap\\.xml`));

  const distSitemap = await read('dist/sitemap.xml');
  assert.match(distSitemap, new RegExp(`<loc>${escapedBase}/news</loc>`));

  const distCatalog = JSON.parse(await read('dist/.well-known/api-catalog'));
  assert.ok(Array.isArray(distCatalog.linkset));

  // The /faq rewrite target is built with %SITE_URL% substituted.
  const distFaq = await read('dist/faq.html');
  assert.doesNotMatch(distFaq, /%SITE_URL%/);
  assert.match(distFaq, new RegExp(`<link rel="canonical" href="${escapedBase}/faq" />`));
  assert.match(distFaq, /<h1>Frequently asked questions<\/h1>/);
  assert.ok(distSitemap.includes(`<loc>${expectedBase}/faq</loc>`), 'built sitemap lists /faq');
});

test('feed rewrites serve matching HTML before JavaScript runs', async () => {
  const base = normalizeSiteUrl(process.env.VITE_SITE_URL) || DEFAULT_SITE_URL;
  const { rewrites, headers } = JSON.parse(await read('server/routes.json'));
  assert.deepEqual(headers.find(rule => rule.source === '/api/(.*)').headers,
    [{ key: 'X-Robots-Tag', value: 'noindex' }]);
  for (const page of SEO_PAGES.filter(page => page.key in SEO_VIEWS)) {
    const route = page.path.startsWith('/news?')
      ? (() => {
          const [[key, value]] = new URL(page.path, base).searchParams;
          return rewrites.find(rule => rule.source === '/news' &&
            rule.has?.some(match => match.type === 'query' && match.key === key && match.value === value));
        })()
      : rewrites.find(rule => rule.source === page.path && !rule.has);
    assert.ok(route, `server/routes.json rewrites ${page.path}`);
    const html = await read('dist' + route.destination);
    const title = page.title.replaceAll('&', '&amp;');
    assert.ok(html.includes(`<title>${title}</title>`));
    const $ = load(html);
    assert.equal($('#root main h1').length, 1);
    assert.ok($('main h1').text().length > 8);
    assert.equal($('main header p').text(), page.description);
    assert.equal($('main footer').length, 0);
    for (const {path} of SEO_PAGES) assert.equal($(`footer nav a[href="${path}"]`).length, 1, path);
    assert.equal($('footer a[href="/llms.txt"]').length, 1);
    assert.equal($('footer a[href="/openapi.json"]').length, 1);
    assert.ok(html.includes(`name="description"\n      content="${page.description}"`));
    assert.deepEqual([...html.matchAll(/rel="canonical" href="([^"]+)"/g)].map(m => m[1]),
      [base + page.path]);
    assert.ok(html.includes(`property="og:url" content="${base}${page.path}"`));
    assert.match(html, /<script type="module"[^>]*src="\/assets\//);
  }
  const indexHtml = await read('index.html');
  assert.match(indexHtml, /%SITE_URL%\/reports/, 'ItemList lists /reports');
  assert.match(indexHtml, /%SITE_URL%\/calander/, 'ItemList lists /calander');
});

test('calendar aliases and trailing slashes resolve to the same built page', async () => {
  const { rewrites } = JSON.parse(await read('server/routes.json'));
  for (const path of ['/calendar', '/calander', '/reports', '/statistics', '/tools', '/faq']) {
    for (const suffix of ['', '/']) {
      const route = rewrites.find(rule => rule.source === path + suffix);
      const expected = path === '/reports' ? '/reports.html' : path === '/statistics' ? '/statistics.html' : path === '/tools' ? '/tools.html' : path === '/faq' ? '/faq.html' : '/calendar.html';
      assert.equal(route?.destination, expected);
    }
  }
  const tools = await read('tools.html');
  assert.match(tools, /theme === 'dark' \|\| theme === 'light'/, 'tools.html ignores invalid stored theme values');
  assert.match(tools, /aria-controls/, 'tools.html unit pickers reference their listbox');
  assert.match(tools, /event\.key === 'Escape' && !list\.hidden/, 'tools.html ignores Escape when closed');
  assert.match(tools, /option\.value === unit/, "unit selection survives translated option labels");
  const notFound = await read('public/404.html');
  assert.match(notFound, /src="\/404-himalaya\.webp" width="1280" height="400"/, '404 image dimensions match optimized asset');
  const main = await read('src/main.tsx');
  assert.match(main, /\/\^\\\/\(reports\|statistics\)\\\/\?\$\/\.test\(location\.pathname\)/, 'Reports and Statistics stale-chunk recovery handles trailing slash');
  assert.match(main, /getElementById\('latest-reports'\)/, 'keeps the server-rendered reports preview');
  assert.match(main, /getElementById\('statistics-preview'\)/, 'keeps the server-rendered statistics preview');
  assert.match(main, /initial=\{previewFor\(activeSection\)\}/, 'passes the preview into the lazy section');
});

test('reports and statistics keep useful initial HTML before the index loads', async () => {
  const reports = load(await read('dist/reports.html'), { scriptingEnabled: false });
  assert.equal(reports('#root #latest-reports').length, 1);
  assert.match(reports('#latest-reports').text(), /Recent publications/);
  assert.ok(reports('#latest-reports article a[href]').length > 0);
  const statistics = load(await read('dist/statistics.html'), { scriptingEnabled: false });
  assert.equal(statistics('#root #statistics-preview').length, 1);
  assert.match(statistics('#statistics-preview .census').text(), /Population by province/);
  assert.match(statistics('#statistics-preview .census').text(), /29,164,578 people/);
});

test('standalone entries resolve in development, preview and production', async () => {
  const { readdir } = await import('node:fs/promises');
  const { loadConfigFromFile } = await import('vite');
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' });
  const inputs = Object.values(config.build.rollupOptions.input);
  const { rewrites } = JSON.parse(await read('server/routes.json'));
  const { assets } = JSON.parse(await read('wrangler.jsonc'));
  const files = (await readdir(new URL('../', import.meta.url)))
    .filter(file => file.endsWith('.html') && !['index.html', 'feed-frame.html'].includes(file));

  // Exercise the local clean-route handlers without binding server ports.
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    const handlers = [];
    for (const plugin of config.plugins.flat()) {
      if (!['faq-clean-route', 'not-found-page'].includes(plugin.name)) continue;
      plugin[hook]({
        middlewares: { use(handler) { handlers.push(handler); } },
        transformIndexHtml: async (_path, html) => html,
      });
    }
    for (const file of files) {
      const clean = '/' + file.slice(0, -5);
      assert.ok(inputs.some(name => name.endsWith('/' + file)), file + ' missing from Rollup');
      const built = await read('dist/' + file);
      for (const url of [clean, clean + '/', '/' + file]) {
        if (url !== '/' + file) {
          assert.ok(assets.run_worker_first.includes(url), url);
          assert.equal(rewrites.find(rule => rule.source === url)?.destination, '/' + file, url);
        }
        const req = { url, method: 'GET', headers: { accept: 'text/html' } };
        const res = { setHeader() {}, writeHead(code) { this.statusCode = code; }, end(body) { this.body = body; } };
        for (const handler of handlers) {
          let forwarded = false;
          await handler(req, res, () => { forwarded = true; });
          if (!forwarded) break;
        }
        if (res.statusCode != null) {
          assert.equal(res.statusCode, 200, hook + ' ' + url);
          assert.ok(res.body.includes(built.match(/<title>.*?<\/title>/)[0]));
        } else {
          assert.equal(req.url, '/' + file, hook + ' ' + url);
        }
      }
    }
  }
});

test('news HTML carries the ten latest dated notices as accessible, linked articles before scripts run', async () => {
  const home = [...previews.home, ...departments.map(({ title, url, author, publishedDate }) =>
    ({ title, url, publisher: author.department, date: publishedDate }))];
  const reports = JSON.parse(await read('dist/data/reports-index.json')).items;
  for (const [file, rows] of Object.entries({ index: home, tender: previews.tender, loksewa: previews.loksewa, reports })) {
    const expected = rows.slice().sort((a, b) => b.date.localeCompare(a.date))
      .filter((row, index, sorted) => row.date && sorted.findIndex(other => other.url === row.url) === index)
      .slice(0, 10);
    const html = await read(`dist/${file}.html`);
    for (const scriptingEnabled of [true, false]) {
      const $ = load(html, { scriptingEnabled });
      const items = $('main [itemtype="https://schema.org/ItemList"] ol > li');
      assert.equal(items.length, expected.length, file);
      if (file === 'index') assert.equal(items.length, 10);
      items.each((i, el) => {
        const row = expected[i];
        const item = $(el);
        assert.equal(item.find('[itemprop="position"]').attr('content'), String(i + 1));
        assert.equal(item.find('article a[href]').attr('href'), row.url);
        assert.equal(item.find('a h3').text(), row.title);
        assert.equal(item.find('time').attr('datetime'), row.date);
        assert.equal(item.find('.story-source').text(), row.publisher);
      });
      assert.equal($('main [hidden], main [aria-hidden="true"]').length, 0);
    }
  }
  for (const page of ['calendar', 'ipo', 'reports']) {
    assert.equal(load(await read(`dist/${page}.html`))('#latest-notices').length, 0);
  }
});

test('map and tools keep their own HTML, page metadata and discovery links', async () => {
  for (const key of ['map', 'tools']) {
    const page = SEO_PAGES.find(page => page.key === key);
    const $ = load(await read('dist/' + key + '.html'));
    assert.equal($('title').text(), page.title);
    assert.equal($('meta[name="description"]').attr('content'), page.description);
    assert.equal($('main h1').length, 1);
    assert.equal($('#root').length, 0);
    assert.equal($('meta[property="og:title"]').attr('content'), page.title);
    assert.equal($('meta[property="og:url"]').attr('content'), $('link[rel="canonical"]').attr('href'));
    assert.equal($('a[href="/faq"]').length >= 1, true);
    if (key === 'map') {
      assert.equal($('footer a[href="/faq"]').length, 1);
    } else {
      assert.equal($('footer').length, 0);
    }
    assert.ok($('link[rel="canonical"]').attr('href').endsWith(page.path));
  }
});

test('direct topic links start with the latest matching notices even without JavaScript', async () => {
  for (const [topic, view] of Object.entries(SUBJECT_VIEWS)) {
    const $ = load(await read('dist/' + topic + '.html'), { scriptingEnabled: false });
    assert.equal($('main h1').text(), view.heading);
    assert.ok($('link[rel="canonical"]').attr('href').endsWith(view.path));
    const rows = subjectNotices(topic).map(row => ({
      title: row.title, url: row.url ?? 'https://nepal.gov.np/updates/' + row.id,
      date: row.publishedDate || new Date(Date.parse(row.createdAt) + 20_700_000).toISOString().slice(0, 10),
    })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
    const items = $('#latest-notices article a');
    assert.equal(items.length, rows.length, topic);
    if (rows.length) assert.equal($('#latest-notices').attr('data-feed'), topic);
    items.each((i, element) => {
      assert.equal($(element).attr('href'), rows[i].url, topic);
      assert.equal($(element).find('h3').text(), rows[i].title);
    });
  }
});

test('Vite serves the correct reader for feed queries and slash aliases in dev and preview', async () => {
  const { loadConfigFromFile } = await import('vite');
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' });
  const plugins = config.plugins.flat();
  const plugin = plugins.find(p => p.name === 'seo-discovery-files');
  const notFound = plugins.find(p => p.name === 'not-found-page');
  plugin.configResolved({ mode: 'development' });
  let rewrite;
  let guard;
  plugin.configurePreviewServer({ middlewares: { use(handler) { rewrite = handler; } } });
  notFound.configureServer({ middlewares: { use(handler) { guard = handler; } } });
  const template = await read('index.html');
  for (const [path, key] of [
    ['/news', 'home'], ['/news?sort=latest&feed=loksewa', 'loksewa'], ['/news?feed=ipo', 'ipo'],
    ['/news?department=Tender', 'tender'], ['/calendar', 'calendar'], ['/calander', 'calendar'], ['/reports', 'reports'], ['/statistics', 'statistics'],
    ...Object.entries(SUBJECT_VIEWS).map(([key, view]) => [view.path, key]),
  ]) {
    for (const suffix of ['', '/']) {
      const url = new URL(path, DEFAULT_SITE_URL);
      const req = { method: 'GET', url: url.pathname + suffix + url.search, headers: { accept: 'text/html' } };
      let allowed = false;
      guard(req, { writeHead() { assert.fail('unexpected 404 for ' + req.url); }, end() {} }, () => { allowed = true; });
      assert.ok(allowed, 'not-found-page allows ' + req.url);
      const dev = load(plugin.transformIndexHtml(template, { server: {}, path: '/index.html', originalUrl: req.url }));
      assert.equal(dev('title').text(), SEO_VIEWS[key].title, req.url);
      rewrite(req, {}, () => {});
      assert.equal(req.url, '/' + (key === 'home' ? 'index' : key) + '.html' + url.search);
    }
  }
});
