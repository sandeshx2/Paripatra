# Nepal District Populations (2021 Census)

[`src/district-populations.json`](../src/district-populations.json) stores the final population and current province for all 77 districts of Nepal from the **National Population and Housing Census 2021 (NPHC 2021)**, reference date 25 November 2021 (9 Mangsir 2078 BS).

Each entry has the schema `{ "name": string, "province": string, "region": "Himal" | "Pahad" | "Tarai", "population": number }`, ordered by federal province number (1–7) and alphabetically by English district name.

## Primary source

- **National Statistics Office (NSO), Government of Nepal** (formerly Central Bureau of Statistics)
  - Results portal: <https://censusresults.nsonepal.gov.np/>
  - Underlying API queried for all 77 districts, all 7 provinces, and the national total:
    - National total: `https://censusapi.cbs.gov.np/api/v1/population/highlight`
    - Province total: `https://censusapi.cbs.gov.np/api/v1/population/highlight?province={1..7}`
    - District total: `https://censusapi.cbs.gov.np/api/v1/population/highlight?province={STATE_CODE}&district={DISTRICT_CODE}`
  - District/province codes (`STATE_CODE`, `DISTRICT_CODE`) come from the `mapData.districtData` GeoJSON embedded in <https://censusresults.nsonepal.gov.np/>.
  - Official reports index: <https://nsonepal.gov.np/content/10391/10391-national-population-and-hous/>
  - Note: NSO's portal still labels `STATE_CODE=1` as `Province 1`. This dataset uses the current constitutional English name **`Koshi`** (adopted 1 March 2023).

## Cross-check sources

1. **City Population (Thomas Brinkhoff)** — <https://www.citypopulation.de/en/nepal/admin/> (republishing NSO NPHC 2021 final figures dated `2021-11-25`)
   - Result: **77 / 77 exact integer match** across every district, every province total, and the national total (`29,164,578`).
2. **English Wikipedia** — <https://en.wikipedia.org/wiki/List_of_districts_of_Nepal>
   - Result: **76 / 77 exact integer match**.
   - Known discrepancy found: Wikipedia's summary table lists **Rolpa** as `224,506` (its 2011 census figure, short by `10,287`), whereas the NSO API, City Population, and Wikipedia's own `Rolpa District` article all report the final 2021 population **`234,793`**.

## Verification totals

| Code | Province | Districts | Population (2021) | API match |
| ---: | --- | ---: | ---: | --- |
| 1 | Koshi | 14 | 4,961,412 | Exact |
| 2 | Madhesh | 8 | 6,114,600 | Exact |
| 3 | Bagmati | 13 | 6,116,866 | Exact |
| 4 | Gandaki | 11 | 2,466,427 | Exact |
| 5 | Lumbini | 12 | 5,122,078 | Exact |
| 6 | Karnali | 10 | 1,688,412 | Exact |
| 7 | Sudurpashchim | 9 | 2,694,783 | Exact |
| — | **Nepal Total** | **77** | **29,164,578** | **Exact** |

Sum of all 77 district records in `src/district-populations.json`: **`29,164,578`** (male: `14,253,551`; female: `14,911,027`).

- Most populous district: **Kathmandu** (`2,041,587`)
- Least populous district: **Manang** (`5,658`)

### Ecological belt (region) totals

Nepal’s 77 districts follow the official 2021 census ecological belt classification (**16** Mountain / Himal, **40** Hill / Pahad, **21** Terai / Tarai):

| Region | Districts | Population (2021) | Share |
| --- | ---: | ---: | ---: |
| Himal (Mountain) | 16 | 1,772,948 | 6.08% |
| Pahad (Hill) | 40 | 11,757,624 | 40.31% |
| Tarai (Terai) | 21 | 15,634,006 | 53.61% |
| **Total** | **77** | **29,164,578** | **100.00%** |

## District name normalization

District names are normalized from the uppercase `DISTRICT` keys in NSO's `mapData.districtData` GeoJSON to standard English spellings. Map consumers joining against alternate GeoJSON/TopoJSON datasets should watch for these aliases:

| Canonical name | NSO GeoJSON `DISTRICT` | Common alternate spellings / names |
| --- | --- | --- |
| Chitwan | `CHITAWAN` | Chitawan |
| Dang | `DANG DEUKHURI` | Dang Deukhuri |
| Dhanusha | `DHANUSA` | Dhanusa |
| Kapilvastu | `KAPILBASTU` | Kapilbastu |
| Nawalparasi East | `NAWALPARASI_EAST` | Nawalpur, Nawalparasi (Bardaghat Susta East) |
| Nawalparasi West | `NAWALPARASI_WEST` | Parasi, Nawalparasi (Bardaghat Susta West) |
| Okhaldhunga | `OKHALADHUNGA` | Okhaladhunga |
| Rukum East | `RUKUM EAST` | Eastern Rukum |
| Rukum West | `RUKUM_W` | Western Rukum |
| Sindhupalchok | `SINDHUPALCHOK` | Sindhupalchowk |
| Tanahun | `TANAHU` | Tanahu |
| Terhathum | `TERHATHUM` | Tehrathum |
