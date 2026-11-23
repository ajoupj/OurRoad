
from __future__ import annotations

import numpy as np

from . import coefficients as C


def qa_mask(qa: np.ndarray) -> np.ndarray:
    qa = np.asarray(qa, dtype=np.uint16)
    bad = np.zeros(qa.shape, dtype=bool)
    for bit in C.QA_MASK_BITS:
        bad |= (qa >> bit) & 1 == 1
    return bad


def dn_to_celsius(
    st: np.ndarray, qa: np.ndarray, radsat: np.ndarray | None = None
) -> np.ndarray:
    st = np.asarray(st)
    if st.shape != np.shape(qa):
        raise ValueError("ST_B10과 QA_PIXEL 크기가 다름")
    kelvin = st.astype(np.float64) * C.LANDSAT_ST_SCALE + C.LANDSAT_ST_OFFSET_K
    out = (kelvin - C.KELVIN_TO_CELSIUS).astype(np.float32)
    bad = (st == C.LANDSAT_ST_FILL) | qa_mask(qa)
    if radsat is not None:
        bad |= np.asarray(radsat) != 0
    out[bad] = np.nan
    return out
