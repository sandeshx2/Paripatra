import { classifyNotice } from './server/news-topics';
import { minifiedHtml } from './server/minify-html';
import { renderMap } from './server/map-page';
import { workerAssets } from './server/worker-assets';
import { reportFilters } from './src/reports';
import { defineConfig, loadEnv } from 'vite';
import type { Connect, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SITE_URL,
  SEO_PAGES,
  type SeoPage,
  buildApiCatalog,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeSiteUrl,
} from './scripts/generate-seo.mjs';

// Keep mutable snapshots out of Rollup's import graph and the shell revision.
function publicationFiles(): Plugin {
  const files = ['reports', 'reports-index', 'statistics', 'department-news'];
  function loadRows(name: 'reports' | 'statistics') {
    const dir = new URL(`./data/${name}/`, import.meta.url);
    const rows = readdirSync(dir).filter(file => file.endsWith('.json')).sort()
      .flatMap(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
    const field = name === 'reports' ? 'date' : 'updated';
    return rows.sort((a, b) => b[field].localeCompare(a[field]));
  }
  function snapshot(name: string) {
    if (name === 'department-news') {
      const rows = JSON.parse(readFileSync(new URL('./data/department-news.json', import.meta.url), 'utf8'));
      return JSON.stringify(rows.map(classifyNotice));
    }
    if (name === 'reports-index') {
      const rows = loadRows('reports');
      return JSON.stringify({
        total: rows.length,
        ...reportFilters(rows),
        items: rows.slice(0, 12),
      });
    }
    return JSON.stringify(loadRows(name as 'reports' | 'statistics'));
  }

  return {
    name: 'publication-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0];
        const name = files.find(key => path === `/data/${key}.json`);
        if (!name) return next();
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-cache');
        response.end(snapshot(name));
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0];
        if (files.some(name => path === `/data/${name}.json`)) {
          response.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
        }
        next();
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: `data/${name}.json`, source: snapshot(name) });
      }
    },
  };
}

// Reuse Vite's final HTML so each feed loads the same hashed JS and CSS.
function feedHtml(html: string, page: SeoPage, siteUrl: string): string {
  const escape = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const title = escape(page.title);
  const description = escape(page.description);
  const canonical = escape(siteUrl + page.path);
  if (page.key === 'reports') {
    html = html.replace('</head>', '<link rel="preload" href="/data/reports-index.json" as="fetch" crossorigin />\n  </head>');
  }
  return html
    .replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (_, prefix) => `${prefix}${canonical}"`)
    .replace(/(<meta\s+(?:name|property)="((?:og:|twitter:)?(?:title|description)|og:url)"\s+content=")[^"]*"/g,
      (_, prefix, key) => {
        const value = key === 'og:url' ? canonical : key.endsWith('title') ? title : description;
        return `${prefix}${value}"`;
      })
    .replace(/<header>[\s\S]*?<\/header>/, () =>
      `<header><h1>${title}</h1><p>${description}</p></header>`);
}

/**
 * Emits the crawl/agent discovery files (robots.txt, sitemap.xml, llms.txt,
 * .well-known/api-catalog) into dist and serves them in dev. Absolute URLs
 * use VITE_SITE_URL (validated by normalizeSiteUrl, defaulting to
 * DEFAULT_SITE_URL) — the same variable src/seo.ts reads at runtime, so the
 * static head and the JS-applied canonical can never diverge.
 * Also substitutes the %SITE_URL% token in index.html head tags.
 */
function seoDiscoveryFiles(): Plugin {
  let siteUrl = '';
  const generatedFiles = () => [
    { fileName: 'robots.txt', contentType: 'text/plain; charset=utf-8', source: buildRobotsTxt(siteUrl) },
    { fileName: 'sitemap.xml', contentType: 'application/xml; charset=utf-8', source: buildSitemapXml(siteUrl) },
    { fileName: 'llms.txt', contentType: 'text/plain; charset=utf-8', source: buildLlmsTxt(siteUrl) },
    {
      fileName: '.well-known/api-catalog',
      contentType: 'application/linkset+json; charset=utf-8',
      source: buildApiCatalog(siteUrl),
    },
  ];
  return {
    name: 'seo-discovery-files',
    configResolved(config) {
      const env = loadEnv(config.mode, process.cwd(), 'VITE_');
      siteUrl =
        normalizeSiteUrl(process.env.VITE_SITE_URL || env.VITE_SITE_URL) || DEFAULT_SITE_URL;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        const file = generatedFiles().find((entry) => `/${entry.fileName}` === pathname);
        if (!file) return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', file.contentType);
        response.setHeader('Cache-Control', 'public, max-age=300');
        response.end(file.source);
      });
    },
    transformIndexHtml(html, context) {
      if (context.path === '/map.html') html = renderMap(html);
      return html.replaceAll('%SITE_URL%', siteUrl);
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const file of generatedFiles()) {
          this.emitFile({ type: 'asset', fileName: file.fileName, source: file.source });
        }
        const index = bundle['index.html'];
        if (index?.type !== 'asset' || typeof index.source !== 'string') {
          this.error('Missing built index.html for feed pages');
        }
        for (const page of SEO_PAGES) {
          if (page.key === 'home' || page.key === 'faq') continue;
          let html = feedHtml(index.source, page, siteUrl);
          if (page.key === 'calendar') {
            // The standalone page always needs all three modules. Start them
            // while the main script downloads, without preloading them on News.
            const modules = ['calendar-api', 'NepaliCalendarPanel', 'CalendarTools'];
            const links = Object.values(bundle)
              .filter(entry => entry.type === 'chunk' && modules.includes(entry.name))
              .map(entry => `<link rel="modulepreload" crossorigin href="/${entry.fileName}">`)
              .join('\n  ');
            html = html.replace('</head>', `${links}\n  </head>`);
          }
          this.emitFile({
            type: 'asset',
            fileName: `${page.key}.html`,
            source: html,
          });
        }
      },
    },
  };
}

