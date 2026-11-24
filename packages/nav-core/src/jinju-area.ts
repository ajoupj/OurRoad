import { containsPolygon, type LatLng } from './geo.ts';
import boundary from './jinju-boundary.json' with { type: 'json' };

export function isJinjuPoint(point: LatLng): boolean {
  const { lat, lng } = point;
  return (
    lat >= 35.05 &&
    lat <= 35.352 &&
    lng >= 127.887 &&
    lng <= 128.369 &&
    containsPolygon(boundary.coordinates, point)
  );
}
