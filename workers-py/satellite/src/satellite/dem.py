
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from .grid import Grid
from .zonal import BUFFER_M, MIN_VALID_RATIO, edge_stat

DEM_NODATA = -9999.0
METHOD_VERSION = "dem-slope-0.1.0"


def slope_percent(dem: Grid, nodata: float = DEM_NODATA) -> Grid:
    z = np.asarray(dem.values, dtype=np.float64).copy()
    z[(z == nodata) | ~np.isfinite(z)] = np.nan
    p = np.pad(z, 1, constant_values=np.nan)
    a, b, c = p[:-2, :-2], p[:-2, 1:-1], p[:-2, 2:]
    d, f = p[1:-1, :-2], p[1:-1, 2:]
    g, h, i = p[2:, :-2], p[2:, 1:-1], p[2:, 2:]
    r = dem.res
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * r)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8 * r)
    slope = np.hypot(dzdx, dzdy) * 100.0
    slope[np.isnan(z)] = np.nan
    return Grid(values=slope.astype(np.float32), x0=dem.x0, y0=dem.y0, res=dem.res, crs=dem.crs)


@dataclass(frozen=True)
class EdgeSlope:
    edge_id: int
    max_pct: float | None
    valid_ratio: float


def edge_slopes(grid: Grid, edges: Sequence[tuple[int, Sequence[Sequence[float]]]]) -> list[EdgeSlope]:
    out = []
    for eid, coords in edges:
        st = edge_stat(grid, eid, coords, buffer_m=BUFFER_M, min_valid=MIN_VALID_RATIO, agg="max")
        out.append(EdgeSlope(eid, st.value, st.valid_ratio))
    return out


def write_dem_metrics(conn, region: int, slopes: Sequence[EdgeSlope], scene_ids: list[str], run_id: int) -> int:
    rows = [(s.edge_id, s.max_pct) for s in slopes if s.max_pct is not None]
    with conn.transaction():
        conn.execute(
            """delete from core.edge_env_metric where metric = 'DEM_SLOPE_PCT' and method_version = %s
                 and edge_id in (select id from core.ped_edge where region_id = %s)""",
            (METHOD_VERSION, region),
        )
        with conn.cursor() as cur:
            cur.executemany(
                """insert into core.edge_env_metric (edge_id, metric, value, percentile, scene_ids, method_version)
                   values (%s, 'DEM_SLOPE_PCT', %s, null, %s, %s)""",
                [(eid, v, scene_ids, METHOD_VERSION) for eid, v in rows],
            )
        conn.execute(
            """update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = %s,
                      stats = stats || jsonb_build_object('method_version', %s::text, 'reference_only', true)
                where id = %s""",
            (len(rows), METHOD_VERSION, run_id),
        )
    return len(rows)
