"""Export the fitted LightGBM general-profile scores for the shipped Suwon graph."""

import argparse
import hashlib
import json
import math
import struct
import sys
from pathlib import Path


MODEL_ID = "suwon-citywide-handoff-bootstrap-20261121-v1"
PROFILE = "general"
ASSET_NAME = "suwon-general-burden.walkpack"
HEADER = struct.Struct("<8sI32s")
SCORE = struct.Struct("<H")
SCORE_SCALE = 1_000


def sha256_file(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def main():
    repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mobility-ai", required=True, type=Path, help="Mobility AI source tree")
    parser.add_argument("--assets", type=Path, default=repo / "apps/mobile/assets/offline")
    args = parser.parse_args()
    mobility_ai = args.mobility_ai.resolve()

    sys.path.insert(0, str(mobility_ai))
    from training.walking.model import _read_edges, predict_records

    model_dir = mobility_ai / "outputs/runs/walking" / MODEL_ID
    edges_path = mobility_ai / "data/prepared/walking/suwon-citywide-20261121/edges.csv"
    model = json.loads((model_dir / "metadata.json").read_text(encoding="utf-8"))
    graph = json.loads((args.assets / "suwon-offline-manifest.json").read_text(encoding="utf-8"))
    graph_name = "suwon-citywide.walkpack"
    edges_hash = sha256_file(edges_path)
    graph_hash = sha256_file(args.assets / graph_name)
    if edges_hash != model["input_edges_sha256"] or edges_hash != graph["inputSha256"]["edges"]:
        raise ValueError("Training inputs and offline edges do not match")
    if graph_hash != graph["assets"][graph_name]["sha256"]:
        raise ValueError("Offline graph does not match its manifest")
    if model["selected_model"] != "lightgbm" or model["training_mode"] != "rule_bootstrap":
        raise ValueError("Unexpected predictor or training mode")

    # The graph exporter packs edges in the original CSV order. The predictor
    # keeps that same order and applies the recorded feature and missing-value policy.
    edges = _read_edges(edges_path)
    scores = predict_records(edges, model_dir, PROFILE, allow_provisional=True)
    if len(scores) != graph["directedEdges"] or any(not math.isfinite(x) or not 0 <= x <= 10 for x in scores):
        raise ValueError("Incorrect count or range of burden predictions")
    blob = HEADER.pack(b"ORWBUR01", len(scores), bytes.fromhex(graph_hash)) + b"".join(
        SCORE.pack(round(score * SCORE_SCALE)) for score in scores
    )

    provenance = {
        "version": 1,
        "profile": PROFILE,
        "modelId": MODEL_ID,
        "modelSha256": model["model_sha256"],
        "trainingMode": model["training_mode"],
        "provisional": model["provisional"],
        "observedRatingCount": model["observed_rating_count"],
        "sourceEdgesSha256": edges_hash,
        "graphSha256": graph_hash,
        "directedEdges": len(scores),
        "scoreScale": SCORE_SCALE,
        "asset": {"name": ASSET_NAME, "bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()},
    }
    for name, content in (
        (ASSET_NAME, blob),
        ("suwon-general-burden-manifest.json", (json.dumps(provenance, indent=2) + "\n").encode()),
    ):
        target = args.assets / name
        temp = target.with_suffix(target.suffix + ".tmp")
        temp.write_bytes(content)
        temp.replace(target)
    print(f"Exported {len(scores):,} provisional {PROFILE} scores in {len(blob):,} bytes")


if __name__ == "__main__":
    main()
