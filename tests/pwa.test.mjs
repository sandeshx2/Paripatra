import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

function pngSize(bytes) {
  // PNG IHDR: 8-byte signature, then width/height as big-endian uint32.
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test('manifest is installable: identity, display, icons and shortcuts', async () => {
  const manifest = JSON.parse(await read('public/manifest.webmanifest'));
  assert.equal(manifest.name.length > 0, true);
  assert.equal(manifest.short_name, 'Paripatra');
  assert.equal(manifest.start_url, '/news');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.id, '/');
  assert.ok(['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display));
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  // Installed-app icon is a white logo on black (splash matches it); the
  // transparent maroon browser-tab favicon must not be the manifest icon.
  assert.equal(manifest.background_color, '#000000', 'splash matches the black installed icon');
  assert.ok(
    manifest.icons.some((icon) => icon.src === '/icon.svg'),
    'manifest SVG icon is the black-background /icon.svg, not favicon.svg',
  );
  const iconSvg = await read('public/icon.svg');
  assert.match(iconSvg, /<rect[^>]+fill="#000000"/, 'icon.svg has a black background');
  assert.match(iconSvg, /stroke:\s*#FFFFFF/, 'icon.svg logo strokes are white');
  assert.equal(manifest.prefer_related_applications, false);

  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(sizes.includes('192x192'), 'install requires a 192px PNG icon');
  assert.ok(sizes.includes('512x512'), 'install requires a 512px PNG icon');
  assert.ok(
    manifest.icons.some((icon) => icon.purpose === 'maskable'),
    'maskable icon for Android adaptive icons',
  );

  // Declared sizes must match the actual PNG dimensions on disk.
  for (const icon of manifest.icons.filter((entry) => entry.src.endsWith('.png'))) {
    const bytes = await readFile(new URL(`../public${icon.src}`, import.meta.url));
    const [width, height] = pngSize(bytes);
    assert.equal(`${width}x${height}`, icon.sizes, `${icon.src} is really ${icon.sizes}`);
  }

  const shortcutUrls = manifest.shortcuts.map((shortcut) => shortcut.url);
  for (const expected of ['/news', '/news?feed=ipo', '/news?feed=loksewa', '/news?department=Tender']) {
    assert.ok(shortcutUrls.includes(expected), `shortcut for ${expected}`);
  }
});

test('index.html carries iOS home-screen meta tags alongside the manifest link', async () => {
  const html = await read('index.html');
  assert.match(html, /name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Paripatra"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/icon-180\.png"/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
});

test('pagesConfig headers serve the worker uncached and the manifest with its MIME type', async () => {
  const pagesConfig = JSON.parse(await read('server/routes.json'));
  const flat = JSON.stringify(pagesConfig);
  assert.match(flat, /application\/manifest\+json/);
  const swEntry = pagesConfig.headers.find((entry) => entry.source === '/sw.js');
  assert.ok(swEntry, '/sw.js header rule exists');
  assert.equal(
    swEntry.headers.find((header) => header.key === 'Service-Worker-Allowed')?.value,
    '/',
  );
  const cacheControl = swEntry.headers.find((header) => header.key === 'Cache-Control')?.value ?? '';
  assert.match(cacheControl, /max-age=0/, 'a stale worker must never be served from cache');
});

test('offline fallback page is standalone (no external assets)', async () => {
  const html = await read('public/offline.html');
  assert.match(html, /<title>Paripatra — offline<\/title>/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:\/\//, 'no remote stylesheets');
  assert.doesNotMatch(html, /<script[^>]+src=/, 'no script dependencies');
  assert.match(html, /location\.reload\(\)/, 'retry button reloads');
});

test('service worker registers in production without intercepting native app installation', async () => {
  const main = await read('src/main.tsx');
  assert.match(main, /registerServiceWorker\(\)/);
  assert.doesNotMatch(main, /<InstallApp\b/, 'Install app button is removed from the reader');
  assert.doesNotMatch(main, /initInstallCapture/);

  const pwa = await read('src/pwa.ts');
  assert.doesNotMatch(pwa, /beforeinstallprompt|preventDefault\(\)/);
  assert.match(pwa, /if \(!import\.meta\.env\.PROD\) return;/);
});

test('built dist includes the service worker, offline page and manifest', async () => {
  // `npm test` runs the production build before these tests.
  const distSw = await read('dist/sw.js');
  assert.match(distSw, /paripatra-v8/);
  assert.match(distSw, /-static-[0-9a-f]{16}/);
  assert.doesNotMatch(distSw, /assets\/feedFrame-/, 'the separate embed is not part of the news shell');
  assert.ok(distSw.includes('/icon.svg'), 'precaches the black-background SVG icon');
  assert.ok(distSw.includes('/faq.html'), 'precaches the FAQ page for offline visits');
  assert.doesNotMatch(distSw, /__PWA_BUILD_ASSETS__/, 'token replaced at build time');
  // The emitted worker precaches this build's hashed JS/CSS (and those
  // files really exist in dist), so even a first visit works offline.
  const assets = [...distSw.matchAll(/"(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  assert.ok(assets.some((a) => /\/assets\/main-[^/]+\.js$/.test(a)), 'main JS precached');
  assert.ok(assets.some((a) => /\/assets\/main-[^/]+\.css$/.test(a)), 'main CSS precached');
  for (const asset of assets) {
    await read(`dist${asset}`);
  }
  await read('dist/offline.html');
  await read('dist/manifest.webmanifest');
});
