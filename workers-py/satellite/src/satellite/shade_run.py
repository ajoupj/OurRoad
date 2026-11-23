
from __future__ import annotations

import gzip
import json
import math
from datetime import date
from typing import Any

import numpy as np

from . import db_write, shade
from .zonal import percentiles

METHOD_VERSION = "shade-0.1.0"
SOURCES = {
    "CANOPY_PCT": ("chmv2_canopy", "CHMv2 수관 높이(위성 영상 AI 추정, Meta·WRI)", "Meta / World Resources Institute", "CC BY 4.0"),
    "SHADE_PCT": ("vworld_buildings", "수원 건물 윤곽·높이(VWorld 건물통합정보)", "국토교통부 VWorld", "공공누리(출처 표기)"),
    "WC_TREE_PCT": ("esa_worldcover", "ESA WorldCover 2021 v200(10m 토지피복)", "ESA", "CC BY 4.0"),
}
WORLDCOVER_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N36E126_Map.tif"
)
WC_TREE = 10
GRID_M = 2.0
MIN_KNOWN = 0.5


def _source_id(conn: Any, metric: str) -> int:
    key, name, provider, license_ = SOURCES[metric]
    row = conn.execute(
        """insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
           values (%s, %s, %s, %s, 'MANUAL', false)
           on conflict (key) do update set name = excluded.name
           returning id""",
        (key, name, provider, license_),
    ).fetchone()
    return int(row[0])


def _read_canopy(path: str) -> tuple[shade.Raster, str]:
    import rasterio

    with rasterio.open(path) as r:
        if str(r.crs) != "EPSG:3857":
            raise ValueError(f"수관 격자 좌표계가 EPSG:3857이 아님: {r.crs}")
        values = r.read(1)
        b = r.bounds
        src = str(r.tags().get("SOURCE_COG", ""))
        return shade.Raster(values=values, x0=b.left, y0=b.top, res_x=r.res[0], res_y=r.res[1]), src


def _read_worldcover(url: str, bbox: tuple[float, float, float, float]) -> shade.Raster:
    import rasterio
    from rasterio.windows import from_bounds

    with rasterio.open(url) as r:
        w = from_bounds(*bbox, transform=r.transform).round_offsets().round_lengths()
        values = r.read(1, window=w)
        t = r.window_transform(w)
        return shade.Raster(values=values, x0=t.c, y0=t.f, res_x=t.a, res_y=-t.e)


def _building_rings(path: str, to_m: Any) -> tuple[list[np.ndarray], list[float], dict[str, Any]]:
    doc = json.load(gzip.open(path, "rt", encoding="utf-8"))
    low = next(s for s in doc["profile"]["scenarios"] if s["name"] == "low")
    fallback = float(low["building_height_m"])
    rings: list[np.ndarray] = []
    heights: list[float] = []
    src = {"published": 0, "estimated": 0, "fallback_low": 0}
    ref_dates: list[str] = []
    for f in doc["buildings"]["features"]:
        g, p = f.get("geometry") or {}, f.get("properties") or {}
        polys = [g["coordinates"]] if g.get("type") == "Polygon" else g.get("coordinates", []) if g.get("type") == "MultiPolygon" else []
        h = shade.building_height(p, fallback)
        kind = "published" if (p.get("height_m") or 0) > 0 else "estimated" if (p.get("estimated_height_m") or 0) > 0 else "fallback_low"
        for poly in polys:
            if not poly or len(poly[0]) < 3:
                continue
            ll = np.asarray(poly[0], dtype=np.float64)
            x, y = to_m(ll[:, 0], ll[:, 1])
            rings.append(np.column_stack([x, y]))
            heights.append(h)
        src[kind] += 1
        if p.get("reference_date_raw"):
            ref_dates.append(str(p["reference_date_raw"]))
    meta = {"buildings": sum(src.values()), "height_source": src, "fallback_low_m": fallback, "reference_date": max(ref_dates) if ref_dates else None}
    return rings, heights, meta


def _shadow_grid(
    rings: list[np.ndarray], heights: list[float], elev: float, az: float, bounds: tuple[float, float, float, float]
) -> shade.Raster:
    from rasterio import features
    from rasterio.transform import from_origin

    xmin, ymin, xmax, ymax = bounds
    w = int(math.ceil((xmax - xmin) / GRID_M))
    h = int(math.ceil((ymax - ymin) / GRID_M))
    shapes = (
        ({"type": "Polygon", "coordinates": [np.vstack([hull, hull[:1]]).tolist()]}, 1)
        for hull in (shade.building_shadow(r, hh, elev, az) for r, hh in zip(rings, heights, strict=True))
        if len(hull) >= 3
    )
    grid = features.rasterize(shapes, out_shape=(h, w), transform=from_origin(xmin, ymax, GRID_M, GRID_M), fill=0, dtype="uint8")
    return shade.Raster(values=grid, x0=xmin, y0=ymax, res_x=GRID_M, res_y=GRID_M)


