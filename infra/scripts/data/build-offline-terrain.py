"""Build a broad directional surface-grade estimate from Copernicus GLO-30 tiles.

ORWTRN01 is a ranking supplement. Its percentages are not measured sidewalk grades.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.merge import merge

UNKNOWN = 255
WINDOW_M = 90.0
PIXEL_M = 30.0
GRAPH_HEADER = struct.Struct("<8sIII")
EDGE_BYTES = 22


def read_graph(graph: bytes):
    magic, n, count, area = GRAPH_HEADER.unpack_from(graph)
    offset = GRAPH_HEADER.size + n * 8
    if magic != b"ORWALK01" or not n or not count or len(graph) != offset + count * EDGE_BYTES + area:
        raise ValueError("Invalid walking graph")
    coords = np.frombuffer(graph, dtype="<i4", count=n * 2, offset=GRAPH_HEADER.size).reshape(n, 2)
    edges = np.ndarray((count, 2), dtype="<u4", buffer=graph, offset=offset, strides=(EDGE_BYTES, 4))
    if edges.max() >= n:
        raise ValueError("Invalid edge node index")
    flags = np.ndarray(count, dtype="<u2", buffer=graph, offset=offset + 16, strides=(EDGE_BYTES,))
    return coords, edges, (flags & 3) == 2


def is_structure(tags):
    if tags.get("highway") in {"steps", "elevator"}:
        return True
    if any(tags.get(k, "no") not in {"no", "false", "0"} for k in ("bridge", "tunnel", "indoor")):
        return True
    try:
        return float(tags.get("layer", 0)) != 0
    except (TypeError, ValueError):
        return True


def surface_edges(coords, identities, osm_path):
    """Match original OSM way segments at the graph's coordinate precision, in either direction."""
    elements = json.loads(osm_path.read_text(encoding="utf-8-sig"))["elements"]
    # Coincident nodes can represent different levels. A structure at either endpoint pair wins.
    points = {e["id"]: (round(e["lon"] * 1e6), round(e["lat"] * 1e6)) for e in elements if e["type"] == "node"}
    ground, excluded = set(), set()
    for e in elements:
        if e["type"] != "way":
            continue
        segments = excluded if is_structure(e.get("tags", {})) else ground
        nodes = e["nodes"]
        for u, v in zip(nodes, nodes[1:]):
            a, b = points.get(u), points.get(v)
            if a is not None and b is not None:
                segments.add((min(a, b), max(a, b)))
    ground.difference_update(excluded)
    xy = [tuple(c) for c in coords.tolist()]
    return np.fromiter(
        ((min(xy[u], xy[v]), max(xy[u], xy[v])) in ground for u, v in identities),
        dtype=bool,
        count=len(identities),
    )


def raster_window(files, coords):
    with ExitStack() as stack:
        datasets = [stack.enter_context(rasterio.open(f)) for f in files]
        first = datasets[0]
        for ds in datasets:
            if (ds.count != 1 or ds.crs != rasterio.crs.CRS.from_epsg(4326)
                    or not np.allclose(ds.res, first.res, rtol=0, atol=1e-12)
                    or not np.allclose(ds.res, 1 / 3600, rtol=0, atol=1e-9)
                    or ds.scales[0] != 1 or ds.offsets[0] != 0):
                raise ValueError("Expected aligned, metre-valued one-arcsecond GLO-30 tiles for Jinju")
        lon, lat = (coords / 1e6).T
        # Snap a buffered city window to the original cell corners, preserving the tile seam.
        left, top = first.transform.c, first.transform.f
        dx, dy = first.res
        bounds = (
            left + np.floor((lon.min() - left) / dx - 5) * dx,
            top + np.floor((lat.min() - top) / dy - 5) * dy,
            left + np.ceil((lon.max() - left) / dx + 5) * dx,
            top + np.ceil((lat.max() - top) / dy + 5) * dy,
        )
        return merge(datasets, bounds=bounds, nodata=np.nan, dtype="float32", indexes=[1])


