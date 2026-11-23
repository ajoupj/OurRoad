
from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from . import coefficients as C
from . import db_write, tiles, zonal
from .db_write import Scene
from .grid import Grid
from .store import TileStore


def run_metric(
    conn: Any,
    store: TileStore,
    *,
    collection: str,
    region_code: str,
    scenes: Sequence[Scene],
    grid: Grid,
    processing_version: str,
    zooms: Sequence[int] = tuple(tiles.ZOOMS),
) -> dict[str, Any]:
    if grid.crs != "EPSG:5179":
        raise ValueError("구역 통계는 EPSG:5179 격자로")
    tile_metric = db_write.TILE_METRIC_OF[collection]
    region = db_write.region_id(conn, region_code)
    run_id = db_write.start_run(
        conn,
        collection,
        {"region": region_code, "scenes": [s.scene_id for s in scenes], "processing_version": processing_version},
    )
    stats: dict[str, Any] = {}
    try:
        edges = db_write.region_edges_5179(conn, region)
        results = zonal.edge_stats(grid, edges)
        values = {r.edge_id: r.value for r in results}
        valid = sum(1 for v in values.values() if v is not None)
        stats.update(edges=len(edges), valid_edges=valid, valid_edge_ratio=(valid / len(edges)) if edges else 0.0)
        if valid == 0:
            raise ValueError("유효 간선 0")
        bbox = db_write.region_bbox_wgs84(conn, region)
        tileset = tiles.render_tiles(grid, tile_metric, bbox, zooms)
        tiles.verify(tileset, expected=len(tiles.tiles_for_bbox(bbox, zooms)))
        prefix = f"env/{tile_metric}/{processing_version}/"
        for (z, x, y), body in tileset.tiles.items():
            store.put(tiles.tile_key(tile_metric, processing_version, z, x, y), body)
        stats.update(tiles=len(tileset.tiles), breaks=tileset.breaks, tile_prefix=prefix)
        db_write.write_results(
            conn, run_id, region, scenes, processing_version, prefix, values, zonal.percentiles(values), stats
        )
    except Exception as err:
        db_write.fail_run(conn, run_id, f"{type(err).__name__}: {err}", stats)
        return {"status": "FAILED", "run_id": run_id, "error": str(err), **stats}
    activation = "ACTIVATED"
    try:
        db_write.activate_tiles(conn, collection, region, processing_version)
    except db_write.UnverifiedMethod:
        activation = "SKIPPED_UNVERIFIED_METHOD"
    return {
        "status": "SUCCEEDED",
        "run_id": run_id,
        "activation": activation,
        "method_version": C.method_version(),
        **stats,
    }
