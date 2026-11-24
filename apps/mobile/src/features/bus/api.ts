import {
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
  CompatibleTransitPlansResponse,
  legacyRouteBody,
  postWithLegacySupport,
} from '../routes/compatibility.ts';
import { DEFAULT_ROUTE_LEVEL } from '../routes/level.ts';

export function fetchTransitPlans(
  body: Partial<TransitPlanRequest>,
  client: ApiClient = api,
): Promise<TransitPlansResponse> {
  const request = { ...body, level: body.level ?? DEFAULT_ROUTE_LEVEL };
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
  const params = new URLSearchParams({ station_id: stationId, route_id: routeId });
  if (stopOrder !== undefined) params.set('sta_order', String(stopOrder));
  return client.get(`/v1/transit/arrivals?${params}`, TransitArrivalsResponse);
};

export const fetchStationArrivals = (stationId: string, signal?: AbortSignal) =>
  api.get(
    `/v1/transit/stops/${encodeURIComponent(stationId)}/arrivals?vehicle_types=1`,
    TransitStationArrivalsResponse,
    signal,
  );

export const fetchRouteStops = (routeId: string, client: ApiClient = api, signal?: AbortSignal) =>
  client.get(`/v1/transit/routes/${encodeURIComponent(routeId)}/stops`, RouteStopsResponse, signal);

export const fetchRouteVehiclePositions = (
  routeId: string,
  signal?: AbortSignal,
  routeNumber?: string,
) => {
  const query = routeNumber ? `?${new URLSearchParams({ route_no: routeNumber })}` : '';
  return api.get(
    `/v1/transit/routes/${encodeURIComponent(routeId)}/vehicles${query}`,
    RouteVehiclePositionsResponse,
    signal,
  );
};

export const fetchTransitJourneys = (body: TransitJourneyRequest, signal?: AbortSignal) =>
  api.post('/v1/transit/journeys', body, TransitJourneysResponse, signal);
