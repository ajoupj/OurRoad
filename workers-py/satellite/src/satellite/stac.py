
from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from .db_write import Scene

STAC_COLLECTIONS = {
    "LANDSAT_C2_L2_ST": ("landsat-c2-l2", ("lwir11", "qa_pixel")),
    "SENTINEL2_L2A": ("sentinel-2-l2a", ("red", "nir", "scl")),
}
LICENSES = {
    "LANDSAT_C2_L2_ST": "USGS 공개(출처 표기)",
    "SENTINEL2_L2A": "Copernicus Sentinel 자료(출처 표기)",
}


@dataclass(frozen=True)
class StacScene:
    scene: Scene
    assets: dict[str, str]
    processing_baseline: str | None


def search_body(
    collection: str, bbox: tuple[float, float, float, float], start: str, end: str, max_cloud: float, limit: int = 50
) -> dict[str, Any]:
    stac_name, _ = STAC_COLLECTIONS[collection]
    return {
        "collections": [stac_name],
        "bbox": list(bbox),
        "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lt": max_cloud}},
        "limit": limit,
    }


def parse_item(collection: str, item: dict[str, Any]) -> StacScene:
    _, wanted = STAC_COLLECTIONS[collection]
    props = item.get("properties", {})
    assets = {k: v["href"] for k, v in item.get("assets", {}).items() if k in wanted}
    missing = [k for k in wanted if k not in assets]
    if missing:
        raise ValueError(f"{item.get('id')}: 자산 없음 {missing}")
    self_href = next((l["href"] for l in item.get("links", []) if l.get("rel") == "self"), item.get("id", ""))
    acquired = datetime.fromisoformat(str(props["datetime"]).replace("Z", "+00:00"))
    return StacScene(
        scene=Scene(
            collection=collection,
            scene_id=str(item["id"]),
            acquired_at=acquired,
            cloud_cover=props.get("eo:cloud_cover"),
            stac_href=self_href,
            license=LICENSES[collection],
        ),
        assets=assets,
        processing_baseline=props.get("s2:processing_baseline"),
    )


def search(url: str, body: dict[str, Any], timeout: float = 30.0) -> list[dict[str, Any]]:
    req = urllib.request.Request(
        url.rstrip("/") + "/search",
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "user-agent": "modu-satellite"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 — 운영자가 정한 STAC 주소만
        return list(json.load(res).get("features", []))
