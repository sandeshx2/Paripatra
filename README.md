# Paripatra

A TypeScript and React news reader for public updates from nepal.gov.np and IPO/FPO news from Sharesansar.

## Run locally

Run `npm install`, `npm run dev`, and open the local Vite URL. Run `npm run typecheck` to check the TypeScript sources and `npm run build` to create a production build.

The page is marked as Nepali so browsers can offer their own page translation. Use the browser's Translate command (for example, Chrome's address-bar or context-menu option) when it is available. The browser controls this feature; the app cannot detect or invoke its translation UI. No app translation API, key, or proxy is used. [Chrome page-translation instructions](https://support.google.com/chrome/answer/173424?hl=en).

## SEO & agent discovery

Paripatra is indexable by search engines and discoverable by AI agents without executing JavaScript:

- **Per-section landing pages**: `/` (Nepal government notices), `/?feed=ipo` (NEPSE IPO / SEBON / MeroShare news), `/?feed=loksewa` (Loksewa Aayog / PSC sarkari jagir vacancies) and `/?department=Tender` (e-GP / Bolpatra tenders). Title, description and canonical switch per view at runtime via `src/seo.ts` for JS-rendering clients; JS-less crawlers/agents see the home metadata plus the `<noscript>` section links below. The personal Saved view is `noindex`.
- **Head metadata + structured data** in `index.html`: Open Graph and Twitter cards, canonical, manifest, and a schema.org `@graph` (`Organization`, `WebSite`, `WebApplication`, section `ItemList`). A `<noscript>` summary with section/source links serves crawlers and agents that don't run JS.
- **Generated at build** by `scripts/generate-seo.mjs` (Vite plugin in `vite.config.ts`): `robots.txt` (search engines welcome; named AI crawlers — GPTBot, ClaudeBot, PerplexityBot, Google-Extended, etc. — get full access including the JSON APIs), `sitemap.xml`, `llms.txt`, and `/.well-known/api-catalog` (RFC 9727).
- **Agent interface**: `/llms.txt` guide, `/openapi.json` (OpenAPI 3.1 for `/api/updates`, `/api/loksewa`, `/api/ipo`), RFC 8288 `Link` headers on the home page (`vercel.json`), and `<link rel="alternate">` tags in the head. No API key; poll at most every 5 minutes.
- **Targeted keyword clusters** (used naturally in titles, copy and structured data, not stuffed): Nepal government notices / nepal.gov.np updates / Singha Durbar / NRB directives; Loksewa Aayog notices / PSC jobs / sarkari jagir; e-GP tenders / Bolpatra; NEPSE IPO news / MeroShare / SEBON approvals / Sharesansar IPO-FPO — plus Nepali equivalents (परिपत्र, लोक सेवा आयोग सूचना, सरकारी जागिर, आइपीओ समाचार). Ranking comes from titles, content, internal links and structured data (no `meta keywords` tag is emitted; major engines ignore it).

### Deploy URL setting

`VITE_SITE_URL` defaults to **`https://paripatra.sandeshx2.com`** (see `.env.example`). It is substituted into canonical/OG/JSON-LD URLs at build time and makes `sitemap.xml`, the robots.txt `Sitemap:` line and `llms.txt` links absolute. Override `VITE_SITE_URL` in the Vercel dashboard (no trailing slash) only if deploying to a different domain. After deploying, submit `https://paripatra.sandeshx2.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## Deploy

The app includes same-origin TypeScript feed proxies for Vercel (`api/`) for updates, Loksewa notices, and IPO/FPO news. Successful API responses use a five-minute cache policy (errors are not cached). Page translation is provided by the user's browser.

### CI/CD (GitHub Actions)

- **CI** (`.github/workflows/ci.yml`): runs `npm ci`, `npm run typecheck`, and `npm test` (which builds `dist/` and runs all unit, SEO, and performance tests) on Node 22 for pushes and pull requests to `main`.
- **CD** (`.github/workflows/deploy.yml`): runs verification on pushes to `main` (and `workflow_dispatch`), then deploys to **Vercel** when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` are set in repository secrets.


> Made using GPT-6-Luna
