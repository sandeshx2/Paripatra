# Reports and statistics

Run `npm run reports:collect` with Node 26 from the repository root. The collector updates only `data/reports/*.json`. The directory stores links to the publisher and its PDFs or data resources. It does not mirror documents or extract numbers.

The workflow is scheduled daily at 05:00 Nepal time (23:15 UTC the previous day) on main. It needs permission to push snapshots to main and dispatch CI. Cloudflare Workers watches the repository for changes. No changes means no commit. If a publisher fails, the previous records remain available and the job reports a failure after publishing successful updates.

## Sources

The [initial coverage list](report-coverage.md) records the publishers, counts and known gaps. The directory is a partial index of public archives. Each JSON file in [reports](reports/) belongs to one publisher. A listed file is a link discovered on an official page. The collector does not verify every download. A publication date can be years after the period covered, particularly for digitized historical reports.

- [Office of the Auditor General](https://www.oag.gov.np/reports/Performance-Audit-Report) supplies performance, annual, provincial and local audits and summaries. Missing dates remain blank. Local audit titles include the fiscal year when available.
- [Nepal Rastra Bank](https://www.nrb.org.np/category/current-macroeconomic-situation/?department=red) supplies macroeconomic reports across all listed fiscal years, balance sheets, research, supervision reports, banking statistics, indicators and other publications. The fiscal month sequence starts in Shrawan. The database and summary data pages link to sector pages, spreadsheets and XML.
- The [category registry](../scripts/report-categories.json) lists government archives including planning, finance, statistics, customs, health, education, infrastructure and environment. The collector follows pagination until the end or a repeated page, checks category cards and tables, and looks for additional publication categories in site navigation.

Some government pages return HTTP 403, disappear or list no documents. When three consecutive detail requests are denied, the collector skips further detail requests for that publisher during the run. Errors appear in the workflow log. Previously indexed publications remain available. Historical gaps can also occur where a publisher uses an unsupported layout or file host.

Use `npm run reports:collect -- --refresh` to revisit known detail pages for corrected links. Publication dates use the publisher's posting date, converted from BS to AD locally when needed. The reporting period may be different.

The ministry omits an intermediate certificate. The collector uses [DigiCert's GeoTrust TLS RSA CA G1](https://cacerts.digicert.com/GeoTrustTLSRSACAG1.crt) in PEM format via NODE_EXTRA_CA_CERTS. Review the chain if it changes or before November 2027.

The collector and PDF endpoint share the permitted file locations in `server/report-sources.ts`. To add a publisher, update both the source listing and the accepted document paths, include its snapshot in `api/pdf.ts`, and add a collection fixture and viewer test.

## Publish a verified statistic

Find the report ID in `data/reports/`. Add an entry to the JSON array in `data/statistics/economy.json` or create another topic file under `data/statistics/`. Use the PDF viewer's one-based page number. Each entry references one report and page. Use separate entries when citations differ.

The following example contains fictional numbers and a placeholder ID. Replace them with verified values. Use either stats, charts or both.

```json
[
  {
    "reportId": "replace-with-report-id",
    "page": 14,
    "title": "Annual GDP growth",
    "period": "FY 2024/25",
    "updated": "2026-12-28",
    "stats": [{ "label": "Real GDP growth", "value": "4.2%" }],
    "charts": [{
      "type": "bar",
      "title": "Real GDP growth by fiscal year",
      "labels": ["2022/23", "2023/24", "2024/25"],
      "datasets": [{ "label": "Growth", "values": [2.5, 3.7, 4.2] }],
      "format": { "suffix": "%", "decimals": 1 },
      "span": 2
    }]
  }
]
```

Supply a label and a value slot for every period. Represent a missing observation with JSON `null` or a blank CSV cell such as `4.2,,5.6`. The gap stays in the second period. Use `0` only for a measured zero. Pie, doughnut, and polar area charts need one complete, nonnegative series to calculate shares.

Run `node --test tests/reports.test.mjs` to check references and `npm run build` to include the data. All Reports opens first. Published entries appear under Statistics. The visual options are defined in `src/charts.ts`.
