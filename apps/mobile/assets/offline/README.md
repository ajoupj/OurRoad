# Suwon and Jinju walking data

The graphs and search indexes use the November 21, 2026 OpenStreetMap snapshot. The Jinju graph covers 30 administrative districts and contains 130,515 nodes and 274,438 directed edges. Each graph preserves directed connectivity, segment length, and the original known or unknown state of each accessibility attribute. The snapshot date does not certify an individual segment or place entrance.

## Build

Run the following from the repository root. These examples use a `mobility-ai` directory beside the OurRoad checkout.

```powershell
python infra/scripts/data/build-offline-walking.py --snapshot ../mobility-ai/data/prepared/walking/suwon-citywide-20261121
```

The generator writes the binary graph, the place index, and `suwon-offline-manifest.json` with source attribution, snapshot metadata, and SHA-256 hashes. The place index retains OSM point coordinates or an original point on an OSM way. Entries are limited to the service boundary and approximately 50 metres from a walking segment. Optional `facilityType` entries use explicit OSM facility tags. Public toilets require an explicit public access tag. Generic OSM shelters are not labelled as designated cooling shelters.

Jinju uses the same Geofabrik South Korea extract clipped to the union of the `sgg=48170` boundaries. Use `--city jinju --snapshot <prepared Jinju snapshot> --boundary-source <Jinju boundary source receipt>`. The index includes active rail station points for search, including Jinju and Banseong stations. Walking to those points depends on the availability of a nearby path; the markers identify the stations.

Jinju's route structure overlay uses `osm_access_ways.csv` from the same prepared snapshot. It matches directed graph edges to exact OpenStreetMap way IDs and consecutive endpoints. Four mapped overpasses over roads are identified separately from other pedestrian bridges and underground walking segments. The overlay labels existing paths. Accessibility and routing continue to use the recorded attributes of each edge.

```powershell
python infra/scripts/data/build-offline-walking-structures.py --snapshot ../out/ourroad-jinju-walking/snapshot
```

`jinju-route-structures.json` contains sorted directed edge indices for each type and the SHA-256 of the matching graph. The generator verifies the graph and source file hashes before writing the overlay.

Use the mobility-ai walking Python environment to regenerate the optional burden scores for this exact graph.

```powershell
& ../mobility-ai/.venv-walking/Scripts/python.exe infra/scripts/data/build-offline-walking-burden.py --mobility-ai ../mobility-ai
```

The burden asset contains ordered scores from the fitted LightGBM model's `general` profile. Its model was trained on rule-generated targets with zero observed ratings. Offline searches apply these scores to the cost of eligible edges and cap the cost increase at 20%. Verification requirements and reported distances and times use the graph's existing data. Missing or incompatible score assets leave the graph usable with distance costs.

The optional route environment asset stores display estimates for individual walking edges. It is generated with the satellite shade worker using the mobility-ai MRT Python environment.

```powershell
& ../mobility-ai/.venv-mrt/Scripts/python.exe infra/scripts/data/build-offline-route-environment.py --canopy <CHMv2 GeoTIFF> --buildings <VWorld GeoJSON with height estimates> --height-profile <shade-height-scenarios.json> --landcover <landcover inference manifest.json>
```

Greenery samples the road and both sides 8 m away. ESA WorldCover maps tree cover, shrubland, grassland, herbaceous wetland, and mangroves. Where the supplied aerial inference covers the whole route, the app displays the model's street trees and forest instead and identifies the aerial source. The shade estimate uses the existing worker's projection for July 15, 2026 at 10:00, 12:00, 14:00, and 16:00 KST with building heights and CHMv2 canopy estimates. The app weights estimates by the length travelled on each edge. Missing edge coverage prevents a route-level estimate for that metric. The short unverified connectors to route endpoints are excluded. These estimates are reference information and do not affect routing, passability, or accessibility warnings.

Jinju uses ESA WorldCover tile `N33E126` for greenery. Generate its environment pack with `--greenery-only --worldcover <N33E126 GeoTIFF> --graph apps/mobile/assets/offline/jinju-citywide.walkpack --out apps/mobile/assets/offline/jinju-route-environment.walkpack`. The Jinju pack has no shade or aerial model measurements.

Jinju's terrain pack uses Copernicus GLO-30 tiles `N35E127` and `N35E128`. It samples terrain along each segment's direction over 90-metre distances and skips mapped structures such as bridges, tunnels, and stairs. The shared web and app planner uses the estimated grade to rank mobility, rest, and gentler routes. Recorded footway grades take precedence. The existing passability checks still use measured attributes. A road register width or tourism survey measurement needs a verified match to a specific walking segment before it can enter the graph's width or kerb-height fields.

