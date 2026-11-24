"""Build the offline municipal walking graph and place index from a prepared snapshot."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import struct
from collections import defaultdict
from datetime import date
from pathlib import Path


MAGIC = b"ORWALK01"
HEADER = struct.Struct("<8sIII")
NODE = struct.Struct("<ii")
EDGE = struct.Struct("<IIHhHHHI")
EPOCH = date(1970, 1, 1)
BOOLEAN_ATTRIBUTES = ("steps", "wheelchair_allowed", "crossing", "signal", "tactile_paving")
METERS_PER_LATITUDE_DEGREE = 111_120
METERS_PER_LONGITUDE_DEGREE = 88_400
PLACE_PROXIMITY_M = 50
PLACE_GRID_M = PLACE_PROXIMITY_M
ROAD_GROUP_GRID_M = 600
FACILITY_NAMES = {
    "TOILET_PUBLIC": "공중화장실",
    "TOILET_ACCESSIBLE": "공중화장실",
    "REST_AREA": "벤치",
    "ELEVATOR": "엘리베이터",
    "RAMP": "휠체어 경사로",
    "ACCESSIBLE_ENTRANCE": "장애인 출입구",
    "BUS_STOP": "버스정류장",
}


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def json_bytes(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def sha256_file(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def coordinate(lng: float, lat: float) -> tuple[float, float]:
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        raise ValueError(f"Invalid coordinates: {lng}, {lat}")
    return lng, lat


def read_nodes(path: Path):
    indices = {}
    coordinates = []
    packed = bytearray()
    with path.open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            node_id = row["node_id"]
            if node_id in indices:
                raise ValueError(f"Duplicate node {node_id}")
            point = coordinate(float(row["longitude"]), float(row["latitude"]))
            indices[node_id] = len(coordinates)
            coordinates.append(point)
            packed.extend(NODE.pack(*(round(value * 1_000_000) for value in point)))
    return indices, coordinates, packed


def quantize(raw: str, scale: int, minimum: int, maximum: int, missing: int) -> int:
    if not raw.strip():
        return missing
    value = round(float(raw) * scale)
    if not minimum <= value <= maximum:
        raise ValueError(f"Attribute exceeds the packed range: {raw}")
    return value


def reference_day(raw: str) -> int:
    if not raw.strip():
        return 0
    days = (date.fromisoformat(raw) - EPOCH).days
    if days <= 0:
        raise ValueError(f"Invalid edge reference date: {raw}")
    return days


def read_edges(path: Path, indices, coordinates):
    packed = bytearray()
    coverage = defaultdict(int)
    ternary = {"": 0, "0": 1, "1": 2}
    with path.open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            edge_id = row["edge_id"]
            if row["source"] != "OpenStreetMap":
                raise ValueError(f"Unsupported edge source for {edge_id}: {row['source']}")
            start = indices[row["u"]]
            end = indices[row["v"]]
            geometry = json.loads(row["geometry_json"])
            if geometry.get("type") != "LineString" or geometry["coordinates"] != [
                list(coordinates[start]), list(coordinates[end])
            ]:
                raise ValueError(f"Edge {edge_id} is not a straight directed segment between its recorded nodes")
            length = float(row["length_m"])
            if not math.isfinite(length) or length <= 0:
                raise ValueError(f"Invalid edge length for {edge_id}")
            flags = 0
            for bit, attribute in enumerate(BOOLEAN_ATTRIBUTES):
                value = ternary[row[attribute].strip()]
                flags |= value << (bit * 2)
                coverage[attribute] += int(value != 0)
            slope = quantize(row["slope_pct"], 100, -32767, 32767, -32768)
            width = quantize(row["width_m"], 100, 0, 65534, 65535)
            kerb = quantize(row["kerb_height_cm"], 10, 0, 65534, 65535)
            observed_day = reference_day(row["reference_date"])
            coverage["slope_pct"] += int(slope != -32768)
            coverage["width_m"] += int(width != 65535)
            coverage["kerb_height_cm"] += int(kerb != 65535)
            coverage["reference_date"] += int(observed_day != 0)
            packed.extend(EDGE.pack(
                start, end, max(1, round(length * 10)), slope, width, kerb, flags, observed_day
            ))
    return packed, coverage


def polygon_rings(geometry):
    if geometry.get("type") == "Polygon":
        return [geometry["coordinates"]]
    if geometry.get("type") == "MultiPolygon":
        return geometry["coordinates"]
    raise ValueError("Expected a Polygon or MultiPolygon service boundary")


def ring_contains(lng, lat, ring):
    inside = False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > lat) != (y1 > lat) and lng < (x1 - x0) * (lat - y0) / (y1 - y0) + x0:
            inside = not inside
    return inside


def inside_area(lng, lat, polygons):
    return any(
        ring_contains(lng, lat, outer) and not any(ring_contains(lng, lat, ring) for ring in holes)
        for outer, *holes in polygons
    )


def meter_point(lng, lat):
    return lng * METERS_PER_LONGITUDE_DEGREE, lat * METERS_PER_LATITUDE_DEGREE


def grid_cell(point, size):
    return tuple(math.floor(axis / size) for axis in point)


def walk_edge_grid(coordinates, edges):
    grid = defaultdict(list)
    meters = [meter_point(*point) for point in coordinates]
    seen = set()
    for start, end, *_ in EDGE.iter_unpack(edges):
        key = (min(start, end), max(start, end))
        if key in seen:
            continue
        seen.add(key)
        a, b = meters[start], meters[end]
        c0, c1 = grid_cell(a, PLACE_GRID_M), grid_cell(b, PLACE_GRID_M)
        for x in range(min(c0[0], c1[0]), max(c0[0], c1[0]) + 1):
            for y in range(min(c0[1], c1[1]), max(c0[1], c1[1]) + 1):
                grid[x, y].append((a, b))
    return grid


def distance_to_segment_sq(point, a, b):
    vx, vy = b[0] - a[0], b[1] - a[1]
    px, py = point[0] - a[0], point[1] - a[1]
    length_sq = vx * vx + vy * vy
    fraction = ((px * vx + py * vy) / length_sq) if length_sq else 0
    fraction = max(0, min(1, fraction))
    return (px - fraction * vx) ** 2 + (py - fraction * vy) ** 2


def close_to_edge(point, grid):
    x, y = grid_cell(point, PLACE_GRID_M)
    return any(
        distance_to_segment_sq(point, a, b) <= PLACE_PROXIMITY_M ** 2
        for offset_x in (-1, 0, 1)
        for offset_y in (-1, 0, 1)
        for a, b in grid.get((x + offset_x, y + offset_y), ())
    )


def place_category(tags, address):
    amenity = tags.get("amenity")
    if tags.get("highway") == "bus_stop" or tags.get("public_transport") in {"station", "platform"} or tags.get("railway") in {"station", "halt", "tram_stop", "subway_entrance"}:
        return "TRANSIT"
    if amenity in {"school", "kindergarten", "college", "university", "library"}:
        return "EDUCATION"
    if amenity in {"hospital", "clinic", "doctors", "dentist", "pharmacy"} or tags.get("healthcare"):
        return "MEDICAL"
    if tags.get("leisure") in {"park", "garden", "playground", "nature_reserve"}:
        return "PARK"
    if amenity in {"townhall", "community_centre", "public_building", "police", "fire_station", "post_office", "toilets"} or tags.get("office") == "government":
        return "PUBLIC"
    if tags.get("shop") or amenity in {"marketplace", "restaurant", "cafe", "fast_food", "bank"}:
        return "SHOPPING"
    if tags.get("highway") or address:
        return "ADDRESS"
    return "OTHER"


def facility_type(tags):
    access = tags.get("access")
    if access in {"no", "private", "customers", "destination", "permit"} or tags.get("foot") in {"no", "private"}:
        return None
    if tags.get("amenity") == "toilets" and access in {"yes", "public", "permissive"}:
        return "TOILET_ACCESSIBLE" if tags.get("wheelchair") == "yes" else "TOILET_PUBLIC"
    if tags.get("amenity") == "bench":
        return "REST_AREA"
    if tags.get("highway") == "elevator":
        return "ELEVATOR"
    if tags.get("ramp:wheelchair") == "yes":
        return "RAMP"
    if tags.get("entrance") in {"yes", "main"} and tags.get("wheelchair") == "yes":
        return "ACCESSIBLE_ENTRANCE"
    if tags.get("highway") == "bus_stop":
        return "BUS_STOP"
    return None


def clean(value):
    return " ".join(value.split())[:150] if isinstance(value, str) else ""


def way_point(element, osm_nodes, walk_indices):
    refs = element.get("nodes", [])
    if not refs:
        return None
    middle = (len(refs) - 1) / 2
    ordered = sorted(enumerate(refs), key=lambda ref: abs(ref[0] - middle))
    for _, node_id in ordered:
        if node_id in walk_indices:
            return osm_nodes[node_id]
    return osm_nodes.get(refs[int(middle)])


def make_places(osm, area, walk_indices, coordinates, edges):
    polygons = polygon_rings(area)
    grid = walk_edge_grid(coordinates, edges)
    walk_ids = {int(node_id) for node_id in walk_indices}
    elements = osm["elements"]
    osm_nodes = {row["id"]: coordinate(row["lon"], row["lat"]) for row in elements if row["type"] == "node"}
    places = []
    seen = set()
    road_grid = set()
    for element in elements:
        tags = element.get("tags", {})
        if element["type"] not in {"way", "node"} or tags.get("public_transport") == "stop_position":
            continue
        street = clean(tags.get("addr:street"))
        house = clean(tags.get("addr:housenumber"))
        address = " ".join(value for value in (street, house) if value)
        facility = facility_type(tags)
        train_station = tags.get("railway") == "station" and tags.get("station") == "train"
        name = (clean(tags.get("name:ko")) or clean(tags.get("name"))
                or FACILITY_NAMES.get(facility, "") or (address if house else ""))
        if len(name) < 2 or name.isdecimal():
            continue
        if train_station and not name.endswith("역") and any("가" <= ch <= "힣" for ch in name):
            name = f"{name}역"
        is_way = element["type"] == "way"
        point = way_point(element, osm_nodes, walk_ids) if is_way else osm_nodes.get(element["id"])
        if not point:
            continue
        lng, lat = point
        meters = meter_point(lng, lat)
        if not inside_area(lng, lat, polygons) or (not train_station and not close_to_edge(meters, grid)):
            continue
        category = "PUBLIC" if facility and facility != "BUS_STOP" else place_category(tags, address)
        if is_way and tags.get("highway") and category == "ADDRESS":
            road_key = (name.casefold(), *grid_cell(meters, ROAD_GROUP_GRID_M))
            if road_key in road_grid:
                continue
            road_grid.add(road_key)
        key = (name.casefold(), category, facility, round(lng, 5), round(lat, 5))
        if key in seen:
            continue
        seen.add(key)
        prefix = "w" if is_way else "n"
        place = {
            "id": f"poi:offline:{prefix}{element['id']}",
            "name": name, "lat": round(lat, 6), "lng": round(lng, 6),
            "category": category, "source": "OpenStreetMap",
        }
        if address and address != name:
            place["address"] = address
        if facility:
            place["facilityType"] = facility
        if train_station:
            place["trainStation"] = True
        aliases = {
            clean(alias)
            for key in ("name", "name:en", "short_name", "official_name", "alt_name")
            for alias in str(tags.get(key, "")).split(";")
        }
        if tags.get("railway") in {"station", "halt"} and not name.endswith("역") and any("가" <= ch <= "힣" for ch in name):
            aliases.add(f"{name}역")
        if facility == "REST_AREA":
            aliases.add("휴식시설")
        aliases.difference_update({"", name, address})
        if aliases:
            place["aliases"] = sorted(aliases)
        places.append(place)
    return sorted(places, key=lambda place: (place["name"], place["id"]))


def write_asset(target: Path, contents: bytes):
    temp = target.with_name(target.name + ".tmp")
    temp.write_bytes(contents)
    temp.replace(target)


def build(snapshot: Path, output: Path, city: str, boundary_source: Path | None):
    files = {
        "nodes": snapshot / "nodes.csv",
        "edges": snapshot / "edges.csv",
        "area": snapshot / "boundary.query.geojson",
        "areaSource": boundary_source or snapshot / "boundary.source.json",
        "osm": snapshot / "osm_map_source/source-0001.json",
        "osmReceipt": snapshot / "osm_map_source/source-0001.receipt-0.json",
    }
    indices, coordinates, nodes = read_nodes(files["nodes"])
    edges, coverage = read_edges(files["edges"], indices, coordinates)
    if not nodes or not edges:
        raise ValueError("The offline pack needs a nonempty walk graph")
    area = read_json(files["area"])
    area_bytes = json_bytes(area)
    header = HEADER.pack(MAGIC, len(indices), len(edges) // EDGE.size, len(area_bytes))
    graph = header + nodes + edges + area_bytes

    osm_source = read_json(files["osmReceipt"])
    boundary_source = read_json(files["areaSource"])
    as_of = date.fromisoformat(osm_source["retrieved_at"][:10]).isoformat()
    places = make_places(read_json(files["osm"]), area, indices, coordinates, edges)
    places_bytes = json_bytes({"version": 1, "asOf": as_of, "places": places})
    assets = {f"{city}-citywide.walkpack": graph, f"{city}-places.json": places_bytes}
    manifest = {
        "version": 1,
        "area": f"{city.capitalize()}-si",
        "asOf": as_of,
        "nodes": len(indices),
        "directedEdges": len(edges) // EDGE.size,
        "places": len(places),
        "knownEdgeAttributes": dict(coverage),
        "sources": {
            "graphAndPlaces": {
                "attribution": osm_source["attribution"],
                "license": "ODbL-1.0",
                "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
                "copyrightUrl": "https://www.openstreetmap.org/copyright",
                "replicationTimestamp": osm_source["replication_timestamp"],
                "sourceUrl": osm_source["source_url"],
            },
            "serviceBoundary": {
                "attribution": boundary_source["attribution"],
                "license": boundary_source["license"],
                "sourceUrl": boundary_source["source_repository"],
                "licenseUrl": boundary_source["source_license_url"],
                "referenceDate": boundary_source["reference_date"],
            },
        },
        "inputSha256": {name: sha256_file(path) for name, path in files.items()},
        "assets": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in assets.items()},
    }
    output.mkdir(parents=True, exist_ok=True)
    for name, content in assets.items():
        write_asset(output / name, content)
    write_asset(output / f"{city}-offline-manifest.json", json_bytes(manifest))
    print(f"Wrote {len(indices):,} nodes, {len(edges) // EDGE.size:,} directed edges, and {len(places):,} places")
    print(f"Graph {len(graph):,} bytes, place index {len(places_bytes):,} bytes, OSM snapshot {as_of}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", required=True, type=Path, help="Prepared citywide walking snapshot directory")
    parser.add_argument("--city", choices=("suwon", "jinju"), default="suwon")
    parser.add_argument("--boundary-source", type=Path, help="Source receipt for the supplied boundary")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[2] / "apps/mobile/assets/offline")
    args = parser.parse_args()
    build(args.snapshot, args.output, args.city, args.boundary_source)


if __name__ == "__main__":
    main()