def bilinear(data, transform, lon, lat):
    col = (lon - transform.c) / transform.a - 0.5
    row = (lat - transform.f) / transform.e - 0.5
    i, j = np.floor(row).astype(int), np.floor(col).astype(int)
    height, width = data.shape
    valid = (i >= 0) & (j >= 0) & (i + 1 < height) & (j + 1 < width)
    i, j = i.clip(0, height - 2), j.clip(0, width - 2)
    y, x = row - i, col - j
    z = ((1-y) * ((1-x) * data[i, j] + x * data[i, j+1])
         + y * ((1-x) * data[i+1, j] + x * data[i+1, j+1]))
    return np.where(valid, z, np.nan)


def directed_surface_grade(coords, identities, ground, data, transform):
    metric = Transformer.from_crs(4326, 5186, always_xy=True)
    geographic = Transformer.from_crs(5186, 4326, always_xy=True)
    points = np.column_stack(metric.transform(*(coords / 1e6).T))
    starts, ends = points[identities].transpose(1, 0, 2)
    lengths = np.linalg.norm(ends - starts, axis=1)
    keep = np.flatnonzero(ground & (lengths >= 1))
    result = np.full(len(identities), UNKNOWN, dtype="u1")
    if not len(keep):
        return result

    delta = ends[keep] - starts[keep]
    unit = delta / lengths[keep, None]
    normal = np.column_stack((-unit[:, 1], unit[:, 0]))
    samples = np.maximum(1, np.ceil(lengths[keep] / (2 * PIXEL_M)).astype(int))
    owner = np.repeat(np.arange(len(keep)), samples)
    base = np.repeat(np.cumsum(samples) - samples, samples)
    fraction = (np.arange(len(owner)) - base + 0.5) / samples[owner]
    mid = starts[keep][owner] + fraction[:, None] * delta[owner]
    # Three parallel 90 m baselines suppress a single anomalous canopy/roof profile. Short
    # segments inherit only the broad direction of the terrain around their midpoint.
    profiles = []
    for lateral in (-PIXEL_M, 0, PIXEL_M):
        center = mid + lateral * normal[owner]
        half = unit[owner] * (WINDOW_M / 2)
        low = bilinear(data, transform, *geographic.transform(*(center - half).T))
        high = bilinear(data, transform, *geographic.transform(*(center + half).T))
        profiles.append((high - low) * (100 / WINDOW_M))
    sample_grade = np.abs(np.median(profiles, axis=0))
    grade = np.bincount(owner, weights=sample_grade) / samples
    valid = np.isfinite(grade) & (grade <= 100)
    result[keep[valid]] = np.rint(grade[valid]).astype("u1")
    return result


def build(graph_path, osm_path, tiles, output):
    graph = graph_path.read_bytes()
    coords, edges, stairs = read_graph(graph)
    identities, inverse = np.unique(np.sort(edges, axis=1), axis=0, return_inverse=True)
    inverse = inverse.reshape(-1)
    ground = surface_edges(coords, identities, osm_path)
    ground[inverse[stairs]] = False
    data, transform = raster_window(sorted(tiles), coords)
    grades = directed_surface_grade(coords, identities, ground, data[0], transform)[inverse]
    known = grades[grades != UNKNOWN]
    if not len(known):
        raise ValueError("No graph segments could be matched to the supplied surface data")
    payload = struct.pack("<8sI32s", b"ORWTRN01", len(grades), hashlib.sha256(graph).digest()) + grades.tobytes()
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".tmp")
    temporary.write_bytes(payload)
    temporary.replace(output)
    print(f"Known {len(known):,}/{len(grades):,}; missing {len(grades)-len(known):,}; "
          f"grade percentiles (50, 90, 99): {np.percentile(known, [50, 90, 99])}; "
          f"maximum {known.max()}%; sha256 {hashlib.sha256(payload).hexdigest()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph", required=True, type=Path)
    parser.add_argument("--osm", required=True, type=Path, help="The original OSM JSON for the graph")
    parser.add_argument("--dem", required=True, nargs="+", type=Path, help="Copernicus GLO-30 GeoTIFF tiles")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    build(args.graph, args.osm, args.dem, args.output)
