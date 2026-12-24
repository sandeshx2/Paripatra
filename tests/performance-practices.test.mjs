import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

// Keep Node's resolver aligned with Vite/TypeScript for extensionless imports
// so pure TS modules can be loaded directly in these performance tests.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith('file://')
    ) {
      const tsUrl = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(tsUrl))) {
        return nextResolve(tsUrl.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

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
  };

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

  const mainFile = javascriptFiles.find((name) => /^main-[^.]+\.js$/.test(name));
  const feedFrameFile = javascriptFiles.find((name) => /^feedFrame-[^.]+\.js$/.test(name));
  assert.ok(mainFile, 'main JavaScript entry exists');
  assert.ok(feedFrameFile, 'separate feed frame entry exists');

  assert.ok(
    (await gzipBytes(mainFile)) < 90 * 1024,
    'main entry stays below 90 KiB gzipped (existing budget has headroom)',
  );
  assert.ok(
    (await gzipBytes(feedFrameFile)) < 8 * 1024,
    'embedded feed frame stays below 8 KiB gzipped',
  );
  const cssBytes = await Promise.all(cssFiles.map(gzipBytes));
  assert.ok(
    cssBytes.reduce((total, size) => total + size, 0) < 8 * 1024,
    'CSS stays below 8 KiB gzipped before considering the 10 KiB hard cap',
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
    'no icon/webfont binaries are bundled after replacing Material Symbols with SVG icons',
  );
});

test('static caching policy marks only content-hashed assets immutable', async () => {
  const vercel = JSON.parse(await read('vercel.json'));
  const cacheControlFor = (source) => {
    const entry = vercel.headers.find((rule) => rule.source === source);
    assert.ok(entry, `vercel.json has a header rule for ${source}`);
    const header = entry.headers.find((item) => item.key.toLowerCase() === 'cache-control');
    return header?.value ?? '';
  };

  const assetCache = cacheControlFor('/assets/(.*)');
  assert.match(assetCache, /max-age=31536000/, 'hashed assets are cached for a year');
  assert.match(assetCache, /immutable/, 'hashed assets never revalidate');

  assert.match(cacheControlFor('/sw.js'), /max-age=0/, 'service worker always revalidates');
  assert.match(cacheControlFor('/manifest.webmanifest'), /max-age=\d+/, 'manifest has a TTL');
  assert.match(cacheControlFor('/offline.html'), /max-age=\d+/, 'offline shell has a TTL');

  const globallyCached = vercel.headers.find(
    (entry) =>
      entry.source === '/(.*)' &&
      entry.headers.some((header) => header.key.toLowerCase() === 'cache-control'),
  );
  assert.equal(
    globallyCached,
    undefined,
    'no catch-all Cache-Control rule; mutable HTML/API responses must not become immutable',
  );

  const immutableSources = vercel.headers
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