/**
 * Emits the service worker at /sw.js from sw.template.js, replacing the
 * BUILD_ASSETS token with this build's hashed JS/CSS outputs so the
 * worker precaches the real app assets (a static public/sw.js cannot
 * know their content-hashed names, and runtime-only caching leaves a
 * first visit blank when offline). Dev serves the template unchanged
 * (registration is production-only in src/pwa.ts, but the endpoint
 * stays smoke-testable). dist/sw.js is served with max-age=0 via
 * server/routes.json so worker updates propagate immediately.
 */
const SW_ASSETS_TOKEN = '/*__PWA_BUILD_ASSETS__*/[]';

function pwaServiceWorker(): Plugin {
  let template = '';
  const render = (buildAssets: string[]) =>
    template.replace(SW_ASSETS_TOKEN, JSON.stringify(buildAssets));
  return {
    name: 'pwa-service-worker',
    configResolved() {
      template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        if (pathname !== '/sw.js') return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        response.setHeader('Cache-Control', 'no-cache');
        response.end(template);
      });
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const buildAssets = Object.values(bundle)
          // Skip whitespace-only chunks: Vite does not emit the empty facade
          // chunk of the script-less faq.html entry, so precaching it would
          // fetch a 404 asset URL on every install.
          .filter(
            (entry) =>
              entry.type === 'asset' || (entry.type === 'chunk' && entry.code.trim().length > 0),
          )
          .map((entry) => entry.fileName)
          .filter((fileName) => !fileName.startsWith('assets/feedFrame-'))
          .filter((fileName) => /^assets\/.*\.(?:js|css)$/.test(fileName))
          .sort()
          .map((fileName) => `/${fileName}`);
        const revision = createHash('sha256').update(template).update(JSON.stringify(buildAssets));
        for (const name of ['index.html', 'faq.html', 'tools.html', 'map.html']) {
          const page = bundle[name];
          if (page?.type === 'asset') revision.update(page.source);
        }
        // Public icons and the manifest have stable URLs even when their bytes change.
        const publicDir = new URL('./public/', import.meta.url);
        for (const name of readdirSync(publicDir).sort()) {
          if (!template.includes(`'/${name}'`)) continue;
          const asset = bundle[name];
          revision.update(asset?.type === 'asset' ? asset.source : readFileSync(new URL(name, publicDir)));
        }
        const source = render(buildAssets);
        if (source === template) {
          throw new Error('pwaServiceWorker: BUILD_ASSETS token not found in sw.template.js');
        }
        this.emitFile({
          type: 'asset', fileName: 'sw.js',
          source: source.replace('__PWA_SHELL_REVISION__', revision.digest('hex').slice(0, 16)),
        });
      },
    },
  };
}

/**
 * Serves the static FAQ entry (faq.html) at the clean /faq route locally:
 * dev renders it through transformIndexHtml (so %SITE_URL% substitution
 * and HMR match production), preview serves the built dist/faq.html.
 * Production gets the same mapping from the server/routes.json rewrite
 * (/faq -> /faq.html), so crawlers and visitors see one canonical URL.
 */
function faqCleanRoute(): Plugin {
  const isFaqRequest = (url: string | undefined) => {
    const pathname = new URL(url || '/', 'http://localhost').pathname;
    return pathname === '/faq' || pathname === '/faq/';
  };
  return {
    name: 'faq-clean-route',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (!isFaqRequest(request.url)) return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        // Read fresh per request so edits to faq.html show up without a
        // dev-server restart (a cached copy served the pre-edit page).
        const template = readFileSync(new URL('./faq.html', import.meta.url), 'utf8');
        response.end(await server.transformIndexHtml('/faq.html', template, request.originalUrl));
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!isFaqRequest(request.url)) return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(readFileSync(new URL('./dist/faq.html', import.meta.url), 'utf8'));
      });
    },
  };
}

