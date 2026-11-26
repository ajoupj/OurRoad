import {
  BusRoutesSearchResponse,
  NearbyStopsResponse,
  RouteStopsResponse,
  RouteVehiclePositionsResponse,
  TransitArrivalsResponse,
  TransitJourneysResponse,
  TransitPlansResponse,
  TransitStationArrivalsResponse,
  type TransitJourneyRequest,
  type TransitPlanRequest,
} from '@modu/contracts';
import { api, type ApiClient } from '../../api/client.ts';
import {
  directRouteVehicleHint,
  fetchDirectNearbyStops,
  fetchDirectRouteArrivals,
  fetchDirectRouteStops,
  fetchDirectRouteVehiclePositions,
  fetchDirectRouteVehicleShapes,
  fetchDirectStationArrivals,
  searchDirectBusRoutes,
} from '../../api/direct-transit.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import {
  CompatibleTransitPlansResponse,
  legacyRouteBody,
  postWithLegacySupport,
} from '../routes/compatibility.ts';
import { DEFAULT_ROUTE_LEVEL } from '../routes/level.ts';
import { calculateDirectBusPlans } from './direct-plans.ts';

export async function fetchTransitPlans(
  body: Partial<TransitPlanRequest>,
  client: ApiClient = api,
): Promise<TransitPlansResponse> {
  const request = { ...body, level: body.level ?? DEFAULT_ROUTE_LEVEL };
  if (usesDirectNativeApi && client === api) return calculateDirectBusPlans(request);
  const legacy = legacyRouteBody(request);
  return postWithLegacySupport(
    client,
    '/v1/transit/plans',
    request,
    legacy === null ? TransitPlansResponse : CompatibleTransitPlansResponse,
    legacy,
  );
}

export const fetchArrivals = (
  stationId: string,
  routeId: string,
  client: ApiClient = api,
  stopOrder?: number,
) => {
  if (usesDirectNativeApi && client === api)
    return fetchDirectRouteArrivals(stationId, routeId, stopOrder);
  const params = new URLSearchParams({ station_id: stationId, route_id: routeId });
  if (stopOrder !== undefined) params.set('sta_order', String(stopOrder));
  return client.get(`/v1/transit/arrivals?${params}`, TransitArrivalsResponse);
};

export const fetchStationArrivals = (stationId: string, signal?: AbortSignal) =>
  usesDirectNativeApi
    ? fetchDirectStationArrivals(stationId, signal)
    : api.get(
        `/v1/transit/stops/${encodeURIComponent(stationId)}/arrivals?vehicle_types=1`,
        TransitStationArrivalsResponse,
        signal,
      );

export const fetchNearbyStops = (
  point: { lat: number; lng: number },
  radiusM: number,
  client: ApiClient = api,
  signal?: AbortSignal,
) =>
  usesDirectNativeApi && client === api
    ? fetchDirectNearbyStops(point, radiusM, signal)
    : client.post(
        '/v1/transit/stops/nearby',
        { lat: point.lat, lng: point.lng, radius_m: radiusM },
        NearbyStopsResponse,
        signal,
      );

const NEARBY_ROUTE_RADIUS_M = 600;

export const searchNearbyBusRoutes = (
  center: { lat: number; lng: number },
  query: string,
  signal?: AbortSignal,
) =>
  usesDirectNativeApi
    ? searchDirectBusRoutes(center, query, NEARBY_ROUTE_RADIUS_M, signal)
    : api.post(
        '/v1/transit/routes/search',
        { lat: center.lat, lng: center.lng, query, radius_m: NEARBY_ROUTE_RADIUS_M },
        BusRoutesSearchResponse,
        signal,
      );

export const fetchRouteStops = (routeId: string, client: ApiClient = api, signal?: AbortSignal) =>
  usesDirectNativeApi && client === api
    ? fetchDirectRouteStops(routeId, signal)
    : client.get(
        `/v1/transit/routes/${encodeURIComponent(routeId)}/stops`,
        RouteStopsResponse,
        signal,
      );

export const fetchRouteVehiclePositions = (
  routeId: string,
  signal?: AbortSignal,
  routeNumber?: string,
) => {
  if (usesDirectNativeApi) return fetchDirectRouteVehiclePositions(routeId, signal, routeNumber);
  const query = routeNumber ? `?${new URLSearchParams({ route_no: routeNumber })}` : '';
  return api.get(
    `/v1/transit/routes/${encodeURIComponent(routeId)}/vehicles${query}`,
    RouteVehiclePositionsResponse,
    signal,
  );
};

type VehicleObservation = RouteVehiclePositionsResponse['vehicles'][number];

export const routeVehicleHint = (observation: VehicleObservation) =>
  usesDirectNativeApi ? directRouteVehicleHint(observation) : undefined;

export const fetchRouteVehicleShapes = (
  routeId: string,
  signal?: AbortSignal,
  routeNumber?: string,
  observations?: readonly VehicleObservation[],
) =>
  usesDirectNativeApi
    ? fetchDirectRouteVehicleShapes(routeId, signal, routeNumber, observations)
    : Promise.resolve([]);

export const fetchTransitJourneys = async (
  body: TransitJourneyRequest,
  signal?: AbortSignal,
): Promise<TransitJourneysResponse> =>
  usesDirectNativeApi
    ? { status: 'unavailable', journeys: [] }
    : api.post('/v1/transit/journeys', body, TransitJourneysResponse, signal);
