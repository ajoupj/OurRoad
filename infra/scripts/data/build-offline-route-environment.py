"""Build route display metrics from licensed rasters and the existing summer shade model."""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "workers-py/satellite/src"))

from satellite import shade, shade_run

OFFLINE = ROOT / "apps/mobile/assets/offline"
GRAPH = OFFLINE / "suwon-citywide.walkpack"
OUTPUT = OFFLINE / "suwon-route-environment.walkpack"
UNKNOWN = 255


def read_edges(graph: bytes) -> tuple[np.ndarray, np.ndarray]:
    magic, node_count, edge_count, area_size = struct.unpack_from("<8sIII", graph)
    start = 20 + node_count * 8
    if magic != b"ORWALK01" or len(graph) != start + edge_count * 22 + area_size:
        raise ValueError("Invalid walking graph")
    coords = np.frombuffer(graph, dtype="<i4", count=node_count * 2, offset=20).reshape(-1, 2)
    edges = np.ndarray((edge_count, 2), dtype="<u4", buffer=graph, offset=start, strides=(22, 4))
    identities, inverse = np.unique(np.sort(edges, axis=1), axis=0, return_inverse=True)
    return coords[identities] / 1e6, inverse


def read_buildings(path: Path, fallback: float) -> tuple[list[np.ndarray], list[float]]:
    document = json.loads(path.read_text(encoding="utf-8-sig"))
    to_metric = Transformer.from_crs(4326, 5179, always_xy=True)
    rings, heights = [], []
    for feature in document["features"]:
        geometry = feature.get("geometry") or {}
        polygons = (
            [geometry["coordinates"]]
            if geometry.get("type") == "Polygon"
            else geometry["coordinates"] if geometry.get("type") == "MultiPolygon" else []
        )
        height = shade.building_height(feature.get("properties") or {}, fallback)
        for polygon in polygons:
            if not polygon or len(polygon[0]) < 3:
                continue
            coords = np.asarray(polygon[0])
            rings.append(np.column_stack(to_metric.transform(coords[:, 0], coords[:, 1])))
            heights.append(height)
    if not rings:
        raise ValueError("The shade calculation requires building footprints")
    return rings, heights


def read_landcover(path: Path) -> tuple[shade.Raster, str, int]:
    receipt = json.loads(path.read_text(encoding="utf-8-sig"))
    if receipt["mode"] != "existing_landcover_model_inference":
        raise ValueError("Expected a georeferenced model inference receipt")
    mask = path.parent / receipt["landcover_mask"]
    if hashlib.sha256(mask.read_bytes()).hexdigest() != receipt["landcover_mask_sha256"]:
        raise ValueError("Land-cover mask digest mismatch")
    with Image.open(mask) as image:
        values = np.asarray(image)
    if values.ndim != 2 or values.shape != tuple(receipt["shape"]):
        raise ValueError("Expected an indexed model mask")
    known = (values >= 0) & (values < len(receipt["labels"]))
    green = np.isin(
        values,
        [
            i
            for i, name in enumerate(receipt["labels"])
            if name in ("street_tree", "broadleaf_forest", "conifer_forest")
        ],
    )
    west, south, east, north = receipt["bounds"]
    h, w = values.shape
    model = shade.Raster(np.where(known, green, np.nan), west, north, (east-west)/w, (north-south)/h)
    return model, receipt["crs"], int(receipt["imagery_acquisition_year"])


