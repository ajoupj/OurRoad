
from __future__ import annotations

import json
import urllib.request
from collections.abc import Callable
from datetime import date
from typing import Any

import numpy as np

from . import coefficients as C
from . import db_write, fetch, lst, pipeline, stac
from .grid import Grid
from .store import TileStore

PLANETARY_COMPUTER = "https://planetarycomputer.microsoft.com/api/stac/v1"
SAS_TOKEN_URL = "https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2"
COLLECTION = "LANDSAT_C2_L2_ST"
PLATFORMS = ("landsat-8", "landsat-9")
RES_M = 30.0

Reader = Callable[[str, fetch.TargetGrid], np.ndarray]
Searcher = Callable[[str, dict[str, Any]], list[dict[str, Any]]]
Signer = Callable[[str], str]


def sas_signer(token_url: str = SAS_TOKEN_URL) -> Signer:
    with urllib.request.urlopen(token_url, timeout=30) as res:  # noqa: S310 — 고정 공개 주소
        token = str(json.load(res)["token"])

    def sign(href: str) -> str:
        return f"{href}{'&' if '?' in href else '?'}{token}"

    return sign


def coefficients_match(item: dict[str, Any]) -> bool:
    bands = item.get("assets", {}).get("lwir11", {}).get("raster:bands") or []
    if not bands:
        return True
    b = bands[0]
    return (
        abs(float(b.get("scale", C.LANDSAT_ST_SCALE)) - C.LANDSAT_ST_SCALE) < 1e-9
        and abs(float(b.get("offset", C.LANDSAT_ST_OFFSET_K)) - C.LANDSAT_ST_OFFSET_K) < 1e-6
        and int(b.get("nodata", C.LANDSAT_ST_FILL)) == C.LANDSAT_ST_FILL
    )


def run_lst(
    conn: Any,
    store: TileStore,
    *,
    region_code: str,
    start: date,
    end: date,
    stac_url: str = PLANETARY_COMPUTER,
    max_cloud: float = 50.0,
    min_clear: float = 0.5,
    processing_version: str | None = None,
    reader: Reader | None = None,
    searcher: Searcher = fetch.search_items,
    signer: Signer | None = None,
) -> dict[str, Any]:
    region = db_write.region_id(conn, region_code)
    bbox = db_write.region_bbox_wgs84(conn, region)
    tg = fetch.target_grid(bbox, res=RES_M)
    body = stac.search_body(COLLECTION, bbox, start.isoformat(), end.isoformat(), max_cloud, limit=100)
    body["query"]["platform"] = {"in": list(PLATFORMS)}
    items = sorted(searcher(stac_url, body), key=lambda i: (str(i["properties"]["datetime"]), str(i["id"])))
    sign = signer if signer is not None else (sas_signer() if items else (lambda h: h))
    read = reader if reader is not None else (lambda href, g: fetch.read_to_grid(href, g, nodata=0))
    scenes: list[dict[str, Any]] = []
    stack: list[np.ndarray] = []
    used: list[db_write.Scene] = []
    for item in items:
        props = item["properties"]
        row: dict[str, Any] = {
            "scene_id": item["id"],
            "date": str(props["datetime"])[:10],
            "cloud_cover": props.get("eo:cloud_cover"),
            "platform": props.get("platform"),
        }
        scenes.append(row)
        if props.get("platform") not in PLATFORMS:
            row["skipped"] = "platform"
            continue
        if not coefficients_match(item):
            row["skipped"] = "coefficients-differ"
            continue
        sc = stac.parse_item(COLLECTION, item)
        st = read(sign(sc.assets["lwir11"]), tg)
        qa = read(sign(sc.assets["qa_pixel"]), tg)
        c = lst.dn_to_celsius(st, qa)
        clear = float(np.isfinite(c).mean())
        row["aoi_clear_ratio"] = round(clear, 3)
        if clear < min_clear:
            row["skipped"] = "aoi-cloudy"
            continue
        stack.append(c)
        used.append(sc.scene)
    pv = processing_version or f"lst-l89-{start:%Y%m%d}-{end:%Y%m%d}-v1"
    info: dict[str, Any] = {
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
    from .ndvi import median_composite

    composite = median_composite(stack)
    valid = composite[np.isfinite(composite)]
    info["composite_valid_ratio"] = round(float(np.isfinite(composite).mean()), 3)
    if valid.size:
        info["lst_c"] = [round(float(valid.min()), 1), round(float(np.median(valid)), 1), round(float(valid.max()), 1)]
    grid = Grid(values=composite, x0=tg.x0, y0=tg.y0, res=tg.res, crs=tg.crs)
    result = pipeline.run_metric(
        conn, store, collection=COLLECTION, region_code=region_code, scenes=used, grid=grid, processing_version=pv
    )
    return {**result, **info}
