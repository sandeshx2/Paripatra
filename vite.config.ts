import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SITE_URL,
  buildApiCatalog,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeSiteUrl,
} from './scripts/generate-seo.mjs';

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
    transformIndexHtml(html) {
      return html.replaceAll('%SITE_URL%', siteUrl);
    },
    generateBundle() {
      for (const file of generatedFiles()) {
        this.emitFile({ type: 'asset', fileName: file.fileName, source: file.source });
      }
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
 * vercel.json so worker updates propagate immediately.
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
    generateBundle(_options, bundle) {
      const buildAssets = Object.values(bundle)
        // Skip whitespace-only chunks: Vite does not emit the empty facade
        // chunk of the script-less faq.html entry, so precaching it would
        // fetch a 404 asset URL on every install.
        .filter(
          (entry) =>
            entry.type === 'asset' || (entry.type === 'chunk' && entry.code.trim().length > 0),
        )
        .map((entry) => entry.fileName)
        .filter((fileName) => /^assets\/.*\.(?:js|css)$/.test(fileName))
        .sort()
        .map((fileName) => `/${fileName}`);
      const source = render(buildAssets);
      if (source === template) {
        throw new Error('pwaServiceWorker: BUILD_ASSETS token not found in sw.template.js');
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/**
 * Serves the static FAQ entry (faq.html) at the clean /faq route locally:
 * dev renders it through transformIndexHtml (so %SITE_URL% substitution
 * and HMR match production), preview serves the built dist/faq.html.
 * Production gets the same mapping from the vercel.json rewrite
 * (/faq -> /faq.html), so crawlers and visitors see one canonical URL.
 */
function faqCleanRoute(): Plugin {
  const isFaqRequest = (url: string | undefined) =>
    new URL(url || '/', 'http://localhost').pathname === '/faq';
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
        if (pathname === '/api/ipo') {
          try {
            const { fetchIpoFeed } = await import('./server/proxy.js');
            const query = request.url?.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
            const result = await fetchIpoFeed(query);
            response.statusCode = result.status;
            response.setHeader('Content-Type', result.contentType);
            response.setHeader('Cache-Control', 'public, max-age=300');
            response.end(result.body);
          } catch (error) {
            response.statusCode = 502;
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ error: 'Unable to reach the Sharesansar IPO/FPO feed.' }));
          }
          return;
        }
        if (pathname !== '/api/updates' && pathname !== '/api/loksewa') return next();
        try {
          const query = request.url?.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
          const { fetchOfficialFeed } = await import('./server/proxy.js');
          const result = await fetchOfficialFeed(pathname === '/api/loksewa' ? 'loksewa' : 'updates', query);
          response.statusCode = result.status;
          response.setHeader('Content-Type', result.contentType);
          response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
          response.end(result.body);
        } catch (error) {
          console.error('Unable to fetch official updates:', error);
          response.statusCode = 502;
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ error: 'Unable to reach the Government of Nepal updates feed.' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), seoDiscoveryFiles(), pwaServiceWorker(), faqCleanRoute(), governmentUpdatesProxy()],
  server: { proxy: { '/api/price-watcher': 'http://127.0.0.1:4179' } },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        feedFrame: fileURLToPath(new URL('./feed-frame.html', import.meta.url)),
        faq: fileURLToPath(new URL('./faq.html', import.meta.url)),
      },
    },
  },
});
