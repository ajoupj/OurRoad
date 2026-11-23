import type { NearbyStopsResponse } from '@modu/contracts';
import { correctedBusStopPosition, localFrame } from '@modu/nav-core';
import type { LatLng } from '@modu/ui/map';
import pack from '../../../assets/offline/suwon-gbis-bus-stops.json';

type StoredStop = readonly [
  id: string,
  name: string,
  lat: number,
  lng: number,
  mobileNo: string | null,
  lines: readonly string[],
];

export type NearbyBusStop = NearbyStopsResponse['items'][number] & {
  routeNumbers?: readonly string[];
};

export const BUS_STOP_RADIUS_M = 300;
export const STORED_BUS_FETCH_DATE = pack.fetched;

const rows = pack.rows as unknown as readonly StoredStop[];
const byId = new Map(rows.map((row) => [row[0], row]));

export function storedRouteNumbers(stationId: string): readonly string[] | undefined {
  return byId.get(stationId)?.[5];
}

export function isBoardingStop(name: string): boolean {
  return !name.trimEnd().endsWith('(미정차)');
}

export function nearbyStoredBusStops(center: LatLng): NearbyBusStop[] {
  const frame = localFrame(center);
  const nearby: { item: NearbyBusStop; distance: number }[] = [];
  for (const [station_id, name, lat, lng, mobile_no, routeNumbers] of rows) {
    if (!isBoardingStop(name)) continue;
    const position = correctedBusStopPosition(station_id, mobile_no, lat, lng) ?? { lat, lng };
    const { x, y } = frame.toXY(position);
    const distance = Math.hypot(x, y);
    if (distance > BUS_STOP_RADIUS_M) continue;
    nearby.push({
      distance,
      item: {
        station_id,
        name,
        ...position,
        mobile_no,
        distance_m: Math.round(distance),
        route_count: routeNumbers.length,
        routeNumbers,
      },
    });
  }
  return nearby
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 20)
    .map(({ item }) => item);
}
