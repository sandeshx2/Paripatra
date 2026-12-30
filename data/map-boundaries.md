# Nepal district boundaries

The 77 district polygons come from the National Statistics Office of Nepal’s
[2021 census results portal](https://censusresults.nsonepal.gov.np/), embedded
GeoJSON collection `mapData.districtData`. They reflect Nepal’s
[official map](https://dos.gov.np/nepal-map/), including the disputed
Kalapani, Lipulekh and Limpiyadhura area in Darchula. The northern limit of
the source Darchula polygon is 30.47311° N.

District names match the population records. The renderer uses WGS84 Albers
Equal Area (standard parallels 27° and 29.75° N, origin 28.4° N, 84.13° E).
The geometry was fitted to a 1000 × 550 canvas with 18 units of padding,
simplified as a shared coverage using Shapely at tolerance 1.7 and snapped
to a half-unit grid. The SVG stores doubled coordinates in a 2000 × 1100
viewBox. The simplified coverage has no overlaps or internal gaps and the
largest district area change is 1.33%. These outlines are for visualization.
