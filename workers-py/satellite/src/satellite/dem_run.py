
from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np

from . import db_write, dem, fetch
from .grid import Grid

EARTH_SEARCH = "https://earth-search.aws.element84.com/v1"
COLLECTION = "COP_DEM_GLO30"
STAC_COLLECTION = "cop-dem-glo-30"
RES_M = 30.0

Reader = Callable[[str, fetch.TargetGrid], np.ndarray]
Searcher = Callable[[str, dict[str, Any]], list[dict[str, Any]]]


def _read_dem(href: str, tg: fetch.TargetGrid) -> np.ndarray:
    return fetch.read_to_grid(href, tg, nodata=dem.DEM_NODATA, resampling="bilinear")


def run_dem(
    conn: Any,
    *,
    region_code: str,
    stac_url: str = EARTH_SEARCH,
    reader: Reader = _read_dem,
    searcher: Searcher = fetch.search_items,
) -> dict[str, Any]:
    region = db_write.region_id(conn, region_code)
    bbox = db_write.region_bbox_wgs84(conn, region)
    tg = fetch.target_grid(bbox, res=RES_M, pad_m=300.0)
    items = sorted(searcher(stac_url, {"collections": [STAC_COLLECTION], "bbox": list(bbox), "limit": 20}), key=lambda i: i["id"])
    tile_ids = [str(i["id"]) for i in items]
    run_id = db_write.start_run(conn, COLLECTION, {"region": region_code, "tiles": tile_ids}, job="satellite_dem")
    stats: dict[str, Any] = {"tiles": tile_ids, "grid": {"res_m": tg.res, "width": tg.width, "height": tg.height, "crs": tg.crs}}
    try:
        if not items:
            raise LookupError("DEM 타일 없음")
        z = np.full((tg.height, tg.width), dem.DEM_NODATA, dtype=np.float32)
        for item in items:
            arr = np.asarray(reader(fetch.public_https(item["assets"]["data"]["href"]), tg), dtype=np.float32)
            fill = (z == dem.DEM_NODATA) & (arr != dem.DEM_NODATA) & np.isfinite(arr)
            z[fill] = arr[fill]
        valid = z != dem.DEM_NODATA
        stats["dem_valid_ratio"] = round(float(valid.mean()), 3)
        if not valid.any():
            raise ValueError("DEM 유효 픽셀 0")
        stats["elevation_m"] = [round(float(z[valid].min()), 1), round(float(z[valid].max()), 1)]
        slope = dem.slope_percent(Grid(values=z, x0=tg.x0, y0=tg.y0, res=tg.res, crs=tg.crs))
        slopes = dem.edge_slopes(slope, db_write.region_edges_5179(conn, region))
        vals = [s.max_pct for s in slopes if s.max_pct is not None]
        stats.update(edges=len(slopes), valid_edges=len(vals))
        if vals:
            stats["edge_max_slope_pct"] = [round(min(vals), 1), round(float(np.median(vals)), 1), round(max(vals), 1)]
        written = dem.write_dem_metrics(conn, region, slopes, tile_ids, run_id)
    except Exception as err:
        db_write.fail_run(conn, run_id, f"{type(err).__name__}: {err}", {k: v for k, v in stats.items() if k != "grid"})
        return {"status": "FAILED", "run_id": run_id, "error": str(err), **stats}
    return {"status": "SUCCEEDED", "run_id": run_id, "written": written, "method_version": dem.METHOD_VERSION, **stats}
