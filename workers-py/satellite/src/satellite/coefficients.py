
from __future__ import annotations

LANDSAT_ST_SCALE = 0.00341802
LANDSAT_ST_OFFSET_K = 149.0
LANDSAT_ST_FILL = 0
KELVIN_TO_CELSIUS = 273.15

QA_FILL_BIT = 0
QA_DILATED_CLOUD_BIT = 1
QA_CIRRUS_BIT = 2
QA_CLOUD_BIT = 3
QA_CLOUD_SHADOW_BIT = 4
QA_SNOW_BIT = 5
QA_MASK_BITS = (
    QA_FILL_BIT,
    QA_DILATED_CLOUD_BIT,
    QA_CIRRUS_BIT,
    QA_CLOUD_BIT,
    QA_CLOUD_SHADOW_BIT,
    QA_SNOW_BIT,
)

S2_QUANTIFICATION = 10000.0
S2_OFFSET_FROM_BASELINE = 4.0
S2_NODATA = 0
S2_SCL_MASKED = frozenset({0, 1, 3, 8, 9, 10, 11})

VERIFIED = True
SOURCES: dict[str, str] = {
    "landsat_st": "https://www.usgs.gov/landsat-missions/landsat-collection-2-level-2-science-products"
    " (2026-11-17) — Collection 2 Surface Temperature: Fill Value 0, Scaling Factor 0.00341802 + 149.0,"
    " Unsigned 16-bit, Valid Range 1-65535, 단위 Kelvin",
    "landsat_qa": "https://www.usgs.gov/landsat-missions/landsat-collection-2-quality-assessment-bands"
    " (2026-11-17) — Landsat 8-9 QA_PIXEL: bit 0 Fill, 1 Dilated Cloud, 2 Cirrus, 3 Cloud, 4 Cloud Shadow, 5 Snow",
    "s2_offset": "https://sentiwiki.copernicus.eu/web/s2-processing (2026-11-17) — QUANTIFICATION_VALUE 10000 by default;"
    " PB 04.00(2022-01-25)부터 band-dependent radiometric offset(음수, 메타데이터에 값), DN = ρ·Q − OFFSET;"
    " https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html (2026-11-17) —"
    " 'L1C and L2A with radiometric offset (introduced in PB 04.00)'",
    "s2_scl": "https://sentiwiki.copernicus.eu/web/s2-processing (2026-11-17) — SCL 0 NO_DATA, 1 SATURATED_OR_DEFECTIVE,"
    " 2 CAST_SHADOWS, 3 CLOUD_SHADOWS, 4 VEGETATION, 5 NOT_VEGETATED, 6 WATER, 7 UNCLASSIFIED,"
    " 8 CLOUD_MEDIUM_PROBABILITY, 9 CLOUD_HIGH_PROBABILITY, 10 THIN_CIRRUS, 11 SNOW or ICE",
}

METHOD_BASE = "lst-ndvi-0.1.0"


def method_version() -> str:
    return METHOD_BASE if VERIFIED else f"{METHOD_BASE}-unverified"
