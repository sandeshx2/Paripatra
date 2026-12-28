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
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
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

test('service worker precaches the app shell and never caches API routes as static', async () => {
  const sw = await read('sw.template.js');
  assert.match(sw, /addEventListener\('install'/);
  assert.match(sw, /addEventListener\('activate'/);
  assert.match(sw, /addEventListener\('fetch'/);
  assert.match(sw, /skipWaiting\(\)/, 'new worker takes over without manual reload');
  assert.match(sw, /clients\.claim\(\)/);
  assert.match(sw, /offline\.html/, 'offline fallback is part of the worker');
  for (const url of ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']) {
    assert.ok(sw.includes(url), `precaches ${url}`);
  }
  // Build assets are injected by the Vite plugin so a first visit works
  // fully offline; a failed cache write must never break a response.
  assert.match(sw, /\/\*__PWA_BUILD_ASSETS__\*\/\[\]/);
  assert.match(sw, /putSafely/);
  assert.match(sw, /event\.preloadResponse/, 'navigation preload is consumed');
  // Live feeds must stay network-first with a cache fallback, never be
  // precached at install time (they change every few minutes).
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  const precacheBlock = sw.slice(sw.indexOf('PRECACHE_URLS'), sw.indexOf('];', sw.indexOf('PRECACHE_URLS')));
  assert.doesNotMatch(precacheBlock, /\/api\//);
  // Old cache versions are deleted on activate.
  assert.match(sw, /caches\.delete/);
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

test('vercel headers serve the worker uncached and the manifest with its MIME type', async () => {
  const vercel = JSON.parse(await read('vercel.json'));
  const flat = JSON.stringify(vercel);
  assert.match(flat, /application\/manifest\+json/);
  const swEntry = vercel.headers.find((entry) => entry.source === '/sw.js');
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

test('install capture starts before render and SW registers in production only', async () => {
  const main = await read('src/main.tsx');
  const captureAt = main.indexOf('initInstallCapture()');
  const renderAt = main.indexOf('createRoot(rootElement).render');
  assert.ok(captureAt > -1 && captureAt < renderAt, 'capture preloads beforeinstallprompt');
  assert.match(main, /registerServiceWorker\(\)/);
  assert.match(main, /<InstallApp \/>/, 'top bar exposes the install button');

  const pwa = await read('src/pwa.ts');
  // The native prompt is suppressed and only re-shown from a user gesture,
  // and a dismissal snoozes instead of re-nagging.
  assert.match(pwa, /addEventListener\('beforeinstallprompt'/);
  assert.match(pwa, /event\.preventDefault\(\)/);
  assert.match(pwa, /promptEvent\.prompt\(\)/);
  assert.match(pwa, /if \(!import\.meta\.env\.PROD\) return;/);

  const button = await read('src/components/InstallApp.tsx');
  assert.match(button, /promptInstall\(\)/, 'click drives the native prompt');
  assert.match(button, /Add to Home Screen/, 'iOS gets manual instructions');
});

test('pure detection helpers classify iOS and standalone correctly', async () => {
  const { detectIOS, detectStandalone, isSnoozed, INSTALL_SNOOZE_MS } = await import(
    '../src/pwa.ts'
  );
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const ipadOsDesktop =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
  const android =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
  assert.equal(detectIOS(iphone, 'iPhone', 5), true);
  assert.equal(detectIOS(ipadOsDesktop, 'MacIntel', 5), true, 'iPadOS desktop UA + touch');
  assert.equal(detectIOS(ipadOsDesktop, 'MacIntel', 0), false, 'real desktop Mac');
  assert.equal(detectIOS(android, 'Linux armv8l', 5), false);

  assert.equal(detectStandalone(true), true);
  assert.equal(detectStandalone(false, true), true, 'iOS navigator.standalone');
  assert.equal(detectStandalone(false, false), false);

  assert.equal(isSnoozed(1000, 1000 + INSTALL_SNOOZE_MS - 1), true);
  assert.equal(isSnoozed(1000, 1000 + INSTALL_SNOOZE_MS), false);
  assert.equal(isSnoozed(null, 1000), false);
});

test('built dist includes the service worker, offline page and manifest', async () => {
  // `npm test` runs the production build before these tests.
  const distSw = await read('dist/sw.js');
  assert.match(distSw, /paripatra-v5/);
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