def compute(
    edges: list[tuple[int, list[list[float]]]],
    canopy: shade.Raster,
    rings: list[np.ndarray],
    heights: list[float],
    worldcover: shade.Raster | None,
    center_lat: float,
    center_lon: float,
) -> tuple[dict[str, dict[int, float | None]], dict[str, Any]]:
    from pyproj import Transformer

    to_3857 = Transformer.from_crs(5179, 3857, always_xy=True)
    to_4326 = Transformer.from_crs(5179, 4326, always_xy=True)
    pts, owner = [], []
    for i, (_, coords) in enumerate(edges):
        p = shade.sample_points(coords)
        pts.append(p)
        owner.append(np.full(len(p), i, dtype=np.int64))
    xy = np.vstack(pts)
    idx = np.concatenate(owner)
    n_edges = len(edges)
    count = np.bincount(idx, minlength=n_edges).astype(np.float64)
    px, py = xy[:, 0], xy[:, 1]
    cx, cy = to_3857.transform(px, py)
    cx, cy = np.asarray(cx), np.asarray(cy)
    units = 1.0 / math.cos(math.radians(center_lat))
    chm_here = canopy.at(cx, cy)
    known = np.isfinite(chm_here)
    overhead = known & (np.nan_to_num(chm_here) >= shade.CANOPY_MIN_M)
    known_n = np.bincount(idx, weights=known.astype(np.float64), minlength=n_edges)

    xmin, ymin = xy.min(axis=0) - 300.0
    xmax, ymax = xy.max(axis=0) + 300.0
    shaded_sum = np.zeros(n_edges)
    sun = []
    for when in shade.shade_times():
        elev, az = shade.sun_position(when, center_lat, center_lon)
        sun.append({"kst": when.strftime("%m-%d %H:%M"), "elev": round(elev, 1), "az": round(az, 1)})
        if elev < shade.MIN_SUN_ELEV_DEG:
            raise ValueError(f"태양 고도가 너무 낮음: {elev:.1f}")
        grid = _shadow_grid(rings, heights, elev, az, (xmin, ymin, xmax, ymax))
        bshade = grid.at(px, py, outside=0.0) > 0
        cast = shade.canopy_cast(canopy, cx, cy, elev, az, units_per_m=units)
        shaded = bshade | overhead | cast
        shaded_sum += np.bincount(idx, weights=shaded.astype(np.float64), minlength=n_edges)
    times = len(shade.SHADE_HOURS)
    can_sum = np.bincount(idx, weights=overhead.astype(np.float64), minlength=n_edges)

    wc_vals: dict[int, float | None] = {}
    if worldcover is not None:
        lon, lat = to_4326.transform(px, py)
        cls = worldcover.at(np.asarray(lon), np.asarray(lat), outside=0.0)
        tree = cls == WC_TREE
        wc_known = np.bincount(idx, weights=(cls > 0).astype(np.float64), minlength=n_edges)
        wc_tree = np.bincount(idx, weights=tree.astype(np.float64), minlength=n_edges)
        for i, (eid, _) in enumerate(edges):
            wc_vals[eid] = round(100.0 * wc_tree[i] / count[i], 1) if wc_known[i] / count[i] >= MIN_KNOWN else None

    canopy_vals: dict[int, float | None] = {}
    shade_vals: dict[int, float | None] = {}
    for i, (eid, _) in enumerate(edges):
        ok = known_n[i] / count[i] >= MIN_KNOWN
        canopy_vals[eid] = round(100.0 * can_sum[i] / count[i], 1) if ok else None
        shade_vals[eid] = round(100.0 * shaded_sum[i] / (count[i] * times), 1) if ok else None

    def dist(v: dict[int, float | None]) -> list[float] | None:
        a = [x for x in v.values() if x is not None]
        return [round(float(np.percentile(a, q)), 1) for q in (10, 50, 90)] if a else None

    both = [(canopy_vals[e], wc_vals.get(e)) for e, _ in edges if canopy_vals[e] is not None and wc_vals.get(e) is not None]
    stats = {
        "edges": n_edges,
        "sample_points": int(len(xy)),
        "sun": sun,
        "canopy_pct_p10_p50_p90": dist(canopy_vals),
        "shade_pct_p10_p50_p90": dist(shade_vals),
        "wc_tree_pct_p10_p50_p90": dist(wc_vals) if wc_vals else None,
        "valid_edges": sum(v is not None for v in shade_vals.values()),
        "canopy_vs_worldcover_r": shade.pearson([a for a, _ in both], [b for _, b in both]) if both else None,
    }
    return {"CANOPY_PCT": canopy_vals, "SHADE_PCT": shade_vals, "WC_TREE_PCT": wc_vals}, stats


