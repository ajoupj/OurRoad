
from __future__ import annotations

import io
import math
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np
from PIL import Image
from pyproj import Transformer

from .grid import Grid

TILE = 256
ZOOMS = range(12, 18)
METRICS = ("LST", "NDVI")

LST_COLORS = np.array(
    [[255, 237, 160, 150], [254, 178, 76, 150], [253, 141, 60, 150], [240, 59, 32, 150], [189, 0, 38, 150]],
    dtype=np.uint8,
)
NDVI_SPACING = (16, 12, 9, 6, 4)
NDVI_DOT = np.array([27, 94, 32, 220], dtype=np.uint8)


@dataclass(frozen=True)
class TileSet:
    metric: str
    tiles: dict[tuple[int, int, int], bytes]
    breaks: list[float]


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 2**z
    x = int((lon + 180.0) / 360.0 * n)
    lat_r = math.radians(lat)
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return min(max(x, 0), n - 1), min(max(y, 0), n - 1)


def tiles_for_bbox(bbox: tuple[float, float, float, float], zooms: Iterable[int] = ZOOMS) -> list[tuple[int, int, int]]:
    w, s, e, n = bbox
    out: list[tuple[int, int, int]] = []
    for z in zooms:
        x0, y0 = lonlat_to_tile(w, n, z)
        x1, y1 = lonlat_to_tile(e, s, z)
        out.extend((z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))
    return out


def breaks_of(values: np.ndarray) -> list[float]:
    v = values[np.isfinite(values)]
    if v.size == 0:
        raise ValueError("유효 픽셀 없음")
    return [float(q) for q in np.quantile(v, [0.2, 0.4, 0.6, 0.8])]


def classify(values: np.ndarray, breaks: list[float]) -> np.ndarray:
    cls = np.digitize(values, breaks).astype(np.int8)
    cls[~np.isfinite(values)] = -1
    return cls


def _tile_lonlat(z: int, x: int, y: int) -> tuple[np.ndarray, np.ndarray]:
    n = 2**z
    i = (np.arange(TILE) + 0.5) / TILE
    lon = (x + i) / n * 360.0 - 180.0
    merc_y = math.pi * (1 - 2 * (y + i) / n)
    lat = np.degrees(np.arctan(np.sinh(merc_y)))
    return np.meshgrid(lon, lat)


def render_tile(grid: Grid, metric: str, breaks: list[float], z: int, x: int, y: int, tf: Transformer) -> bytes:
    lon, lat = _tile_lonlat(z, x, y)
    gx, gy = tf.transform(lon, lat)
    cls = classify(grid.sample(np.asarray(gx), np.asarray(gy)), breaks)
    rgba = np.zeros((TILE, TILE, 4), dtype=np.uint8)
    if metric == "LST":
        ok = cls >= 0
        rgba[ok] = LST_COLORS[cls[ok]]
    elif metric == "NDVI":
        gyp, gxp = np.mgrid[0:TILE, 0:TILE]
        gxp = gxp + x * TILE
        gyp = gyp + y * TILE
        for k, spacing in enumerate(NDVI_SPACING):
            dot = (cls == k) & (gxp % spacing < 2) & (gyp % spacing < 2)
            rgba[dot] = NDVI_DOT
    else:
        raise ValueError(f"metric은 LST·NDVI만: {metric}")
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def render_tiles(
    grid: Grid,
    metric: str,
    bbox: tuple[float, float, float, float],
    zooms: Iterable[int] = ZOOMS,
) -> TileSet:
    if metric not in METRICS:
        raise ValueError(f"metric은 LST·NDVI만: {metric}")
    breaks = breaks_of(grid.values)
    tf = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
    tiles = {key: render_tile(grid, metric, breaks, *key, tf) for key in tiles_for_bbox(bbox, zooms)}
    return TileSet(metric=metric, tiles=tiles, breaks=breaks)


def tile_key(metric: str, version: str, z: int, x: int, y: int) -> str:
    return f"env/{metric}/{version}/{z}/{x}/{y}.png"


def verify(tileset: TileSet, expected: int, sample: int = 5, seed: int = 0) -> None:
    if len(tileset.tiles) != expected:
        raise ValueError(f"타일 수 {len(tileset.tiles)} ≠ 기대 {expected}")
    if any(b2 < b1 for b1, b2 in zip(tileset.breaks, tileset.breaks[1:])):
        raise ValueError("범례 구간이 증가하지 않음")
    keys = sorted(tileset.tiles)
    rng = np.random.default_rng(seed)
    for i in rng.choice(len(keys), size=min(sample, len(keys)), replace=False):
        img = Image.open(io.BytesIO(tileset.tiles[keys[int(i)]]))
        img.load()
        if img.size != (TILE, TILE) or img.mode != "RGBA":
            raise ValueError(f"타일 {keys[int(i)]} 형식 이상")
