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

export function projectOnSegment(p: XY, a: XY, b: XY): { t: number; d: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { t, d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) };
}