OBSERVED = {
    "CANOPY_PCT": (date(2019, 2, 4), date(2019, 2, 24)),
    "WC_TREE_PCT": (date(2021, 1, 1), date(2021, 12, 31)),
}


def write(
    conn: Any,
    region: int,
    values: dict[str, dict[int, float | None]],
    stats: dict[str, Any],
    refs: dict[str, list[str]],
    building_ref: date | None,
    dry_run: bool,
) -> dict[str, int]:
    written: dict[str, int] = {}
    if dry_run:
        return {m: sum(v is not None for v in vals.values()) for m, vals in values.items()}
    for metric, vals in values.items():
        if not vals:
            continue
        pct = percentiles(vals)
        d_from, d_to = OBSERVED.get(metric, (date(2019, 2, 4), building_ref or date(2019, 2, 24)))
        rows = [(eid, metric, v, pct.get(eid), refs.get(metric, []), d_from, d_to, METHOD_VERSION) for eid, v in vals.items() if v is not None]
        with conn.transaction():
            src = _source_id(conn, metric)
            run = conn.execute(
                "insert into ops.ingest_run (data_source_id, job_name, stats) values (%s, 'satellite_shade', %s) returning id",
                (src, json.dumps({"metric": metric}, ensure_ascii=False)),
            ).fetchone()[0]
            conn.execute(
                "delete from core.edge_env_metric where metric = %s and edge_id in (select id from core.ped_edge where region_id = %s)",
                (metric, region),
            )
            with conn.cursor() as cur:
                cur.executemany(
                    """insert into core.edge_env_metric
                         (edge_id, metric, value, percentile, scene_ids, observed_date_from, observed_date_to, method_version)
                       values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    rows,
                )
            conn.execute(
                """update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = %s,
                          stats = stats || %s::jsonb where id = %s""",
                (len(rows), json.dumps({**stats, "method_version": METHOD_VERSION}, ensure_ascii=False, default=str), run),
            )
        written[metric] = len(rows)
    return written


def run_shade(
    conn: Any,
    *,
    region_code: str,
    canopy_path: str,
    buildings_path: str,
    worldcover_url: str | None = WORLDCOVER_URL,
    dry_run: bool = False,
) -> dict[str, Any]:
    from pyproj import Transformer

    region = db_write.region_id(conn, region_code)
    bbox = db_write.region_bbox_wgs84(conn, region)
    lat = (bbox[1] + bbox[3]) / 2
    lon = (bbox[0] + bbox[2]) / 2
    edges = db_write.region_edges_5179(conn, region)
    to_m = Transformer.from_crs(4326, 5179, always_xy=True).transform
    canopy, canopy_src = _read_canopy(canopy_path)
    rings, heights, bmeta = _building_rings(buildings_path, to_m)
    wc = _read_worldcover(worldcover_url, (bbox[0] - 0.01, bbox[1] - 0.01, bbox[2] + 0.01, bbox[3] + 0.01)) if worldcover_url else None
    values, stats = compute(edges, canopy, rings, heights, wc, lat, lon)
    stats["buildings"] = bmeta
    ref = bmeta.get("reference_date")
    building_ref = date(int(ref[:4]), int(ref[4:6]), int(ref[6:8])) if ref and len(ref) == 8 else None
    refs = {
        "CANOPY_PCT": [f"chmv2:{canopy_src.rsplit('/', 1)[-1]}"] if canopy_src else ["chmv2"],
        "SHADE_PCT": ["vworld-buildings", f"chmv2:{canopy_src.rsplit('/', 1)[-1]}" if canopy_src else "chmv2"],
        "WC_TREE_PCT": ["esa-worldcover:2021-v200-N36E126"],
    }
    written = write(conn, region, values, stats, refs, building_ref, dry_run)
    return {"status": "SUCCEEDED", "dry_run": dry_run, "written": written, "method_version": METHOD_VERSION, **stats}
