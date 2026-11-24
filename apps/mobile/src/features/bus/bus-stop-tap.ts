import type { LatLng, MapPress } from '@modu/ui/map';
import { distanceM } from '../map/geo.ts';

const TOUCH_RADIUS_PX = 22;
const MAX_STOP_DISTANCE_M = 25;

export function busStopsAtTap<T extends LatLng>(press: MapPress, stops: readonly T[]): T[] {
  // Kakao reports the tap location. Match to the boarding points already available in the app.
  const radius = Math.min(press.metersPerPixel * TOUCH_RADIUS_PX, MAX_STOP_DISTANCE_M);
  return stops
    .map((stop) => ({ stop, distance: distanceM(press, stop) }))
    .filter(({ distance }) => distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .map(({ stop }) => stop);
}
