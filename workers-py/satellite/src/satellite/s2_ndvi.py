
from __future__ import annotations

from collections.abc import Callable
from datetime import date
from typing import Any

import numpy as np

from . import db_write, fetch, ndvi, pipeline, stac
from .grid import Grid
from .store import TileStore

EARTH_SEARCH = "https://earth-search.aws.element84.com/v1"
COLLECTION = "SENTINEL2_L2A"

Reader = Callable[[str, fetch.TargetGrid], np.ndarray]
Searcher = Callable[[str, dict[str, Any]], list[dict[str, Any]]]


def run_ndvi(
    conn: Any,
    store: TileStore,
    *,
    region_code: str,
    start: date,
    end: date,
    stac_url: str = EARTH_SEARCH,
    max_cloud: float = 50.0,
    min_clear: float = 0.5,
    processing_version: str | None = None,
    reader: Reader = fetch.read_to_grid,
    searcher: Searcher = fetch.search_items,
) -> dict[str, Any]:
    region = db_write.region_id(conn, region_code)
    bbox = db_write.region_bbox_wgs84(conn, region)
    tg = fetch.target_grid(bbox)
    body = stac.search_body(COLLECTION, bbox, start.isoformat(), end.isoformat(), max_cloud, limit=100)
    items = sorted(searcher(stac_url, body), key=lambda i: (str(i["properties"]["datetime"]), str(i["id"])))
    scenes: list[dict[str, Any]] = []
    stack: list[np.ndarray] = []
    used: list[db_write.Scene] = []
    for item in items:
        row: dict[str, Any] = {
            "scene_id": item["id"],
            "date": str(item["properties"]["datetime"])[:10],
            "cloud_cover": item["properties"].get("eo:cloud_cover"),
        }
        scenes.append(row)
        if fetch.s2_offset_mode(item) != "harmonized":
            row["skipped"] = "offset-needs-product-metadata"
            continue
        sc = stac.parse_item(COLLECTION, item)
        b04 = reader(sc.assets["red"], tg)
        b08 = reader(sc.assets["nir"], tg)
        scl = reader(sc.assets["scl"], tg)
        v = ndvi.ndvi(b04, b08, scl, sc.processing_baseline, harmonized=True)
        clear = float(np.isfinite(v).mean())
        row["aoi_clear_ratio"] = round(clear, 3)
        if clear < min_clear:
            row["skipped"] = "aoi-cloudy"
            continue
        stack.append(v)
        used.append(sc.scene)
    pv = processing_version or f"ndvi-s2-{start:%Y%m%d}-{end:%Y%m%d}-v1"
    info = {
        "grid": {"res_m": tg.res, "width": tg.width, "height": tg.height, "crs": tg.crs},
        "aoi_bbox_wgs84": bbox,
        "scenes_found": len(items),
        "scenes_used": [s.scene_id for s in used],
        "scenes": scenes,
        "processing_version": pv,
    }
    if not used:
        run_id = db_write.start_run(conn, COLLECTION, {"region": region_code, "processing_version": pv})
        db_write.fail_run(conn, run_id, "맑은 장면 없음", {"scenes_found": len(items)})
        return {"status": "FAILED", "run_id": run_id, "error": "맑은 장면 없음", **info}
    composite = ndvi.median_composite(stack)
    info["composite_valid_ratio"] = round(float(np.isfinite(composite).mean()), 3)
    grid = Grid(values=composite, x0=tg.x0, y0=tg.y0, res=tg.res, crs=tg.crs)
    result = pipeline.run_metric(
        conn,
        store,
        collection=COLLECTION,
        region_code=region_code,
        scenes=used,
        grid=grid,
        processing_version=pv,
    )
    return {**result, **info}
