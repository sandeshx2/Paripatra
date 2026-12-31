import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { load } from 'cheerio';
import { loadEnv, transformWithEsbuild } from 'vite';
import { minifyHtml } from '../server/minify-html.ts';
import './register-ts.mjs';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listSourceFiles(relativeDirectory, extensions) {
  const directory = new URL(`../${relativeDirectory}`, import.meta.url);
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = `${relativeDirectory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(relative, extensions)));
    } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
      files.push(relative);
    }
  }
  return files;
}

async function listDistFiles(relativeDirectory = 'dist') {
  const directory = new URL(`../${relativeDirectory}/`, import.meta.url);
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = `${relativeDirectory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await listDistFiles(relative)));
    } else {
      files.push(relative);
    }
  }
  return files;
}

test('calendar AD formatting reuses Intl formatters per options shape', async () => {
  const originalFormatter = Intl.DateTimeFormat;
  let constructorCalls = 0;

  Intl.DateTimeFormat = class extends originalFormatter {
    constructor(...args) {
      constructorCalls += 1;
      super(...args);
    }
  };

  try {
    const calendar = await import(
      `../src/nepali-calendar.ts?calendar-formatter-cache=${Math.random()}`
    );
    const ad = '2026-12-13';

    for (let index = 0; index < 42; index += 1) {
      assert.equal(calendar.formatAdDate(ad), 'Dec 13, 2026');
    }
    assert.equal(
      constructorCalls,
      1,
      '42 default formatting calls share a single Intl.DateTimeFormat',
    );

    const cell = { bs: '2083-08-27', ad, isSaturday: false };
    for (let index = 0; index < 42; index += 1) {
      assert.match(calendar.describeSelectedDay(cell, ad), /27 Mangsir 2083/);
    }
    assert.equal(
      constructorCalls,
      2,
      'weekday formatting is constructed once and reused across all 42 cells',
    );

    calendar.formatAdDate(ad, {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    assert.equal(constructorCalls, 2, 'an existing options shape hits the cache');
    assert.equal(calendar.formatAdDate(ad, { year: 'numeric', month: 'short', day: 'numeric' }), 'Dec 13, 2026');
    assert.equal(constructorCalls, 2, 'explicit default options reuse the fast path formatter');
    for (const timeZone of [undefined, 'UTC', 'Asia/Kathmandu', 'Pacific/Kiritimati', 'America/New_York']) {
      const options = { timeZone, year: 'numeric', month: 'short', day: 'numeric' };
      assert.equal(calendar.formatAdDate(ad, options), 'Dec 13, 2026');
      assert.equal(options.timeZone, timeZone, 'the caller retains its original time zone');
    }
    assert.equal(constructorCalls, 2, 'ignored time zones reuse the same UTC formatter');
  } finally {
    Intl.DateTimeFormat = originalFormatter;
  }
});

test('standalone feed frame constructs its date formatter once outside card rendering', async () => {
  const source = await read('src/feed-frame.ts');
  const constructions = source.match(/new Intl\.DateTimeFormat\(/g) ?? [];
  assert.equal(
    constructions.length,
    1,
    'feed frame must not construct a date formatter per card or per render',
  );

  const cacheDeclaration = source.indexOf('let cardDateFormatter');
  const formatFunction = source.indexOf('function formatCardDate');
  const cardRenderer = source.indexOf('function cardMarkup');
  assert.ok(cacheDeclaration > -1, 'module-level date formatter cache exists');
  assert.ok(formatFunction > cacheDeclaration, 'formatCardDate uses the module cache');
  assert.ok(cardRenderer > formatFunction, 'card markup follows the cached formatter');
  assert.match(
    source.slice(formatFunction, cardRenderer),
    /cardDateFormatter \?\?= new Intl\.DateTimeFormat\(/,
    'formatter is lazily constructed once and reused',
  );
});

test('HTML entries use display=swap with preconnects, no CSS @import, and no remote scripts', async () => {
  const entries = {
    'index.html': await read('index.html'),
    'faq.html': await read('faq.html'),
    'tools.html': await read('tools.html'),
    'map.html': await read('map.html'),
    'public/404.html': await read('public/404.html'),
  };
  const googleFontUrls = new Set();

  for (const [file, html] of Object.entries(entries)) {
    const stylesheetTags = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)];
    assert.ok(stylesheetTags.length > 0, `${file} declares its stylesheet`);

    for (const [tag] of stylesheetTags) {
      const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
      assert.ok(href, `${file} stylesheet tag has an href`);
      if (!/^https?:\/\//i.test(href)) continue;

      assert.match(
        href,
        /[?&]display=swap(?:&|$)/,
        `${file} remote font CSS must use display=swap to avoid invisible-text FOIT`,
      );
      const origin = new URL(href).origin;
      assert.match(
        html,
        new RegExp(
          `<link\\b[^>]*rel=["']preconnect["'][^>]*href=["']${escapeRegExp(origin)}["']` +
            `|<link\\b[^>]*href=["']${escapeRegExp(origin)}["'][^>]*rel=["']preconnect["']`,
          'i',
        ),
        `${file} preconnects to the remote stylesheet origin ${origin}`,
      );
      if (origin === 'https://fonts.googleapis.com') {
        googleFontUrls.add(href);
        assert.match(
          html,
          /<link\b[^>]*rel=["']preconnect["'][^>]*href=["']https:\/\/fonts\.gstatic\.com["']/i,
          `${file} preconnects to the gstatic font-file origin`,
        );
      }
    }

    assert.doesNotMatch(
      html,
      /<script\b[^>]*\bsrc=["']https?:\/\//i,
      `${file} must not add render-blocking third-party scripts`,
    );
  }
  assert.equal(googleFontUrls.size, 1, 'all HTML entries share one Google Fonts CSS URL');

  const sourceCss = await read('src/styles.css');
  assert.doesNotMatch(sourceCss, /@import\b/i, 'no serialising CSS @import');
  assert.doesNotMatch(
    sourceCss,
    /url\(\s*["']?https?:\/\//i,
    'CSS must not fetch unmanaged remote assets',
  );
});

test('every rendered img declares dimensions, alt text, and async decoding', async () => {
  // Discover HTML entries instead of hardcoding them, and scan .ts as well
  // as .tsx: feed-frame.ts builds HTML strings, so an <img> could appear
  // there without ever touching a .tsx file.
  const rootHtml = (await readdir(new URL('../', import.meta.url)))
    .filter((name) => name.endsWith('.html'))
    .map((name) => name);
  const publicHtml = (await readdir(new URL('../public/', import.meta.url)))
    .filter((name) => name.endsWith('.html'))
    .map((name) => `public/${name}`);
  const sourceFiles = await listSourceFiles('src', ['.ts', '.tsx']);
  const files = [...rootHtml, ...publicHtml, ...sourceFiles];
  let inspected = 0;

  // Attribute value: "double", 'single', or a JSX expression {x} / {"x"}.
  const attrValue = `(?:"[^"]*"|'[^']*'|\\{(?:[^{}]|\\{[^}]*\\})*\\})`;
  const attrPattern = (name) => new RegExp(`\\b${name}=${attrValue}`, 'i');
  const stringAttr = (tag, name) => {
    const match = tag.match(
      new RegExp(`\\b${name}=(?:"([^"]+)"|'([^']+)'|\\{\\s*["']([^"']+)["']\\s*\\})`, 'i'),
    );
    return (match?.[1] ?? match?.[2] ?? match?.[3])?.toLowerCase();
  };

  for (const file of files) {
    const source = await read(file);
    for (const [tag] of source.matchAll(/<img\b[^>]*>/gi)) {
      inspected += 1;
      assert.match(tag, attrPattern('src'), `${file}: img has a src`);
      assert.match(
        tag,
        attrPattern('width'),
        `${file}: img reserves width to prevent layout shift`,
      );
      assert.match(
        tag,
        attrPattern('height'),
        `${file}: img reserves height to prevent layout shift`,
      );
      assert.match(tag, attrPattern('alt'), `${file}: img declares alt text`);
      assert.match(
        tag,
        attrPattern('decoding'),
        `${file}: img declares a decoding mode`,
      );
      assert.equal(
        stringAttr(tag, 'decoding'),
        'async',
        `${file}: img decodes asynchronously to keep the main thread responsive`,
      );

      assert.ok(
        !(stringAttr(tag, 'fetchpriority') === 'high' && stringAttr(tag, 'loading') === 'lazy'),
        `${file}: an LCP image must not be lazy-loaded`,
      );
    }
  }

  assert.ok(inspected >= 2, 'the guard inspected the existing rendered images');
});

test('production bundles meet per-entry gzip budgets and ship no font files', async () => {
  const assetDirectory = new URL('../dist/assets/', import.meta.url);
  const entries = await readdir(assetDirectory, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const javascriptFiles = names.filter((name) => name.endsWith('.js'));
  const cssFiles = names.filter((name) => name.endsWith('.css'));
  const gzipBytes = async (name) =>
    gzipSync(await readFile(new URL(name, assetDirectory))).byteLength;

  assert.ok(cssFiles.length > 0, 'production CSS assets exist');
  const sizes = new Map(await Promise.all(javascriptFiles.map(async name => [name, await gzipBytes(name)])));
  assert.ok([...sizes.values()].reduce((sum, size) => sum + size, 0) < 120 * 1024,
    'all production JavaScript stays below 120 KiB gzipped');

  const mainFile = javascriptFiles.find((name) => /^main-[^.]+\.js$/.test(name));
  assert.ok(mainFile, 'main JavaScript entry exists');
  const env = loadEnv('production', process.cwd(), 'VITE_WEB_VITALS_ENDPOINT');
  const main = await read('dist/assets/' + mainFile);
  assert.equal(main.includes('paripatra:web-vital'), Boolean(env.VITE_WEB_VITALS_ENDPOINT),
    'the observer event identifies builds with a configured Web Vitals collector');
  const news = await read('dist/index.html');
  const initial = [...new Set([...news.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map(m => m[1]))];
  assert.ok(initial.includes(mainFile));
  assert.ok(!initial.some(file => /^(ReportsSection|ReportChart)-/.test(file)));
  const worker = await read('dist/sw.js');
  const calendar = load(await read('dist/calendar.html'));
  for (const component of ['NepaliCalendarPanel', 'CalendarTools', 'calendar-api']) {
    const file = javascriptFiles.find(name => name.startsWith(component + '-'));
    assert.ok(file, `${component} loads separately`);
    assert.ok(!initial.includes(file), `News does not preload ${component}`);
    assert.equal(calendar(`link[rel="modulepreload"][href="/assets/${file}"]`).length, 1,
      `the standalone calendar preloads ${component} once`);
    assert.ok(main.includes(file), `${component} can start loading directly from the main entry`);
    assert.ok(worker.includes('/assets/' + file), `${component} works offline`);
  }
  const initialSizes = initial.map(name => sizes.get(name));
  assert.ok(initialSizes.reduce((sum, size) => sum + size, 0) < 90 * 1024,
    'News including module preloads stays below 90 KiB gzipped');
  const feedFrameFile = javascriptFiles.find((name) => /^feedFrame-[^.]+\.js$/.test(name));
  assert.ok(feedFrameFile, 'separate feed frame entry exists');

  assert.ok(
    sizes.get(feedFrameFile) < 8 * 1024,
    'embedded feed frame stays below 8 KiB gzipped',
  );
  const cssBytes = await Promise.all(cssFiles.map(gzipBytes));
  assert.ok(
    cssBytes.reduce((total, size) => total + size, 0) < 8.5 * 1024,
    'CSS stays below 8.5 KiB gzipped',
  );

  for (const name of cssFiles) {
    const css = await readFile(new URL(name, assetDirectory), 'utf8');
    assert.doesNotMatch(css, /@import\b/i, `${name} has no serialising @import`);
    assert.doesNotMatch(
      css,
      /url\(\s*["']?https?:\/\//i,
      `${name} does not pull remote runtime assets`,
    );
  }

  const distFiles = await listDistFiles();
  const budgetedFiles = new Set([...javascriptFiles, ...cssFiles].map(name => 'dist/assets/' + name));
  assert.deepEqual(
    distFiles.filter(file => /\.(?:js|css)$/.test(file) && file !== 'dist/sw.js' && !budgetedFiles.has(file)),
    [],
    'every client chunk must be covered by the asset cache policy and gzip budgets',
  );
  const shippedFonts = distFiles.filter((file) => /\.(?:woff2?|ttf|otf|eot)$/i.test(file));
  assert.deepEqual(
    shippedFonts,
    [],
    'no icon/webfont binaries are bundled',
  );
});

test('static caching policy marks only content-hashed assets immutable', async () => {
  const pagesConfig = JSON.parse(await read('server/routes.json'));
  const cacheControlFor = (source) => {
    const entry = pagesConfig.headers.find((rule) => rule.source === source);
    assert.ok(entry, `server/routes.json has a header rule for ${source}`);
    const header = entry.headers.find((item) => item.key.toLowerCase() === 'cache-control');
    return header?.value ?? '';
  };

  const assetCache = cacheControlFor('/assets/(.*)');
  assert.match(assetCache, /max-age=31536000/, 'hashed assets are cached for a year');
  assert.match(assetCache, /immutable/, 'hashed assets never revalidate');

  assert.match(cacheControlFor('/sw.js'), /max-age=0/, 'service worker always revalidates');
  assert.match(cacheControlFor('/manifest.webmanifest'), /max-age=\d+/, 'manifest has a TTL');
  assert.match(cacheControlFor('/offline.html'), /max-age=\d+/, 'offline shell has a TTL');

  const staticImageRule = pagesConfig.headers.find((rule) =>
    rule.headers.some(
      (header) =>
        header.key.toLowerCase() === 'cache-control' &&
        header.value === 'public, max-age=86400',
    ),
  );
  assert.ok(staticImageRule, 'server/routes.json has a public, max-age=86400 rule');
  const staticImagePattern = new RegExp(`^${staticImageRule.source.replaceAll('.', '\\.')}$`);
  for (const asset of ['/404-himalaya.webp', '/og-image.png', '/og-image.svg']) {
    assert.match(
      asset,
      staticImagePattern,
      `${asset} is covered by the non-immutable public, max-age=86400 rule`,
    );
  }

  const globallyCached = pagesConfig.headers.find(
    (entry) =>
      entry.source === '/(.*)' &&
      entry.headers.some((header) => header.key.toLowerCase() === 'cache-control'),
  );
  assert.equal(
    globallyCached,
    undefined,
    'no catch-all Cache-Control rule; mutable HTML/API responses must not become immutable',
  );

  const immutableSources = pagesConfig.headers
    .filter((entry) =>
      entry.headers.some(
        (header) =>
          header.key.toLowerCase() === 'cache-control' && /\bimmutable\b/.test(header.value),
      ),
    )
    .map((entry) => entry.source);
  assert.deepEqual(
    immutableSources,
    ['/assets/(.*)'],
    'only content-hashed build assets may use immutable caching',
  );
});

test('reports use stable, separately cacheable JSON outside the shell', async () => {
  const policy = JSON.parse(await read('server/routes.json')).headers.find(rule => rule.source === '/data/(reports|reports-index|statistics|statistics-index|department-news).json');
  assert.ok(policy);
  assert.match(policy.headers[0].value, /max-age=300/);
  const files = await readdir('dist/assets');
  assert.ok(!files.some(name => name.endsWith('.json')));
  const reportsHtml = await read('dist/reports.html');
  assert.match(reportsHtml, /rel="preload" href="\/data\/reports-index\.json" as="fetch" crossorigin/);
  assert.doesNotMatch(reportsHtml, /href="\/data\/reports\.json"/);
  assert.doesNotMatch(await read('dist/index.html'), /\/data\//);
  const indexRaw = await read('dist/data/reports-index.json');
  assert.ok(Buffer.byteLength(indexRaw) < 16 * 1024, 'initial reports index stays under 16 KiB raw');
  const index = JSON.parse(indexRaw);
  for (const [group, field] of [['reports', 'date'], ['statistics', 'updated']]) {
    const dir = 'data/' + group;
    const sources = (await readdir(dir)).filter(file => file.endsWith('.json')).sort();
    const sets = await Promise.all(sources.map(async file => JSON.parse(await read(dir + '/' + file))));
    const expected = sets.flat().sort((a, b) => b[field].localeCompare(a[field]));
    assert.deepEqual(JSON.parse(await read('dist/' + dir + '.json')), expected);
    if (group === 'reports') {
      assert.equal(index.total, expected.length);
      assert.deepEqual(index.items, expected.slice(0, 12));
      const expectedCategories = {};
      for (const row of expected) {
        const list = (expectedCategories[row.source] ??= []);
        if (!list.includes(row.category)) list.push(row.category);
      }
      const expectedSources = Object.keys(expectedCategories).sort();
      for (const source of expectedSources) expectedCategories[source].sort();
      assert.deepEqual(index.sources, expectedSources);
      assert.deepEqual(index.publisherNames, Object.fromEntries(expected.map(row => [row.source, row.publisher])));
      assert.deepEqual(index.categoriesBySource, expectedCategories);
    }
  }
  const scripts = await Promise.all(files.filter(file => file.endsWith('.js')).map(file => read('dist/assets/' + file)));
  const statisticsHtml = await read('dist/statistics.html');
  assert.match(statisticsHtml, /rel="preload" href="\/data\/statistics-index\.json" as="fetch" crossorigin/);
  assert.doesNotMatch(statisticsHtml, /href="\/data\/reports\.json"/);
  const js = scripts.join('\n');
  assert.match(js, /\/data\/reports-index\.json/);
  assert.match(js, /\/data\/reports-search\.json/);
  assert.match(js, /\/data\/reports-meta\//);
  assert.match(js, /\/data\/reports\.json/);
  assert.match(js, /\/data\/statistics-index\.json/);
  assert.doesNotMatch(js, /(?:nrb|mof|nso)-[a-f0-9]{16}|giwmscdnone\.gov\.np/);
  const searchRaw = await read('dist/data/reports-search.json');
  assert.ok(Buffer.byteLength(searchRaw) < 1.5 * 1024 * 1024, 'compact report search index stays under 1.5 MiB raw');
  assert.ok(gzipSync(searchRaw).byteLength < 250 * 1024, 'compact report search index stays under 250 KiB gzipped');
  const searchData = JSON.parse(searchRaw);
  const meta0 = JSON.parse(await read('dist/data/reports-meta/0.json'));
  assert.equal(meta0.length, Math.min(searchData.chunkSize, searchData.rows.length));
  const fullReports = JSON.parse(await read('dist/data/reports.json'));
  assert.equal(searchData.rows.length, fullReports.length);
  assert.equal(meta0[0][0], fullReports[0].id);
  assert.equal(meta0[0][1], fullReports[0].url);
  assert.equal(meta0[0][2], fullReports[0].fileUrl);
});

test('standalone and React pages share dropdown scrollbar defaults inline', async () => {
  const css = await read('src/scrollbars.css');
  const { code } = await transformWithEsbuild(css, 'scrollbars.css', { loader: 'css', minify: true });
  for (const entry of ['index', 'calendar', 'reports', 'statistics', 'map', 'faq', 'tools']) {
    const html = await read(`dist/${entry}.html`);
    assert.ok(html.includes(`<style>${code.trim()}</style>`), entry);
  }
});

test('built HTML revalidates and loads the shared fonts without blocking paint', async () => {
  const headers = await read('dist/_headers');
  const files = (await readdir('dist')).filter(name => name.endsWith('.html'));
  for (const name of files) {
    const rule = headers.split(/^\//m).find(block => block.startsWith(name + '\n'));
    const policy = name === 'offline.html' ? 'max-age=300' : 'max-age=0, must-revalidate';
    assert.ok(rule?.includes('  Cache-Control: public, ' + policy + '\n'), name);
    const html = await read('dist/' + name);
    assert.doesNotMatch(html, /<!--/, name);
    const $ = load(html, { scriptingEnabled: false });
    for (const style of $('style')) assert.doesNotMatch($(style).text(), /\n/, name);
    if (name === 'offline.html' || name === 'feed-frame.html') continue;
    const link = $('head link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]');
    assert.equal(link.length, 1, name);
    assert.equal(link.attr('media'), 'print', name);
    assert.match(link.attr('onload'), /this\.media='all'/, name);
    assert.equal($('noscript link[rel="stylesheet"]').attr('href'), link.attr('href'), name);
  }
});

test('inline minification keeps markup, JSON escaping and script boundaries intact', async () => {
  const json = String.raw`{ "name": "\u003c/script>\u003cb>text" }`;
  const html = await minifyHtml(`<!-- remove --><pre> a   b </pre>
    <script type="application/json">${json}</script>
    <script src="/app.js"></script><script>window.label = "<!--keep-->";</script>`);
  const $ = load(html);
  assert.doesNotMatch(html, /remove/);
  assert.equal($('pre').text(), ' a   b ');
  assert.equal($('script').length, 3);
  assert.deepEqual(JSON.parse($('script').first().text()), JSON.parse(json));
  assert.equal($('script[src]').attr('src'), '/app.js');
  assert.match($('script').last().text(), /keep/);
  for (const entry of ['index', 'faq', 'map']) {
    const page = load(await read('dist/' + entry + '.html'));
    const data = page('script[type="application/ld+json"], script[type="application/json"]').text();
    assert.doesNotMatch(data, /\n/, entry);
    const payload = JSON.parse(data);
    if (entry === 'map') assert.equal(payload.districts.length, 77);
    if (entry === 'faq') assert.equal(payload.mainEntity.length, page('.faq-item').length);
    if (entry === 'index') assert.equal(payload['@graph'].length, 4);
  }
});

test('department filters use a separately cached snapshot with the same tags as the API', async () => {
  const { classifyNotice } = await import('../server/news-topics.ts');
  const file = 'data/department-news.json';
  const rows = JSON.parse(await read(file));
  const built = JSON.parse(await read('dist/' + file));
  assert.deepEqual(built, rows.map(classifyNotice));
  assert.match(await read('dist/_headers'), /\/data\/department-news\.json\n  Cache-Control: public, max-age=300, must-revalidate/);
  const js = await readdir('dist/assets');
  assert.ok(!js.some(name => name.startsWith('department-news-')));
});
