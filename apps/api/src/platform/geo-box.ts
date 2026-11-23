const M_PER_DEG_LAT_MIN = 110_574;
const M_PER_DEG_LNG_EQUATOR = 111_320;
export const BOX_SLACK = 1.2;

export interface DegreeMargin {
  dLng: number;
  dLat: number;
}

export function degreeMargin(radiusM: number, maxAbsLat: number): DegreeMargin {
  const dLat = (Math.max(0, radiusM) / M_PER_DEG_LAT_MIN) * BOX_SLACK;
  const lat = Math.min(85, Math.abs(maxAbsLat) + dLat);
  const dLng =
    (Math.max(0, radiusM) / (M_PER_DEG_LNG_EQUATOR * Math.cos((lat * Math.PI) / 180))) * BOX_SLACK;
  return { dLng, dLat };
}

export function maxAbsLat(
  points: readonly (readonly [number, number] | { lat: number })[],
): number {
  let m = 0;
  for (const p of points) {
    const lat = Array.isArray(p) ? (p as readonly [number, number])[1] : (p as { lat: number }).lat;
    if (Math.abs(lat) > m) m = Math.abs(lat);
  }
  return m;
}
