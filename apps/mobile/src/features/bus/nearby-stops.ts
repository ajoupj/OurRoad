import { correctedBusStopPosition, localFrame } from '@modu/nav-core';
import { nearbyJinjuStops } from '@modu/nav-core/transit';
import { api, ApiError, type ApiClient } from '../../api/client.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import {
  BUS_STOP_RADIUS_M,
  isBoardingStop,
  nearbyStoredBusStops,
  storedRouteNumbers,
  type NearbyBusStop,
} from '../offline/bus-stops.ts';
import { withOfflineFallback } from '../offline/fallback.ts';
import { nearbyOfflineFacilities } from '../offline/facilities.ts';
import { fetchNearbyStops } from './api.ts';

type NearbyBusBoard = { items: NearbyBusStop[]; offline: boolean };

export function fetchNearbyBusBoard(
  center: { lat: number; lng: number },
  client: ApiClient = api,
  signal?: AbortSignal,
): Promise<NearbyBusBoard> {
  const allowOffline = client === api;
  const local = (): NearbyBusBoard => {
    if (usesDirectNativeApi) {
      const jinju = nearbyJinjuStops(center.lat, center.lng, BUS_STOP_RADIUS_M);
      if (jinju.length > 0) return { items: jinju, offline: true };
    }
    const stops = nearbyStoredBusStops(center);
    if (stops.length > 0) return { items: stops, offline: true };
    const { items } = nearbyOfflineFacilities({
      center: { type: 'Point', coordinates: [center.lng, center.lat] },
      radius_m: BUS_STOP_RADIUS_M,
      interests: ['BUS_STOP'],
      constraints: [],
      level: 'GENERAL',
    });
    return {
      items: items.slice(0, 20).map((stop) => ({
        station_id: stop.facility_id,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        mobile_no: null,
        distance_m: stop.distance_m,
        route_count: 0,
      })),
      offline: true,
    };
  };

  return withOfflineFallback(
    async () => {
      try {
        const { items } = await fetchNearbyStops(center, BUS_STOP_RADIUS_M, client, signal);
        const frame = localFrame(center);
        const boardingStops = items
          .filter((stop) => isBoardingStop(stop.name))
          .map((stop): NearbyBusStop => {
            const { station_id, mobile_no, lat, lng } = stop;
            const position = correctedBusStopPosition(station_id, mobile_no, lat, lng);
            const routeNumbers = storedRouteNumbers(station_id);
            if (!position) return routeNumbers ? { ...stop, routeNumbers } : stop;
            const { x, y } = frame.toXY(position);
            return {
              ...stop,
              ...position,
              distance_m: Math.round(Math.hypot(x, y)),
              ...(routeNumbers ? { routeNumbers } : null),
            };
          })
          .filter((stop) => stop.distance_m <= BUS_STOP_RADIUS_M)
          .sort((a, b) => a.distance_m - b.distance_m);
        if (allowOffline && boardingStops.length === 0) return local();
        return { items: boardingStops, offline: false };
      } catch (error) {
        if (allowOffline && error instanceof ApiError && error.status === 404) return local();
        throw error;
      }
    },
    local,
    allowOffline,
    signal,
  );
}
