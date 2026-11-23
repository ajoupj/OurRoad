
from __future__ import annotations

import numpy as np

from . import coefficients as C


def needs_offset(processing_baseline: str | float | None, harmonized: bool) -> bool:
    if harmonized or processing_baseline is None:
        return False
    return float(processing_baseline) >= C.S2_OFFSET_FROM_BASELINE


def reflectance(
    dn: np.ndarray, add_offset: float = 0.0, quantification: float = C.S2_QUANTIFICATION
) -> np.ndarray:
    raw = np.asarray(dn)
    out = (raw.astype(np.float64) + add_offset) / quantification
    out[raw == C.S2_NODATA] = np.nan
    return out


def ndvi(
    b04: np.ndarray,
    b08: np.ndarray,
    scl: np.ndarray,
    processing_baseline: str | float | None,
    harmonized: bool = False,
    boa_add_offset: dict[str, float] | None = None,
    quantification: float = C.S2_QUANTIFICATION,
) -> np.ndarray:
    if not (np.shape(b04) == np.shape(b08) == np.shape(scl)):
        raise ValueError("B04·B08·SCL 크기가 다름")
    if needs_offset(processing_baseline, harmonized):
        if not boa_add_offset or "B04" not in boa_add_offset or "B08" not in boa_add_offset:
            raise ValueError("기준선 04.00 이후 제품: 메타데이터의 BOA_ADD_OFFSET(B04·B08)이 필요")
        off04, off08 = float(boa_add_offset["B04"]), float(boa_add_offset["B08"])
    else:
        off04 = off08 = 0.0
    red = reflectance(b04, off04, quantification)
    nir = reflectance(b08, off08, quantification)
    with np.errstate(divide="ignore", invalid="ignore"):
        v = (nir - red) / (nir + red)
    v[~np.isfinite(v)] = np.nan
    v[np.isin(np.asarray(scl), list(C.S2_SCL_MASKED))] = np.nan
    return np.clip(v, -1.0, 1.0).astype(np.float32)


def median_composite(stack: list[np.ndarray]) -> np.ndarray:
    arr = np.stack([np.asarray(a, dtype=np.float32) for a in stack])
    with np.errstate(all="ignore"):
        import warnings

        with warnings.catch_warnings():
            warnings.simplefilter("ignore", category=RuntimeWarning)
            return np.nanmedian(arr, axis=0).astype(np.float32)
