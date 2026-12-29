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

Open `/reports` to search publications from Nepal Rastra Bank, the Ministry of Finance, and the National Statistics Office. The [reports guide](data/README.md) covers scheduled collection and adding verified statistics with PDF citations. After an online visit, the directory is available offline. Opening a PDF requires a connection.

## Install as an app (PWA)

Paripatra is installable like a native app — no app store needed:

- **Desktop (Chrome/Edge):** click the install icon in the address bar, or the **Install app** button in the top bar.
- **Android (Chrome):** use **Install app** in the top bar or the browser's install prompt.
- **iPhone/iPad (Safari):** tap **Install app** for instructions — Share → **Add to Home Screen**.

The installed app opens full-screen (standalone), gets home-screen/dock shortcuts for Top, IPO, Loksewa and Tenders, and keeps working offline: the app shell and last-seen headlines are cached by the service worker (`sw.template.js`, emitted as `/sw.js` at build time), with `public/offline.html` as the fallback page. Live feeds are network-first, so news still refreshes every few minutes when online.

The Nepali calendar uses the bundled `nepali-calendar-api` package locally instead of calling an external API, so date conversion, month grids and holidays work instantaneously and offline once the app loads.

## Deploy

Deploys to Vercel via GitHub Actions on push to `main`; set `VITE_SITE_URL` only for a custom domain (see `.env.example`).

## License

Licensed under the [Apache License 2.0](LICENSE).
