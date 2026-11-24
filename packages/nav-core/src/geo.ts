export interface LatLng {
  lat: number;
  lng: number;
}

export interface XY {
  x: number;
  y: number;
}

const R = 6_371_008.8;
const RAD = Math.PI / 180;

export interface LocalFrame {
  toXY(p: LatLng): XY;
  toLatLng(p: XY): LatLng;
}

export function localFrame(origin: LatLng): LocalFrame {
  const k = Math.cos(origin.lat * RAD);
  return {
    toXY: (p) => ({ x: (p.lng - origin.lng) * RAD * R * k, y: (p.lat - origin.lat) * RAD * R }),
    toLatLng: (p) => ({ lat: origin.lat + p.y / R / RAD, lng: origin.lng + p.x / (R * k) / RAD }),
  };
}

export const dist = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);

export type PolygonRings = readonly (readonly (readonly number[])[])[];

function containsRing(ring: PolygonRings[number], { lng, lat }: LatLng): boolean {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!;
    const b = ring[i]!;
    const aLng = a[0]!;
    const aLat = a[1]!;
    const bLng = b[0]!;
    const bLat = b[1]!;
    const cross = (lng - aLng) * (bLat - aLat) - (lat - aLat) * (bLng - aLng);
    if (
      Math.abs(cross) < 1e-12 &&
      lng >= Math.min(aLng, bLng) &&
      lng <= Math.max(aLng, bLng) &&
      lat >= Math.min(aLat, bLat) &&
      lat <= Math.max(aLat, bLat)
    )
      return true;
    if (aLat > lat !== bLat > lat && lng < aLng + ((bLng - aLng) * (lat - aLat)) / (bLat - aLat)) {
      inside = !inside;
    }
  }
  return inside;
}

export function containsPolygon(rings: PolygonRings, point: LatLng): boolean {
  const [outer, ...holes] = rings;
  return Boolean(
    outer && containsRing(outer, point) && !holes.some((hole) => containsRing(hole, point)),
  );
}

export function projectOnSegment(p: XY, a: XY, b: XY): { t: number; d: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { t, d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) };
}