def greenery(
    geometry: np.ndarray,
    worldcover: shade.Raster,
    landcover: tuple[shade.Raster, str, int] | None,
) -> tuple[np.ndarray, np.ndarray]:
    count = len(geometry)
    delta = geometry[:, 1] - geometry[:, 0]
    lengths = np.maximum(np.linalg.norm(delta, axis=1), 0.01)
    samples = np.maximum(1, np.ceil(lengths / 4).astype(np.int64))
    groups = np.repeat(np.arange(count), samples)
    base = np.repeat(np.cumsum(samples) - samples, samples)
    fraction = (np.arange(len(groups)) - base + 0.5) / samples[groups]
    centerline = geometry[groups, 0] + delta[groups] * fraction[:, None]
    normal = np.column_stack([-delta[:, 1], delta[:, 0]]) / lengths[:, None]
    strips = centerline[:, None, :] + normal[groups, None, :] * np.array([-8, 0, 8])[None, :, None]
    x, y = strips.reshape(-1, 2).T
    owners = np.repeat(groups, 3)
    lon, lat = Transformer.from_crs(5179, 4326, always_xy=True).transform(x, y)
    classes = worldcover.at(lon, lat)
    known = np.isin(classes, [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100])
    cover = np.isin(classes, [10, 20, 30, 90, 95])

    def average(values: np.ndarray, valid: np.ndarray) -> np.ndarray:
        hits = np.bincount(owners, weights=np.where(valid, values, 0), minlength=count)
        supported = np.bincount(owners, weights=valid, minlength=count) == samples * 3
        return np.where(supported, np.rint(100 * hits / (samples * 3)), UNKNOWN).astype(np.uint8)

    base_rates = average(cover, known)
    if landcover is None:
        return base_rates, np.full(count, UNKNOWN, dtype=np.uint8)
    model, crs, _ = landcover
    mx, my = Transformer.from_crs(5179, crs, always_xy=True).transform(x, y)
    predictions = model.at(mx, my)
    return base_rates, average(predictions, np.isfinite(predictions))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canopy", type=Path)
    parser.add_argument("--buildings", type=Path)
    parser.add_argument("--height-profile", type=Path)
    parser.add_argument("--greenery-only", action="store_true", help="Encode shade as unknown")
    parser.add_argument("--landcover", type=Path, help="Manifest from existing ONNX inference")
    parser.add_argument("--worldcover", default=shade_run.WORLDCOVER_URL)
    parser.add_argument("--graph", type=Path, default=GRAPH)
    parser.add_argument("--out", type=Path, default=OUTPUT)
    args = parser.parse_args()
    shade_inputs = (args.canopy, args.buildings, args.height_profile)
    if args.greenery_only and any(shade_inputs):
        parser.error("--greenery-only cannot be combined with shade inputs")
    if not args.greenery_only and not all(shade_inputs):
        parser.error("shade requires --canopy, --buildings, and --height-profile")

    graph = args.graph.read_bytes()
    coords, inverse = read_edges(graph)
    lon, lat = coords[:, :, 0], coords[:, :, 1]
    west, south, east, north = float(lon.min()), float(lat.min()), float(lon.max()), float(lat.max())
    x, y = Transformer.from_crs(4326, 5179, always_xy=True).transform(lon, lat)
    projected = np.stack([x, y], axis=-1)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT="25"):
        worldcover = shade_run._read_worldcover(
            args.worldcover, (west - 0.005, south - 0.005, east + 0.005, north + 0.005)
        )
    landcover = read_landcover(args.landcover) if args.landcover else None
    if landcover and landcover[2] != 2021:
        raise ValueError("This pack version assumes 2021 land-cover imagery")
    world_rates, model_rates = greenery(projected, worldcover, landcover)
    print("Computed route-near vegetation", flush=True)

    shade_reference = None
    if args.greenery_only:
        shade_rates = np.full(len(projected), UNKNOWN, dtype=np.uint8)
    else:
        canopy, _ = shade_run._read_canopy(str(args.canopy))
        profiles = json.loads(args.height_profile.read_text(encoding="utf-8-sig"))
        fallback = float(next(s for s in profiles["scenarios"] if s["name"] == "low")["building_height_m"])
        rings, heights = read_buildings(args.buildings, fallback)
        print(f"Loaded {len(rings)} building outlines", flush=True)
        values, stats = shade_run.compute(
            list(enumerate(projected)), canopy, rings, heights, None, (south+north)/2, (west+east)/2
        )
        shade_rates = np.fromiter(
            (UNKNOWN if value is None else round(value) for value in values["SHADE_PCT"].values()),
            dtype=np.uint8,
            count=len(projected),
        )
        shade_reference = stats["sun"]
    data = np.column_stack([world_rates[inverse], shade_rates[inverse], model_rates[inverse]])
    header = struct.pack("<8sI32s", b"ORWENV01", len(inverse), hashlib.sha256(graph).digest())
    args.out.write_bytes(header + data.tobytes())
    print(json.dumps(
        {
            "directed_edges": len(inverse),
            "worldcover_edges": int((data[:, 0] != UNKNOWN).sum()),
            "shade_edges": int((data[:, 1] != UNKNOWN).sum()),
            "landcover_model_edges": int((data[:, 2] != UNKNOWN).sum()),
            "shade_reference_kst": shade_reference,
            "sha256": hashlib.sha256(args.out.read_bytes()).hexdigest(),
        },
        indent=2,
    ))


if __name__ == "__main__":
    main()
