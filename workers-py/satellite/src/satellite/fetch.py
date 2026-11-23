
from __future__ import annotations

import json
import math
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

import numpy as np
from pyproj import Transformer

from . import coefficients as C

GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF,.tiff",
    "GDAL_HTTP_MAX_RETRY": "3",
    "GDAL_HTTP_RETRY_DELAY": "2",
    "VSI_CACHE": "TRUE",
}


@dataclass(frozen=True)
class TargetGrid:

    x0: float
    y0: float
    res: float
    width: int
    height: int
    crs: str = "EPSG:5179"

    @property
    def transform(self) -> tuple[float, float, float, float, float, float]:
        return (self.res, 0.0, self.x0, 0.0, -self.res, self.y0)


def target_grid(bbox_wgs84: tuple[float, float, float, float], res: float = 10.0, pad_m: float = 300.0) -> TargetGrid:
    w, s, e, n = bbox_wgs84
    tf = Transformer.from_crs("EPSG:4326", "EPSG:5179", always_xy=True)
    xs, ys = tf.transform([w, w, e, e], [s, n, s, n])
    xmin = math.floor((min(xs) - pad_m) / res) * res
    ymin = math.floor((min(ys) - pad_m) / res) * res
    xmax = math.ceil((max(xs) + pad_m) / res) * res
    ymax = math.ceil((max(ys) + pad_m) / res) * res
    return TargetGrid(x0=xmin, y0=ymax, res=res, width=int(round((xmax - xmin) / res)), height=int(round((ymax - ymin) / res)))


def s2_offset_mode(item: dict[str, Any]) -> str:
    props = item.get("properties", {})
    if props.get("earthsearch:boa_offset_applied") is True:
        return "harmonized"
    baseline = props.get("s2:processing_baseline")
    if baseline is not None and float(baseline) < C.S2_OFFSET_FROM_BASELINE:
        return "harmonized"
    return "needs_metadata"


def _post(url: str, body: dict[str, Any], timeout: float = 60.0) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "user-agent": "modu-satellite"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 — 운영자가 정한 STAC 주소만
        return json.load(res)


def search_items(stac_url: str, body: dict[str, Any], max_pages: int = 20) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    url, req = stac_url.rstrip("/") + "/search", dict(body)
    for _ in range(max_pages):
        page = _post(url, req)
        out.extend(page.get("features", []))
        nxt = next((link for link in page.get("links", []) if link.get("rel") == "next"), None)
        if not nxt:
            break
        url, req = nxt["href"], nxt.get("body", req)
    return out


def public_https(href: str) -> str:
    if href.startswith(("http://", "https://")):
        return href
    if not href.startswith("s3://"):
        raise ValueError(f"알 수 없는 자산 주소: {href[:40]}")
    bucket, _, key = href[5:].partition("/")
    if bucket in REQUESTER_PAYS:
        raise PermissionError(f"요청자 부담 버킷: {bucket}")
    return f"https://{bucket}.s3.amazonaws.com/{key}"


REQUESTER_PAYS = frozenset({"usgs-landsat", "sentinel-s2-l2a", "sentinel-s2-l1c"})


@contextmanager
def gdal_env() -> Iterator[None]:
    import rasterio

    with rasterio.Env(**GDAL_ENV):
        yield


def read_to_grid(href: str, tg: TargetGrid, nodata: float = 0, resampling: str = "nearest") -> np.ndarray:
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import Affine
    from rasterio.vrt import WarpedVRT

    with rasterio.open(href) as src:
        with WarpedVRT(
            src,
            crs=tg.crs,
            transform=Affine(*tg.transform),
            width=tg.width,
            height=tg.height,
            resampling=Resampling[resampling],
            src_nodata=src.nodata if src.nodata is not None else nodata,
            nodata=nodata,
        ) as vrt:
            return vrt.read(1)