function governmentUpdatesProxy(): Plugin {
  return {
    name: 'government-updates-proxy',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        if (pathname === '/api/pdf') {
          const { default: pdf } = await import('./api/pdf.js');
          return pdf(request, response);
        }
        if (!['/api/updates', '/api/loksewa', '/api/ipo', '/api/search'].includes(pathname)) return next();
        try {
          const { search } = new URL(request.url || '/', 'http://localhost');
          const { fetchOfficialFeed, fetchIpoFeed, setFeedCacheHeaders } = await import('./server/proxy.js');
          const { fetchUpdates, searchNews } = await import('./server/news.js');
          const result = pathname === '/api/ipo'
            ? await fetchIpoFeed(search)
            : pathname === '/api/search'
              ? await searchNews(search)
              : pathname === '/api/loksewa' ? await fetchOfficialFeed('loksewa', search) : await fetchUpdates(search);
          response.statusCode = result.status;
          response.setHeader('Content-Type', result.contentType);
          setFeedCacheHeaders(response, result);
          response.end(result.body);
        } catch (error) {
          console.error('Unable to fetch feed:', error);
          response.statusCode = 502;
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify({ error: 'Unable to reach the upstream feed.' }));
        }
      });
    },
  };
}

// Match Workers’ static 404 page before Vite falls back to the news shell.
function createMissingPage(pagePath: URL, cache: boolean): Connect.NextHandleFunction {
  let cachedPage: Buffer | undefined;
  return (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const url = new URL(request.url || '/', 'http://localhost');
    const path = url.pathname;
    if (/^\/(tools|map)\/?$/.test(path)) {
      url.pathname = path.replace(/\/$/, '') + '.html';
      request.url = url.pathname + url.search;
      return next();
    }
    if (!request.headers.accept?.includes('text/html') ||
        /^\/(?:news|calendar|calander|reports|faq)?\/?$/.test(path) ||
        /^\/(?:api|src|assets|@vite)\//.test(path) ||
        /^\/(?:index|faq|tools|map|calendar|reports|ipo|loksewa|tender|feed-frame|offline|404)\.html$/.test(path) ||
        /\.[a-z0-9]+$/i.test(path) && !path.endsWith('.html')) return next();
    const body = cache ? (cachedPage ??= readFileSync(pagePath)) : readFileSync(pagePath);
    response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(request.method === 'HEAD' ? undefined : body);
  };
}

function notFoundPage(): Plugin {
  return {
    name: 'not-found-page',
    configureServer(server) {
      server.middlewares.use(createMissingPage(new URL('./public/404.html', import.meta.url), false));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createMissingPage(new URL('./dist/404.html', import.meta.url), true));
    },
  };
}

// Share dropdown defaults across React and standalone pages without an extra request.
function sharedScrollbars(): Plugin {
  return {
    name: 'shared-scrollbars',
    transformIndexHtml(_html, context) {
      if (context.path === '/feed-frame.html') return;
      const css = readFileSync(new URL('./src/scrollbars.css', import.meta.url), 'utf8');
      return [{ tag: 'style', children: css, injectTo: 'head-prepend' }];
    },
  };
}

export default defineConfig({
  plugins: [react(), sharedScrollbars(), workerAssets(), publicationFiles(), seoDiscoveryFiles(), minifiedHtml(), pwaServiceWorker(), faqCleanRoute(), notFoundPage(), governmentUpdatesProxy()],
  server: { proxy: { '/api/price-watcher': 'http://127.0.0.1:4179' } },
  build: {
    target: 'es2020',
    modulePreload: { polyfill: false },
    minify: 'terser',
    terserOptions: { ecma: 2020, compress: { passes: 3, reduce_funcs: false } },
    rollupOptions: {
      output: {
        // Both the grid and the converter use the date helpers. Keep them
        // with the grid, without pulling shared React code into that chunk.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.endsWith('/src/components/NepaliCalendarPanel.tsx') || id.endsWith('/src/nepali-calendar.ts')) {
            return 'NepaliCalendarPanel';
          }
        },
      },
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        feedFrame: fileURLToPath(new URL('./feed-frame.html', import.meta.url)),
        map: fileURLToPath(new URL('./map.html', import.meta.url)),
        tools: fileURLToPath(new URL('./tools.html', import.meta.url)),
        faq: fileURLToPath(new URL('./faq.html', import.meta.url)),
      },
    },
  },
});
