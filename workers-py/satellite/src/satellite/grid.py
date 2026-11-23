
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Grid:

    values: np.ndarray
    x0: float
    y0: float
    res: float
    crs: str

    @property
    def shape(self) -> tuple[int, int]:
        return self.values.shape  # type: ignore[return-value]

    def col_of(self, x: np.ndarray | float) -> np.ndarray:
        return np.floor((np.asarray(x) - self.x0) / self.res).astype(np.int64)

    def row_of(self, y: np.ndarray | float) -> np.ndarray:
        return np.floor((self.y0 - np.asarray(y)) / self.res).astype(np.int64)

    def center_x(self, col: np.ndarray) -> np.ndarray:
        return self.x0 + (np.asarray(col) + 0.5) * self.res

    def center_y(self, row: np.ndarray) -> np.ndarray:
        return self.y0 - (np.asarray(row) + 0.5) * self.res

    def sample(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        cols = self.col_of(x)
        rows = self.row_of(y)
        h, w = self.shape
        inside = (cols >= 0) & (cols < w) & (rows >= 0) & (rows < h)
        out = np.full(np.shape(x), np.nan, dtype=np.float32)
        out[inside] = self.values[rows[inside], cols[inside]]
        return out
