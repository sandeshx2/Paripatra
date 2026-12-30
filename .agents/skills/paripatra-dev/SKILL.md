---
name: paripatra-dev
description: Use when developing or debugging Paripatra (nepal-gov-wrapper), especially clean routes, Worker and offline caches, collectors, UI or Node 26 test failures. Maps each change to the files and checks that must move together.
---

# Paripatra development

## Start in the actual checkout

Inspect the files present and the relevant package scripts. Run `bash scripts/preflight.sh` when available. It prints the runtime inside the wrapper. Prefix each command with `bash scripts/preflight.sh --` to use it. If absent, check `node -v`, `command -v npm` and installed versions under `~/.nvm/versions/node/v26.*/bin`. Use a verified Node 26 bin directory in the same shell as the command. A system Node 18 result says nothing about other installed versions.

Check `node_modules/.bin/tsc` and `node_modules/.bin/vite` before running project tests or builds. Use `npm ci --no-audit` with the matching lockfile in a fresh checkout. A standalone Node test with no external imports can run without an install. In a reduced fixture use the files and scripts actually supplied. Never invent a missing resolver, lockfile or workspace tool.

| Change | Verification from the root |
| --- | --- |
| Single test | `bash scripts/preflight.sh -- node --import ./tests/register-ts.mjs --test tests/utils.test.mjs` with the relevant test path |
| Server Worker, headers, proxy, PDF | `bash scripts/preflight.sh --check worker` |
| Clean routes or both Worker and offline behavior | `bash scripts/preflight.sh --check routes` and the Worker checks for API changes |
| HTML, SEO, service worker or asset budgets | `bash scripts/preflight.sh -- npm run test:build` |
| Cross-cutting or TypeScript changes | `bash scripts/preflight.sh --check fast` runs typecheck and the rebuilt suite without the timed benchmark |
| Worker packaging | `bash scripts/preflight.sh -- npx wrangler deploy --dry-run` only |

`scripts/test.mjs` places the server Worker in the **unit** suite. The build suite runs the browser service-worker tests against fresh `dist/`. Running either alone misses part of a change that touches both.

## Clean routes and discovery

1. Decide who produces the HTML. Standalone pages like `tools.html` need a Rollup input in `vite.config.ts`. Generated feed pages come from `feedHtml` and the index shell. For an indexable standalone page add metadata in `scripts/seo-pages.mjs`, extend `SeoPage.key` in `scripts/seo-pages.d.mts` and exclude its key from the feed generator and the feed-only SEO test loop alongside FAQ. Two emitters can overwrite one another even when the build exits successfully. Keep non-indexable pages out of the sitemap.
2. Wire both clean URL forms in `server/routes.json` rewrites and `wrangler.jsonc` assets.run_worker_first. In Vite check `createMissingPage` for clean rewrites and the HTML allowlist in both dev and preview. Follow `faqCleanRoute` for pages needing special transforms. For app routes check `src/routes.ts`, navigation and metadata. Preserve the existing calendar aliases.
3. Include a standalone offline page in the `pwaServiceWorker` revision calculation, `sw.template.js` PRECACHE_URLS and navigationResponse. Check the fallback body offline, since a 200 can be News. Bump CACHE_VERSION only for feed cache format or policy changes and update the version assertions.
4. Follow an existing entry for the %SITE_URL% canonical, exact shared font URL, display=swap, preconnects and pre-paint theme. Extend relevant assertions in `tests/worker.test.mjs`, `tests/routes.test.mjs`, `tests/seo-agents.test.mjs`, `tests/pwa.test.mjs`, `tests/worker-cache.test.mjs` and `tests/performance-practices.test.mjs`. Verify both slash forms and the actual page identity. Keep FAQ markup and JSON-LD aligned.

## API and cache changes

- Add feed handlers under `api/`, the feeds map in `server/worker.js` and the Vite governmentUpdatesProxy. For public discovery update `public/openapi.json`, `scripts/generate-seo.mjs` and exact endpoint lists in component and SEO tests. Only opt public shareable feeds into `server/edge-cache.js`.
- The Worker header matcher understands exact paths, `/(.*)` and `/api/(.*)`. Check the generated static headers separately. Keep API noindex, immutable hashed assets only, and public updates, loksewa and IPO cache hits.
- Search bypasses shared caches. Set both `Cloudflare-CDN-Cache-Control` and `CDN-Cache-Control` to `no-store` in the Worker. Preserve the handler's ordinary Cache-Control so the service worker can retain offline results. Test the HTTP headers, edge cache writes and offline lookup separately.
- Cancel discarded upstream bodies on errors, redirects, 304, oversize and invalid prefixes. A 304 Response takes a null body. For coalesced loads detach an aborted caller immediately, and abort upstream only after the last waiter leaves. Test one cancellation and all cancellations.
- Preserve both PDF interfaces, validate manual NRB redirects with isReportFile before fetching with redirect error, and check the %PDF- prefix. A hanging pipeline test needs a real Writable or equivalent finish/close events. Keep the assertions on bytes and content type and bound the test run.

## Collectors, UI and runtime traps

- The npm collector scripts supply `NODE_EXTRA_CA_CERTS=./scripts/geotrust-tls-rsa-g1.pem`. Supply it for direct government collection too. Keep TLS verification enabled. A report source needs registration in `server/report-sources.ts` plus a static JSON import and reportUrls entry in `api/pdf.ts`. Avoid live data writes when testing parsing.
- Node 26 handles erasable TypeScript with explicit extensions. The repo's `tests/register-ts.mjs` resolves extensionless and .js-to-.ts imports. For TSX use Vite ssrLoadModule as in `tests/components-and-contracts.test.mjs`. Installed TypeScript 7 lacks the old transpileModule and ModuleKind API. Use JSON import attributes `with { type: 'json' }`. Keep strict flags, remove unused React imports, narrow optional callbacks with typeof and initialize tasks before comparing. Never suppress type errors.
- For a flash on load, apply **both** a synchronous head script and inline critical CSS before external stylesheets. Accept only dark or light from storage, otherwise use the OS preference, including when storage throws. Set an explicit light and dark background on the root plus color-scheme, and inherit the background on body. Theme metadata alone leaves the initial canvas up to the browser. Check saved light on a dark OS and saved dark on a light OS.
- Match the keyboard behavior in `src/components/FeedSelect.tsx`, including arrows, selection, Escape, focus and listbox state. Use theme tokens and a visible focus ring. Isolate dynamic text adjacent to static text in spans for browser translators. Read current gzip, font and reports index budgets in the performance tests before adding dependencies.
- Prefer existing parsers for structured data. Check `command -v jq` or `python3` before writing a shell JSON parser. Keep verification scripts small and test the no-match and failure branches.
