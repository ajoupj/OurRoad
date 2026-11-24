import {
  EnvTilesMetaResponse,
  FACILITY_NEARBY_RADIUS,
  FacilitiesNearbyResponse,
  NearbyStopsResponse,
  type FacilitiesNearbyRequestInput,
} from '@modu/contracts';
import { correctedBusStopPosition, isJinjuPoint, localFrame } from '@modu/nav-core';
import { api, ApiError, apiBaseUrl, type ApiClient } from '../../api/client.ts';
import {
  BUS_STOP_RADIUS_M,
  isBoardingStop,
  nearbyStoredBusStops,
  storedRouteNumbers,
  type NearbyBusStop,
} from '../offline/bus-stops.ts';
import { isOffline, withOfflineFallback } from '../offline/fallback.ts';
import { nearbyOfflineFacilities } from '../offline/facilities.ts';
import { postWithLegacySupport } from '../routes/compatibility.ts';

export const MAX_FACILITY_LOCATION_ERROR_M = FACILITY_NEARBY_RADIUS.default;

export const isFacilityOutsideArea = (error: unknown): boolean =>
  error instanceof ApiError && error.detail === 'center-outside-service-area';

export async function fetchEnvMeta(): Promise<EnvTilesMetaResponse> {
  if (await isOffline()) throw new ApiError(0, 'network');
  const res = await fetch(`${apiBaseUrl()}/v1/env-tiles/meta`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new ApiError(res.status, 'env-meta');
  return EnvTilesMetaResponse.parse(await res.json());
}

export const fetchNearbyStops = (
  p: { lat: number; lng: number },
  client: ApiClient = api,
  signal?: AbortSignal,
) =>
  client.post(
    '/v1/transit/stops/nearby',
    { lat: p.lat, lng: p.lng, radius_m: BUS_STOP_RADIUS_M },
    NearbyStopsResponse,
    signal,
  );

type NearbyBusBoard = { items: NearbyBusStop[]; offline: boolean };

export function fetchNearbyBusBoard(
  center: { lat: number; lng: number },
  client: ApiClient = api,
  signal?: AbortSignal,
): Promise<NearbyBusBoard> {
  const allowOffline = client === api;
  const local = (): NearbyBusBoard => {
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
        const { items } = await fetchNearbyStops(center, client, signal);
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

export function fetchNearbyFacilities(
  body: FacilitiesNearbyRequestInput,
  client: ApiClient = api,
  signal?: AbortSignal,
) {
  const [lng, lat] = body.center.coordinates;
  if (client === api && isJinjuPoint({ lng, lat })) {
    if (signal?.aborted) return Promise.reject(new ApiError(0, 'aborted'));
    return Promise.resolve(nearbyOfflineFacilities(body));
  }
  const { level: _level, ...legacy } = body;
  if (legacy.radius_m !== undefined) legacy.radius_m = Math.min(legacy.radius_m, 500);
  return withOfflineFallback(
    () =>
      postWithLegacySupport(
        client,
        '/v1/facilities/nearby',
        body,
        FacilitiesNearbyResponse,
        legacy,
        signal,
      ),
    () => nearbyOfflineFacilities(body),
    client === api,
    signal,
  );
}
