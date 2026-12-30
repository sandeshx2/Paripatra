# District map boundaries

`src/district-paths.json` contains simplified SVG boundary paths for Nepal's 77 districts in a `0 0 1000 550` `viewBox`, stored as an array of `{ "name": string, "path": string }` entries sorted alphabetically by `name`.

## Source and license

- **Dataset:** [Nepal – Subnational Administrative Boundaries (`cod-ab-npl`)](https://data.humdata.org/dataset/cod-ab-npl), Admin Level 2 (`npl_admin2.geojson` inside `npl_admin_boundaries.geojson.zip`, 13,041,717 bytes, SHA-256 `0b928ff7f36ef742ffb4fea5ad6c2d982b9a3d3ac7bafa5fbce4d7819722f4c7`)
- **Publisher / source:** Survey Department of Nepal and UN Resident Coordinator's Office in Nepal, distributed by OCHA Field Information Services Section (FISS) via the Humanitarian Data Exchange (HDX)
- **Version dates:** boundaries valid from `2024-03-14`, reviewed `2026-09-30`, updated `2026-12-18` (dataset version 1)
- **License:** [Creative Commons Attribution for Intergovernmental Organisations (CC BY-IGO 3.0)](http://creativecommons.org/licenses/by/3.0/igo/legalcode)
- **Attribution:** Survey Department of Nepal / UN Resident Coordinator's Office in Nepal / OCHA (HDX COD-AB `cod-ab-npl`), CC BY-IGO 3.0.

## Boundary scope

The HDX COD-AB dataset reflects the UN/international boundary representation. Darchula spans `80.3658°E–81.1086°E, 29.6052°N–30.2175°N` and does not include the Kalapani–Lipulekh–Limpiyadhura territory depicted in Nepal's May 2020 official map update. All 77 features are single valid polygons with no holes (365,412 source vertices, total reported area 147,469.57 km²).

## Projection and simplification

1. **Projection:** WGS84 ellipsoidal Albers Equal-Area Conic (`φ1 = 27.0°N`, `φ2 = 29.75°N`, `φ0 = 28.4°N`, `λ0 = 84.13°E`), Y-flipped for SVG screen coordinates (`+y` downward).
2. **Fitting:** Uniformly scaled with an `18 px` minimum margin and centered within `viewBox="0 0 1000 550"`. The resulting map bounds are `[45, 18, 955, 532]` (45 px horizontal margins, 18 px vertical margins).
3. **Topology-preserving simplification:** Shared borders were extracted into 228 undirected arcs across 152 junction nodes (snapped at `1e-7°` to pair shared vertices). Each arc was simplified once using Ramer–Douglas–Peucker with `ε = 1.0 px` in SVG viewBox space, rounded to integer pixels, and reassembled into closed district rings.
4. **Encoding:** Compact relative SVG path syntax (`M`, `l`, `h`, `v`, `z`) with redundant separators and repeated command letters omitted.

## Output summary and verification

- **File:** `src/district-paths.json`
- **Entries:** 77 districts, unique `name` values
- **Size:** approximately 18 KB raw (7 KB gzip)
- **Vertices:** 3,864 total (down from 365,412)
- **Topology check:** 0 invalid polygons, 0 interior holes, sum of polygon areas = 190,768.0 px², union area = 190,768.0 px² (`0.0%` gap/overlap)
- **Area error vs. unsimplified projected polygons:** 0.46% median, 2.30% max (Bhaktapur)

## Naming notes

Four HDX spellings were aligned with the census data. Chitawan, Dhanusa, Kapilbastu and Tanahu appear as Chitwan, Dhanusha, Kapilvastu and Tanahun respectively.
