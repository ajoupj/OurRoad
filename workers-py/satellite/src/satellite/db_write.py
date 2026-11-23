
from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from . import coefficients as C

DATA_SOURCES = {
    "LANDSAT_C2_L2_ST": ("landsat_c2_l2", "Landsat 8·9 Collection 2 Level-2 지표면 온도", "USGS", "공개(USGS, 출처 표기)"),
    "SENTINEL2_L2A": ("sentinel2_l2a", "Sentinel-2 Level-2A 지표 반사도", "ESA Copernicus", "Copernicus 공개 이용 조건"),
    "COP_DEM_GLO30": ("cop_dem_glo30", "Copernicus DEM GLO-30(광역 지형 참고)", "ESA Copernicus", "Copernicus DEM 이용 조건"),
}
METRIC_OF = {"LANDSAT_C2_L2_ST": "LST_C", "SENTINEL2_L2A": "NDVI"}
TILE_METRIC_OF = {"LANDSAT_C2_L2_ST": "LST", "SENTINEL2_L2A": "NDVI"}


class UnverifiedMethod(RuntimeError):
    pass


@dataclass(frozen=True)
class Scene:
    collection: str
    scene_id: str
    acquired_at: datetime
    cloud_cover: float | None
    stac_href: str
    license: str


def region_id(conn: Any, code: str) -> int:
    row = conn.execute("select id from core.region where code = %s", (code,)).fetchone()
    if row is None:
        raise LookupError(f"없는 지역: {code}")
    return int(row[0])


def region_edges_5179(conn: Any, region: int) -> list[tuple[int, list[list[float]]]]:
    rows = conn.execute(
        "select id, ST_AsGeoJSON(ST_Transform(geom, 5179)) from core.ped_edge where region_id = %s order by id",
        (region,),
    ).fetchall()
    return [(int(r[0]), json.loads(r[1])["coordinates"]) for r in rows]


def region_bbox_wgs84(conn: Any, region: int) -> tuple[float, float, float, float]:
    row = conn.execute(
        """select ST_XMin(b), ST_YMin(b), ST_XMax(b), ST_YMax(b)
             from (select ST_Extent(geom)::geometry as b from core.ped_edge where region_id = %s) s""",
        (region,),
    ).fetchone()
    if row is None or row[0] is None:
        raise LookupError("지역에 간선이 없음")
    return float(row[0]), float(row[1]), float(row[2]), float(row[3])


def data_source_id(conn: Any, collection: str) -> int:
    key, name, provider, license_ = DATA_SOURCES[collection]
    row = conn.execute(
        """insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
           values (%s, %s, %s, %s, 'MONTHLY_MANUAL', false)
           on conflict (key) do update set name = excluded.name
           returning id""",
        (key, name, provider, license_),
    ).fetchone()
    return int(row[0])


def start_run(conn: Any, collection: str, params: dict[str, Any], job: str = "satellite_lst_ndvi") -> int:
    with conn.transaction():
        src = data_source_id(conn, collection)
        row = conn.execute(
            "insert into ops.ingest_run (data_source_id, job_name, stats) values (%s, %s, %s) returning id",
            (src, job, json.dumps(params, ensure_ascii=False)),
        ).fetchone()
    return int(row[0])


def fail_run(conn: Any, run_id: int, reason: str, stats: dict[str, Any] | None = None) -> None:
    with conn.transaction():
        conn.execute(
            """update ops.ingest_run set status = 'FAILED', finished_at = now(), error = %s,
                      stats = stats || %s::jsonb where id = %s""",
            (reason[:500], json.dumps(stats or {}, ensure_ascii=False), run_id),
        )


def write_results(
    conn: Any,
    run_id: int,
    region: int,
    scenes: Sequence[Scene],
    processing_version: str,
    tile_prefix: str,
    values: dict[int, float | None],
    percentiles: dict[int, float | None],
    stats: dict[str, Any],
) -> None:
    if not scenes:
        raise ValueError("장면 없음")
    collection = scenes[0].collection
    metric = METRIC_OF[collection]
    method = C.method_version()
    dates = [s.acquired_at.date() for s in scenes]
    d_from: date = min(dates)
    d_to: date = max(dates)
    scene_ids = [s.scene_id for s in scenes]
    rows = [(eid, v, percentiles.get(eid)) for eid, v in values.items() if v is not None]
    with conn.transaction():
        for s in scenes:
            conn.execute(
                """insert into core.satellite_scene
                     (collection, scene_id, acquired_at, cloud_cover, aoi_region_id, license, processing_version, stac_href, tile_prefix)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (collection, scene_id, processing_version)
                   do update set tile_prefix = excluded.tile_prefix, updated_at = now()""",
                (s.collection, s.scene_id, s.acquired_at, s.cloud_cover, region, s.license,
                 processing_version, s.stac_href, tile_prefix),
            )
        conn.execute(
            "delete from core.edge_env_metric where metric = %s and method_version = %s and edge_id in (select id from core.ped_edge where region_id = %s)",
            (metric, method, region),
        )
        with conn.cursor() as cur:
            cur.executemany(
                """insert into core.edge_env_metric
                     (edge_id, metric, value, percentile, scene_ids, observed_date_from, observed_date_to, method_version)
                   values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                [(eid, metric, v, p, scene_ids, d_from, d_to, method) for eid, v, p in rows],
            )
        conn.execute(
            """update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = %s,
                      stats = stats || %s::jsonb where id = %s""",
            (len(rows), json.dumps({**stats, "method_version": method, "verified": C.VERIFIED}, ensure_ascii=False), run_id),
        )


def activate_tiles(conn: Any, collection: str, region: int, processing_version: str) -> None:
    if not C.VERIFIED:
        raise UnverifiedMethod("계수 미확인(UNVERIFIED_METHOD) — 타일 활성화 금지")
    with conn.transaction():
        conn.execute(
            """update core.satellite_scene set tiles_active = false, updated_at = now()
                where collection = %s and aoi_region_id = %s and tiles_active and processing_version <> %s""",
            (collection, region, processing_version),
        )
        n = conn.execute(
            """update core.satellite_scene set tiles_active = true, updated_at = now()
                where collection = %s and aoi_region_id = %s and processing_version = %s""",
            (collection, region, processing_version),
        ).rowcount
        if n == 0:
            raise LookupError("활성화할 장면 없음")
