# <img src="public/favicon.svg" width="40" height="40" align="center" alt=""> Paripatra

A news reader for Nepal government notices, Loksewa vacancies, tenders, IPO/FPO news, and official reports (React + TypeScript + Vite).

Live: https://paripatra.sandeshx2.com

## Quick start

```bash
npm install
npm run dev
```

## Commands

- `npm run dev` — start the dev server
- `npm run build` — production build
- `npm run typecheck` — type-check
- `npm test` — build and run all tests
- `npm run test:unit` — run unit tests without building
- `npm run test:build` — build and run `dist/` contract tests
- `npm run test:perf` — run performance baseline tests (requires a build)

## Reports

Open `/reports` to search historical PDFs, spreadsheets and economic data from government ministries, departments, Nepal Rastra Bank and the Auditor General. Filter by publisher or category. The [reports guide](data/README.md) covers scheduled collection and adding verified statistics with PDF citations. After an online visit, the directory is available offline. Opening a PDF requires a connection.

## Install as an app (PWA)

Paripatra is installable like a native app — no app store needed:

- **Desktop (Chrome/Edge):** click the install icon in the address bar, or the **Install app** button in the top bar.
- **Android (Chrome):** use **Install app** in the top bar or the browser's install prompt.
- **iPhone/iPad (Safari):** tap **Install app** for instructions — Share → **Add to Home Screen**.

The installed app opens full-screen (standalone), gets home-screen/dock shortcuts for Top, IPO, Loksewa and Tenders, and keeps working offline: the app shell and last-seen headlines are cached by the service worker (`sw.template.js`, emitted as `/sw.js` at build time), with `public/offline.html` as the fallback page. Live feeds are network-first, so news still refreshes every few minutes when online.

The Nepali calendar uses the bundled `nepali-calendar-api` package locally instead of calling an external API, so date conversion, month grids and holidays work instantaneously and offline once the app loads.

## Deploy

Connect the repository to Cloudflare Pages through GitHub. Select `main` as the production branch, the repository root as the build directory, `npm run build` as the build command and `dist` as the output directory. Use Node 26. Match the Pages project name to `name` in [wrangler.jsonc](wrangler.jsonc), currently `paripatra`. Set `VITE_SITE_URL` in Pages only if the canonical domain changes.

Pages builds production and branch previews directly from GitHub. GitHub Actions runs checks independently, without Cloudflare credentials. Require the CI check before merging to main if you want it to gate publication. Verify the Pages URL and a PDF before switching the custom domain and disabling the old deployment integration.

Run `npm run build && npx wrangler pages dev dist` to test locally. The build generates `_headers` and `_routes.json`. Static assets and report snapshots use Pages' CDN directly. Public updates, Loksewa and IPO feeds use the edge Cache API for up to five minutes, with background refresh during the last minute. Search queries and PDF streams bypass that shared cache.

## License

Licensed under the [Apache License 2.0](LICENSE).
