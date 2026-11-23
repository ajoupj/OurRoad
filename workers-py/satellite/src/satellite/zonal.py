
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from .grid import Grid

BUFFER_M = 15.0
MIN_VALID_RATIO = 0.5


@dataclass(frozen=True)
class EdgeStat:
    edge_id: int
    value: float | None
    valid_ratio: float
    pixels: int


def _segment_distance(px: np.ndarray, py: np.ndarray, coords: np.ndarray) -> np.ndarray:
    best = np.full(px.shape, np.inf)
    for (ax, ay), (bx, by) in zip(coords[:-1], coords[1:], strict=True):
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        if seg2 == 0:
            d = np.hypot(px - ax, py - ay)
        else:
            t = np.clip(((px - ax) * dx + (py - ay) * dy) / seg2, 0.0, 1.0)
            d = np.hypot(px - (ax + t * dx), py - (ay + t * dy))
        best = np.minimum(best, d)
    return best


def _midpoint(coords: np.ndarray) -> tuple[float, float]:
    seg = np.hypot(np.diff(coords[:, 0]), np.diff(coords[:, 1]))
    total = seg.sum()
    if total == 0:
        return float(coords[0, 0]), float(coords[0, 1])
    half = total / 2
    acc = 0.0
    for i, s in enumerate(seg):
        if acc + s >= half:
            t = (half - acc) / s if s else 0.0
            (ax, ay), (bx, by) = coords[i], coords[i + 1]
            return float(ax + t * (bx - ax)), float(ay + t * (by - ay))
        acc += s
    return float(coords[-1, 0]), float(coords[-1, 1])


def edge_stat(
    grid: Grid,
    edge_id: int,
    coords: Sequence[Sequence[float]],
    buffer_m: float = BUFFER_M,
    min_valid: float = MIN_VALID_RATIO,
    agg: str = "mean",
) -> EdgeStat:
    c = np.asarray(coords, dtype=np.float64)
    if c.ndim != 2 or c.shape[0] < 2:
        raise ValueError(f"간선 {edge_id}: 좌표가 2개 이상이어야 함")
    xmin, ymin = c.min(axis=0) - buffer_m
    xmax, ymax = c.max(axis=0) + buffer_m
    col0 = int(np.floor((xmin - grid.x0) / grid.res))
    col1 = int(np.floor((xmax - grid.x0) / grid.res))
    row0 = int(np.floor((grid.y0 - ymax) / grid.res))
    row1 = int(np.floor((grid.y0 - ymin) / grid.res))
    cols, rows = np.meshgrid(np.arange(col0, col1 + 1), np.arange(row0, row1 + 1))
    cols, rows = cols.ravel(), rows.ravel()
    d = _segment_distance(grid.center_x(cols), grid.center_y(rows), c)
    inside = d <= buffer_m
    if not inside.any():
        mx, my = _midpoint(c)
        cols = np.array([int(np.floor((mx - grid.x0) / grid.res))])
        rows = np.array([int(np.floor((grid.y0 - my) / grid.res))])
    else:
        cols, rows = cols[inside], rows[inside]
    h, w = grid.shape
    on_grid = (cols >= 0) & (cols < w) & (rows >= 0) & (rows < h)
    vals = np.full(cols.shape, np.nan, dtype=np.float64)
    vals[on_grid] = grid.values[rows[on_grid], cols[on_grid]]
    valid = np.isfinite(vals)
    total = int(cols.size)
    ratio = float(valid.sum()) / total if total else 0.0
    if agg not in ("mean", "max"):
        raise ValueError(f"agg는 mean·max만: {agg}")
    ok = valid.any() and ratio >= min_valid
    value = (float(vals[valid].mean()) if agg == "mean" else float(vals[valid].max())) if ok else None
    return EdgeStat(edge_id=edge_id, value=value, valid_ratio=ratio, pixels=total)


def edge_stats(
    grid: Grid, edges: Sequence[tuple[int, Sequence[Sequence[float]]]], **kw: float
) -> list[EdgeStat]:
    return [edge_stat(grid, eid, coords, **kw) for eid, coords in edges]


def percentiles(values: dict[int, float | None]) -> dict[int, float | None]:
    known = {k: v for k, v in values.items() if v is not None}
    out: dict[int, float | None] = {k: None for k in values}
    n = len(known)
    if n == 0:
        return out
    if n == 1:
        out[next(iter(known))] = 0.5
        return out
    order = sorted(known.items(), key=lambda kv: kv[1])
    i = 0
    while i < n:
        j = i
        while j + 1 < n and order[j + 1][1] == order[i][1]:
            j += 1
        rank = (i + j) / 2
        for k in range(i, j + 1):
            out[order[k][0]] = rank / (n - 1)
        i = j + 1
    return out
