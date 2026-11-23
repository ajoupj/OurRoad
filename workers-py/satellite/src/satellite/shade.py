
from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import numpy as np

SAMPLE_STEP_M = 2.0
CANOPY_MIN_M = 3.0
CANOPY_BASE_M = 2.0
KST = timezone(timedelta(hours=9))
SHADE_DAY = (2026, 7, 15)
SHADE_HOURS = (10, 12, 14, 16)
MIN_SUN_ELEV_DEG = 10.0
HULL_EPS = 1e-6




def sun_position(when: datetime, lat: float, lon: float) -> tuple[float, float]:
    t = when.astimezone(timezone.utc)
    jd = t.timestamp() / 86400.0 + 2440587.5
    jc = (jd - 2451545.0) / 36525.0
    l0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360.0
    m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
    mr = math.radians(m)
    c = (
        math.sin(mr) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
        + math.sin(2 * mr) * (0.019993 - 0.000101 * jc)
        + math.sin(3 * mr) * 0.000289
    )
    true_long = l0 + c
    omega = math.radians(125.04 - 1934.136 * jc)
    app_long = true_long - 0.00569 - 0.00478 * math.sin(omega)
    mean_obliq = 23.0 + (26.0 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60.0) / 60.0
    obliq = math.radians(mean_obliq + 0.00256 * math.cos(omega))
    decl = math.asin(math.sin(obliq) * math.sin(math.radians(app_long)))
    y = math.tan(obliq / 2) ** 2
    l0r = math.radians(l0)
    eq_time = 4.0 * math.degrees(
        y * math.sin(2 * l0r)
        - 2 * e * math.sin(mr)
        + 4 * e * y * math.sin(mr) * math.cos(2 * l0r)
        - 0.5 * y * y * math.sin(4 * l0r)
        - 1.25 * e * e * math.sin(2 * mr)
    )
    minutes = t.hour * 60 + t.minute + t.second / 60.0
    tst = (minutes + eq_time + 4.0 * lon) % 1440.0
    ha = tst / 4.0 - 180.0 if tst / 4.0 >= 0 else tst / 4.0 + 180.0
    latr = math.radians(lat)
    cos_zen = math.sin(latr) * math.sin(decl) + math.cos(latr) * math.cos(decl) * math.cos(math.radians(ha))
    zen = math.acos(max(-1.0, min(1.0, cos_zen)))
    elev = 90.0 - math.degrees(zen)
    denom = math.cos(latr) * math.sin(zen)
    if abs(denom) < 1e-9:
        az = 180.0
    else:
        a = math.degrees(math.acos(max(-1.0, min(1.0, (math.sin(latr) * math.cos(zen) - math.sin(decl)) / denom))))
        az = (a + 180.0) % 360.0 if ha > 0 else (540.0 - a) % 360.0
    return elev, az


def shade_times() -> list[datetime]:
    y, mo, d = SHADE_DAY
    return [datetime(y, mo, d, h, 0, tzinfo=KST) for h in SHADE_HOURS]




def convex_hull(points: np.ndarray) -> np.ndarray:
    pts = np.unique(np.asarray(points, dtype=np.float64), axis=0)
    if len(pts) <= 2:
        return pts
    pts = pts[np.lexsort((pts[:, 1], pts[:, 0]))]

    def cross(o: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
        return float((a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]))

    lower: list[np.ndarray] = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= HULL_EPS:
            lower.pop()
        lower.append(p)
    upper: list[np.ndarray] = []
    for p in pts[::-1]:
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= HULL_EPS:
            upper.pop()
        upper.append(p)
    return np.array(lower[:-1] + upper[:-1])


def shadow_offset(height_m: float, elev_deg: float, az_deg: float) -> tuple[float, float]:
    if elev_deg <= 0:
        raise ValueError("해가 진 시각")
    length = height_m / math.tan(math.radians(elev_deg))
    a = math.radians(az_deg)
    return -length * math.sin(a), -length * math.cos(a)


def building_shadow(ring: np.ndarray, height_m: float, elev_deg: float, az_deg: float) -> np.ndarray:
    dx, dy = shadow_offset(height_m, elev_deg, az_deg)
    r = np.asarray(ring, dtype=np.float64)
    return convex_hull(np.vstack([r, r + np.array([dx, dy])]))


def building_height(props: dict, fallback_m: float) -> float:
    for k in ("height_m", "estimated_height_m"):
        v = props.get(k)
        if isinstance(v, (int, float)) and v > 0 and math.isfinite(v):
            return float(v)
    return fallback_m




def sample_points(coords: Sequence[Sequence[float]], step: float = SAMPLE_STEP_M) -> np.ndarray:
    c = np.asarray(coords, dtype=np.float64)
    seg = np.hypot(np.diff(c[:, 0]), np.diff(c[:, 1]))
    total = float(seg.sum())
    if total <= 0:
        return c[:1].copy()
    n = max(1, int(math.ceil(total / step)))
    at = (np.arange(n) + 0.5) * (total / n)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    idx = np.clip(np.searchsorted(cum, at, side="right") - 1, 0, len(seg) - 1)
    t = np.where(seg[idx] > 0, (at - cum[idx]) / np.where(seg[idx] > 0, seg[idx], 1), 0.0)
    return c[idx] + (c[idx + 1] - c[idx]) * t[:, None]




@dataclass(frozen=True)
class Raster:

    values: np.ndarray
    x0: float
    y0: float
    res_x: float
    res_y: float

    def at(self, x: np.ndarray, y: np.ndarray, outside: float = np.nan) -> np.ndarray:
        col = np.floor((x - self.x0) / self.res_x).astype(np.int64)
        row = np.floor((self.y0 - y) / self.res_y).astype(np.int64)
        h, w = self.values.shape
        ok = (col >= 0) & (col < w) & (row >= 0) & (row < h)
        out = np.full(x.shape, outside, dtype=np.float64)
        out[ok] = self.values[row[ok], col[ok]]
        return out


def canopy_cast(
    chm: Raster,
    cx: np.ndarray,
    cy: np.ndarray,
    elev_deg: float,
    az_deg: float,
    *,
    units_per_m: float = 1.0,
    step_m: float = 1.2,
    max_m: float = 40.0,
    base_m: float = CANOPY_BASE_M,
) -> np.ndarray:
    tan_e = math.tan(math.radians(elev_deg))
    ux, uy = math.sin(math.radians(az_deg)), math.cos(math.radians(az_deg))
    shaded = np.zeros(cx.shape, dtype=bool)
    s = step_m
    while s <= max_m:
        z = s * tan_e
        if z > 40.0:
            break
        if z >= base_m:
            d = s * units_per_m
            h = chm.at(cx + ux * d, cy + uy * d, outside=0.0)
            shaded |= h >= z
        s += step_m
    return shaded


def percent(mask: np.ndarray) -> float:
    return float(mask.mean() * 100.0) if mask.size else 0.0


def pearson(a: Sequence[float], b: Sequence[float]) -> float | None:
    if len(a) < 3:
        return None
    x, y = np.asarray(a, dtype=np.float64), np.asarray(b, dtype=np.float64)
    if x.std() == 0 or y.std() == 0:
        return None
    return float(np.corrcoef(x, y)[0, 1])
