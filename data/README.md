# Reports and statistics

Run `npm run reports:collect` with Node 26 from the repository root. The collector updates only `data/reports/*.json`. The directory stores links to the publisher and PDF. It does not mirror documents or extract numbers.

The scheduled workflow runs at 00:23 and 12:23 UTC on main. It needs permission to push snapshots to main and dispatch the existing Deploy workflow. No changes means no commit. If a publisher fails, the previous records remain available and the job reports a failure after publishing successful updates.

## Sources

- [Nepal Rastra Bank](https://www.nrb.org.np/category/current-macroeconomic-situation/?department=red) publishes monthly macroeconomic reports. The collector checks the two most recent fiscal years. The bank's PDF links redirect to the file.
- [Ministry of Finance](https://mof.gov.np/category/economic-survey/) publishes economic surveys.
- [National Statistics Office](https://nsonepal.gov.np/category/publication/) publishes statistical reports. The collector also looks for national accounts, annual reports and surveys on the homepage.

The last two sources start with the first three listing pages. Older snapshots accumulate on subsequent runs. Use `npm run reports:collect -- --refresh` to revisit known detail pages for corrected links. Publication dates use the publisher's posting date, converted from BS to AD locally when needed. The reporting period may be different.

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
