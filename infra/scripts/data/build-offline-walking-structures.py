"""Export mapped pedestrian structures for the bundled Jinju walking graph."""

import argparse
import csv
import hashlib
import json
from pathlib import Path


PEDESTRIAN_HIGHWAYS = {"footway", "pedestrian", "steps", "path"}
NEGATIVE_TAGS = {"", "no", "false", "0"}
# Each of these deck ways passes over a lower-layer road in the source snapshot.
# 정촌산단육교(2) also matches the Jinju municipal inventory. The other three
# decks have steps connected to both ends in OSM.
OVERPASS_WAYS = {
    "1007290772",  # 산단중앙로
    "1203854928",  # 순환로 and 망경로
    "1306283735",  # 동진로
    "1459748820",  # 신안로
}


def sha256_file(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def read_structure_edges(osm_path, observations_path, expected_edges):
    ways = {
        str(element["id"]): element
        for element in json.loads(osm_path.read_text(encoding="utf-8-sig"))["elements"]
        if element["type"] == "way"
        and element.get("tags", {}).get("highway") in PEDESTRIAN_HIGHWAYS
    }
    structures = {}
    overpasses = set()
    with observations_path.open(encoding="utf-8-sig", newline="") as file:
        observation_count = 0
        for row in csv.DictReader(file):
            observation_count += 1
            if row["raw_highway"] not in PEDESTRIAN_HIGHWAYS:
                continue
            bridge = row["raw_bridge"] not in NEGATIVE_TAGS
            tunnel = row["raw_tunnel"] not in NEGATIVE_TAGS
            if not bridge and not tunnel:
                continue

            edge_id = row["edge_id"]
            way_id = row["way_id"]
            way = ways.get(way_id)
            endpoints = (row["u"], row["v"])
            if row["match_status"] != "exact_way_consecutive_endpoints" or not way:
                raise ValueError(f"Missing exact OSM way for structure edge {edge_id}")
            tags = way["tags"]
            if any(row[f"raw_{tag}"] != tags.get(tag, "") for tag in ("highway", "bridge", "tunnel")):
                raise ValueError(f"OSM structure tags changed for edge {edge_id}")
            pair_index = int(row["raw_pair_index"])
            direction = row["raw_pair_direction"]
            if not 0 <= pair_index < len(way["nodes"]) - 1 or direction not in {"forward", "reverse"}:
                raise ValueError(f"Invalid OSM way segment for edge {edge_id}")
            pair = tuple(map(str, way["nodes"][pair_index:pair_index + 2]))
            if endpoints != (pair if direction == "forward" else pair[::-1]):
                raise ValueError(f"OSM way endpoints do not match edge {edge_id}")
            if edge_id in structures or (bridge and tunnel):
                raise ValueError(f"Conflicting structures on edge {edge_id}")

            category = "bridgeEdges" if bridge else "tunnelEdges"
            if bridge and way_id in OVERPASS_WAYS:
                category = "overpassEdges"
                overpasses.add(way_id)
            structures[edge_id] = (*endpoints, row["key"], category)

    if observation_count != expected_edges:
        raise ValueError("OSM way observations do not cover the whole walking graph")
    if overpasses != OVERPASS_WAYS:
        raise ValueError(f"Missing confirmed overpass ways: {sorted(OVERPASS_WAYS - overpasses)}")
    return structures


def build(snapshot, assets):
    graph_name = "jinju-citywide.walkpack"
    graph_hash = sha256_file(assets / graph_name)
    manifest = json.loads((assets / "jinju-offline-manifest.json").read_text(encoding="utf-8"))
    edges_path = snapshot / "edges.csv"
    osm_path = snapshot / "osm_map_source/source-0001.json"
    if (graph_hash != manifest["assets"][graph_name]["sha256"]
            or sha256_file(edges_path) != manifest["inputSha256"]["edges"]
            or sha256_file(osm_path) != manifest["inputSha256"]["osm"]):
        raise ValueError("Walking graph and snapshot do not match the Jinju manifest")

    structures = read_structure_edges(osm_path, snapshot / "osm_access_ways.csv", manifest["directedEdges"])
    categories = {"bridgeEdges": [], "overpassEdges": [], "tunnelEdges": []}
    # The graph builder serializes directed edges in the original CSV order.
    with edges_path.open(encoding="utf-8-sig", newline="") as file:
        edge_count = 0
        for index, row in enumerate(csv.DictReader(file)):
            edge_count += 1
            edge_id = row["edge_id"]
            structure = structures.pop(edge_id, None)
            if structure is None:
                continue
            start, end, key, category = structure
            if (row["u"], row["v"], row["key"]) != (start, end, key):
                raise ValueError(f"Structure observation does not match graph edge {edge_id}")
            categories[category].append(index)
    if edge_count != manifest["directedEdges"] or structures:
        raise ValueError("Structure observations and graph edge coverage do not match")

    output = assets / "jinju-route-structures.json"
    temp = output.with_suffix(".json.tmp")
    blob = json.dumps({"graphSha256": graph_hash, **categories}, separators=(",", ":")) + "\n"
    temp.write_bytes(blob.encode("utf-8"))
    temp.replace(output)
    print(
        f"Exported {len(categories['overpassEdges'])} overpass, "
        f"{len(categories['bridgeEdges'])} other bridge, and {len(categories['tunnelEdges'])} tunnel edges"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", required=True, type=Path, help="Prepared Jinju walking snapshot directory")
    parser.add_argument("--assets", type=Path, default=Path(__file__).resolve().parents[3] / "apps/mobile/assets/offline")
    args = parser.parse_args()
    build(args.snapshot, args.assets)
