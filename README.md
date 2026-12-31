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

Open `/reports` to search historical PDFs, spreadsheets and economic data from government ministries, departments, Nepal Rastra Bank and the Auditor General. Type a department name or abbreviation in Publisher, or search for a category. Shared categories include reports from every matching publisher unless you select one. The [reports guide](data/README.md) covers scheduled collection and adding verified statistics with PDF citations. After an online visit, the directory is available offline. Opening a PDF requires a connection.

## Install as an app (PWA)

Paripatra is installable like a native app — no app store needed:

- **Desktop (Chrome/Edge):** click the install icon in the address bar.
- **Android (Chrome):** open the browser menu and choose **Install app**.
- **iPhone/iPad (Safari):** Share → **Add to Home Screen**.

The installed app opens full-screen (standalone), gets home-screen/dock shortcuts for Top, IPO, Loksewa and Tenders, and keeps working offline: the app shell and last-seen headlines are cached by the service worker (`sw.template.js`, emitted as `/sw.js` at build time), with `public/offline.html` as the fallback page. Live feeds are network-first, so news still refreshes every few minutes when online.

The Nepali calendar uses the bundled `nepali-calendar-api` package locally instead of calling an external API, so date conversion, month grids and holidays work instantaneously and offline once the app loads.

## National department news

The government feed combines the national portal with dated notices collected directly from national departments. The [source list](scripts/news-offices.json) was selected from [GovTech Nepal's directory](https://github.com/nirajbhusal/GovTech/tree/main/directory). District, municipal, provincial and overseas offices are excluded. Each notice links to its publisher. Run `npm run news:collect` with Node 26 to refresh the snapshot.

GitHub Actions checks the department sites every eight hours (00:17, 08:17 and 16:17 UTC) and publishes changed snapshots. The collector keeps up to 12 recent entries per department and retains prior entries on outages. Search includes titles and department names. The combined feed skips matching portal headlines on the same page. The original portal API remains available for filtered requests.

Subject feeds such as `/api/updates?topic=banking` combine the newest portal page with the matching headlines in `data/topic-news.json` and the department snapshot. The collector checks the full portal history on its first daily run and stops at the first overlapping page on later runs. Only approved public notices are indexed. Direct links such as `/news?topic=banking` start with up to ten matching notices in HTML. The live reader sorts and filters each subject before displaying groups of 12 matches.

Each build puts the ten newest saved portal and department notices in the HTML at `/news`. The Loksewa and tender pages use their own headlines from `data/feed-previews.json`. Their source links work without JavaScript and remain available while the live feed loads or if it fails. The interactive reader checks for updates every five minutes while visible.

## Deploy

Connect Cloudflare Workers Builds to GitHub with production branch `main`, project root at the repository root, deploy command `npx wrangler deploy`. Use Node 26. Wrangler runs `npm run build` automatically, so the dashboard build command can stay blank. The Worker name is `paripatra`. Set `VITE_SITE_URL` only if the canonical domain changes. GitHub Actions runs checks independently of the Cloudflare build.

Use `npx wrangler dev` for local verification and `npx wrangler deploy --dry-run` to check the bundle. The Worker serves the feed APIs, streamed PDFs and clean HTML routes. Static assets and report snapshots use the ASSETS binding. Public government, Loksewa and IPO feeds use a five-minute edge cache with background refresh in the last minute. Search and PDFs bypass shared caching.

## License

Licensed under the [Apache License 2.0](LICENSE).