Regenerate the terrain pack with the same OSM source used to build the graph and the local Copernicus tiles.

```powershell
$jinjuData = 'out/jinju-pedestrian-data'
& ../mobility-ai/.venv-mrt/Scripts/python.exe infra/scripts/data/build-offline-terrain.py `
  --graph apps/mobile/assets/offline/jinju-citywide.walkpack `
  --osm ../out/ourroad-jinju-walking/snapshot/osm_map_source/source-0001.json `
  --dem "$jinjuData/Copernicus_DSM_COG_10_N35_00_E127_00_DEM.tif" "$jinjuData/Copernicus_DSM_COG_10_N35_00_E128_00_DEM.tif" `
  --output apps/mobile/assets/offline/jinju-terrain.walkpack
```

## Binary format

All integers are little-endian. Coordinates have six decimal places before integer encoding.

| Section           | Layout                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header            | 8 ASCII bytes `ORWALK01`, `u32` node count, `u32` directed edge count, `u32` boundary JSON byte length                                                                                                                                  |
| Node              | `i32` longitude scaled by 1,000,000 and `i32` latitude scaled by 1,000,000                                                                                                                                                              |
| Directed edge     | `u32` start node index, `u32` end node index, `u16` length in decimetres, `i16` slope in hundredths of a percent, `u16` width in centimetres, `u16` kerb height in millimetres, `u16` flags, `u32` edge reference days since 1970-01-01 |
| Coverage boundary | UTF-8 GeoJSON Polygon or MultiPolygon geometry                                                                                                                                                                                          |

Slope `-32768`, width and kerb `65535`, and reference day `0` encode unknown values. Edge flags use two bits each for steps, wheelchair access, crossing, signal, and tactile paving, beginning at bits 0, 2, 4, 6, and 8 respectively. Flag values `0`, `1`, and `2` mean unknown, explicitly false, and explicitly true. The original edges are straight segments between their recorded nodes.

The burden asset starts with 8 ASCII bytes `ORWBUR01`, a `u32` directed edge count, and the 32-byte SHA-256 digest of the matching graph. Each edge has one `u16` score scaled by 1,000. The companion manifest records the model and source hashes.

The environment asset starts with 8 ASCII bytes `ORWENV01`, a `u32` directed edge count, and the 32-byte SHA-256 digest of the matching graph. Three `u8` columns per edge store ESA vegetation, summer shade, and local land-cover model vegetation percentages. Values from 0 through 100 are percentages. Value 255 means missing.

The terrain asset starts with 8 ASCII bytes `ORWTRN01`, a `u32` directed edge count, and the 32-byte SHA-256 digest of the matching graph. Each edge has one `u8` for estimated absolute grade as a whole percentage, with `255` for missing data.

## Data credits

The graph, place index, and route structure overlay are derived from © OpenStreetMap contributors, with a regional extract from Geofabrik, under the [Open Data Commons Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/1-0/). The Jinju City inventory confirms the name and location of Jeongchon Industrial Overpass (2). [OpenStreetMap data and attribution](https://www.openstreetmap.org/copyright) [National overpass inventory](https://www.data.go.kr/data/15025444/standard.do)

The service boundaries are derived from Statistics Korea SGIS administrative boundaries (KOGL Type 1) via `vuski/admdongkor` (CC BY 4.0). The prepared snapshots dissolve each city's administrative areas into its service coverage geometry. [Boundary source and data license](https://github.com/vuski/admdongkor/blob/078ef4ac13b8bfeb215d2eabace49f4fdea71d5e/LICENSE-DATA)

The greenery estimates modify and summarize © ESA WorldCover project 2021, containing modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium. Shade estimates use VWorld building data from the Ministry of Land, Infrastructure and Transport and above-ground canopy height estimates from Meta and World Resources Institute (CHMv2, CC BY 4.0). [WorldCover data access and license](https://esa-worldcover.org/en/data-access)

Jinju's terrain estimates were produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. [Copernicus DEM data access and license](https://doi.org/10.5270/ESA-c5d3d65)

The bus-stop index uses [Gyeonggi Bus Information System (GBIS)](https://gbis.go.kr/) stop, route, and stop-sequence files fetched on November 21, 2026. It keeps the stops in the prepared snapshot's Suwon-area bounding box and uses each GBIS stop ID to join the route numbers. It supports nearby stop lookup and lists recorded serving routes. Live arrivals and vehicle types come from the separate [GBIS arrival API](https://www.data.go.kr/data/15080346/openapi.do).

```powershell
node infra/scripts/data/build-offline-bus-stops.mjs ../mobility-ai/data/prepared/transit/suwon-gbis-20261121/network.json apps/mobile/assets/offline/suwon-gbis-bus-stops.json
```
