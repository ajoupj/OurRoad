import {
  BusRoutesSearchRequest,
  BusRoutesSearchResponse,
  LegacyTransitPlansResponse,
  NearbyStopsRequest,
  NearbyStopsResponse,
  RouteStopsParams,
  RouteStopsResponse,
  RouteVehiclePositionsQuery,
  RouteVehiclePositionsResponse,
  TransitArrivalsQuery,
  TransitArrivalsResponse,
  TransitJourneyRequest,
  TransitJourneysResponse,
  TransitPlanRequest,
  TransitPlansWireResponse,
  TransitStationArrivalsParams,
  TransitStationArrivalsQuery,
  TransitStationArrivalsResponse,
} from '@modu/contracts';
import {
  createGbisArrivalSource,
  createGbisNearbyStopSource,
  createGbisRouteSource,
  createMockArrivalSource,
  GBIS_NEARBY_RADIUS_M,
  isGbisStationId,
  isJinjuBusArea,
  isTagoRouteId,
  isTagoStationId,
  ROUTE_VEHICLES_UNAVAILABLE,
  tagoRouteArrivals,
  type ArrivalSource,
  type NearbyStopSource,
  type TagoTransitSource,
} from '@modu/nav-core/transit';
import type { ServerContext } from '../context.ts';
import { ProblemError } from '../platform/problem.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { legacyWalkRoute } from '../routing/legacy-response.ts';
import { createWalkPlanner, type WalkPlanner } from '../routing/plan-walk.ts';
import { rethrowPlanningError } from '../routing/route-errors.ts';
import { createTransitPlanService } from './plans.ts';
import { searchBusRoutes } from './route-search.ts';
import { createArrivalsService, type OpsAlert, type TransitSettings } from './arrivals-cache.ts';
import { createKakaoJourneySource, type TransitJourneySource } from './kakao-journeys.ts';
import { createTagoTransitSource } from './tago.ts';

export interface TransitDeps {
  source?: ArrivalSource | null;
  nearbyStopSource?: NearbyStopSource | null;
  gbisRoutes?: ReturnType<typeof createGbisRouteSource> | null;
  tago?: TagoTransitSource | null;
  settings?: Partial<TransitSettings>;
  now?: () => Date;
  alert?: OpsAlert;
  planner?: WalkPlanner;
  journeySource?: TransitJourneySource | null;
}

export interface TransitEnv {
  TRANSIT_PROVIDER?: 'mock' | 'gbis';
  TRANSIT_JOURNEY_PROVIDER?: 'off' | 'kakao';
  KAKAO_REST_API_KEY?: string;
  GBIS_BASE_URL?: string;
  GBIS_API_BASE_URL?: string;
  GBIS_SERVICE_KEY?: string;
  TAGO_SERVICE_KEY?: string;
  TRANSIT_CACHE_TTL_S?: number;
  TRANSIT_POLL_AFTER_S?: number;
  TRANSIT_POLL_AFTER_SLOW_S?: number;
  GBIS_DAILY_LIMIT?: number;
}

export function transitDepsFrom(env: TransitEnv): TransitDeps {
  const gbis =
    env.TRANSIT_PROVIDER === 'gbis' && env.GBIS_SERVICE_KEY
      ? {
          serviceKey: env.GBIS_SERVICE_KEY,
          ...(env.GBIS_API_BASE_URL ? { baseUrl: env.GBIS_API_BASE_URL } : {}),
        }
      : null;
  const source: ArrivalSource | null = gbis
    ? createGbisArrivalSource(gbis)
    : env.GBIS_BASE_URL
      ? createMockArrivalSource({ baseUrl: env.GBIS_BASE_URL })
      : null;
  const nearbyStopSource = gbis ? createGbisNearbyStopSource(gbis) : undefined;
  return {
    source,
    nearbyStopSource,
    gbisRoutes: gbis ? createGbisRouteSource({ ...gbis, nearbyStops: nearbyStopSource }) : null,
    tago: env.TAGO_SERVICE_KEY
      ? createTagoTransitSource({ serviceKey: env.TAGO_SERVICE_KEY })
      : null,
    journeySource:
      env.TRANSIT_JOURNEY_PROVIDER === 'kakao' && env.KAKAO_REST_API_KEY
        ? createKakaoJourneySource({ restKey: env.KAKAO_REST_API_KEY })
        : null,
    settings: {
      ...(env.TRANSIT_CACHE_TTL_S ? { ttlS: env.TRANSIT_CACHE_TTL_S } : {}),
      ...(env.TRANSIT_POLL_AFTER_S ? { pollAfterS: env.TRANSIT_POLL_AFTER_S } : {}),
      ...(env.TRANSIT_POLL_AFTER_SLOW_S ? { slowPollAfterS: env.TRANSIT_POLL_AFTER_SLOW_S } : {}),
      ...(env.GBIS_DAILY_LIMIT ? { dailyLimit: env.GBIS_DAILY_LIMIT } : {}),
    },
  };
}

export function registerTransitRoutes(
  ctx: Pick<ServerContext, 'app' | 'pool' | 'requireDevice' | 'rateLimit'>,
  deps: TransitDeps = {},
): void {
  const { app, pool, requireDevice, rateLimit } = ctx;
  const service = createArrivalsService({
    pool,
    source: deps.source ?? null,
    tago: deps.tago ?? null,
    allowUnlistedStation: deps.nearbyStopSource ? isGbisStationId : undefined,
    settings: { ttlS: 10, pollAfterS: 15, slowPollAfterS: 30, dailyLimit: 1000, ...deps.settings },
    now: deps.now,
    alert:
      deps.alert ?? ((event, fields) => app.log.warn({ event, ...fields }, 'transit ops alert')),
  });

  const planner = deps.planner ?? createWalkPlanner({ pool, now: deps.now });
  const plansService = createTransitPlanService({ pool, planner, now: deps.now });
  const sourceMode = deps.source?.mode === 'live' ? 'live' : 'mock';

  app.post(
    '/v1/transit/stops/nearby',
    {
      schema: { body: NearbyStopsRequest, response: { 200: NearbyStopsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-006'])],
    },
    async (req) => {
      const b = req.body as NearbyStopsRequest;
      const localStops = () => plansService.nearby(b.lat, b.lng, b.radius_m);
      const jinju = isJinjuBusArea(b.lat, b.lng);
      const nearby = jinju
        ? deps.tago?.nearbyStops
        : b.radius_m <= GBIS_NEARBY_RADIUS_M
          ? deps.nearbyStopSource
          : null;
      if (!nearby) return { items: await localStops() };

      let items: NearbyStopsResponse['items'];
      try {
        items = await nearby(b.lat, b.lng, b.radius_m);
      } catch {
        req.log.warn(
          { event: jinju ? 'tago_nearby_stops_unavailable' : 'gbis_nearby_stops_unavailable' },
          'using stored bus stops',
        );
        return { items: await localStops() };
      }
      if (!items.length || jinju) return { items };

      try {
        const { rows } = await pool.query<{ station_id: string; route_count: number }>(
          `select station_id, count(distinct route_id)::int as route_count
             from core.bus_route_station where station_id = any($1::text[]) group by station_id`,
          [items.map((stop) => stop.station_id)],
        );
        const routeCounts = new Map(rows.map((row) => [row.station_id, row.route_count]));
        return {
          items: items.map((stop) => ({
            ...stop,
            route_count: routeCounts.get(stop.station_id) ?? stop.route_count,
          })),
        };
      } catch {
        req.log.warn({ event: 'gbis_nearby_route_counts_unavailable' }, 'using GBIS bus stops');
        return { items };
      }
    },
  );

  app.post(
    '/v1/transit/routes/search',
    {
      schema: { body: BusRoutesSearchRequest, response: { 200: BusRoutesSearchResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-026'])],
    },
    async (req) => {
      const body = req.body as BusRoutesSearchRequest;
      const jinju = isJinjuBusArea(body.lat, body.lng);
      const routeSource = jinju ? deps.tago : deps.gbisRoutes;
      if (!jinju) {
        try {
          const items = await searchBusRoutes(pool, body);
          if (items.length || !routeSource) return { items };
        } catch (error) {
          if (!routeSource) throw error;
          req.log.warn({ event: 'stored_bus_route_search_unavailable' }, 'trying GBIS');
        }
      }
      if (!routeSource) throw new ProblemError('upstream-unavailable');
      try {
        return { items: await routeSource.searchRoutes(body) };
      } catch {
        req.log.warn({
          event: jinju ? 'tago_route_search_unavailable' : 'gbis_route_search_unavailable',
        });
        throw new ProblemError('upstream-unavailable');
      }
    },
  );

  app.post(
    '/v1/transit/plans',
    {
      schema: { body: TransitPlanRequest, response: { 200: TransitPlansWireResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-007'])],
    },
    async (req) => {
      try {
        const body = req.body as TransitPlanRequest;
        const out = await plansService.plans(body, req.id);
        req.log.info(
          { event: 'transit_plans', plans: out.plans.length, no_plan_reason: out.no_plan_reason },
          'transit plans',
        );
        const response = { ...out, source_mode: sourceMode };
        if (body.level !== undefined) return response;
        return LegacyTransitPlansResponse.parse({
          ...response,
          plans: out.plans.map((plan) => ({
            ...plan,
            access_walk: plan.access_walk && legacyWalkRoute(plan.access_walk),
            egress_walk: plan.egress_walk && legacyWalkRoute(plan.egress_walk),
            transfer: plan.transfer && {
              ...plan.transfer,
              walk: plan.transfer.walk && legacyWalkRoute(plan.transfer.walk),
            },
          })),
        });
      } catch (err) {
        rethrowPlanningError(err, req.log);
      }
    },
  );

  app.get(
    '/v1/transit/routes/:routeId/stops',
    {
      schema: { params: RouteStopsParams, response: { 200: RouteStopsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-009'])],
    },
    async (req) => {
      const { routeId } = req.params as { routeId: string };
      const tagoRoute = isTagoRouteId(routeId);
      const routeSource = tagoRoute ? deps.tago : isGbisStationId(routeId) ? deps.gbisRoutes : null;
      if (!tagoRoute) {
        try {
          const out = await plansService.routeStops(routeId);
          if (out) return out;
        } catch (error) {
          if (!routeSource) throw error;
          req.log.warn({ event: 'stored_bus_route_stops_unavailable' }, 'trying GBIS');
        }
      }
      if (!routeSource) throw new ProblemError(tagoRoute ? 'upstream-unavailable' : 'not-found');
      let out: RouteStopsResponse | null;
      try {
        out = await routeSource.fetchRouteStops(routeId);
      } catch {
        req.log.warn({
          event: tagoRoute ? 'tago_route_stops_unavailable' : 'gbis_route_stops_unavailable',
        });
        throw new ProblemError('upstream-unavailable');
      }
      if (!out) throw new ProblemError('not-found');
      return out;
    },
  );

  app.get(
    '/v1/transit/routes/:routeId/vehicles',
    {
      schema: {
        params: RouteStopsParams,
        querystring: RouteVehiclePositionsQuery,
        response: { 200: RouteVehiclePositionsResponse },
      },
      onRequest: [requireDevice, rateLimit(LIMITS['API-029'])],
    },
    async (req) => {
      const { routeId } = req.params as { routeId: string };
      if (!deps.tago || !isTagoRouteId(routeId)) return ROUTE_VEHICLES_UNAVAILABLE;
      const { route_no: routeNo } = req.query as { route_no?: string };
      return deps.tago.fetchRouteVehiclePositions(routeId, routeNo);
    },
  );

  app.get(
    '/v1/transit/arrivals',
    {
      schema: { querystring: TransitArrivalsQuery, response: { 200: TransitArrivalsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-008'])],
    },
    async (req) => {
      const q = req.query as TransitArrivalsQuery;
      if (isTagoStationId(q.station_id)) {
        return tagoRouteArrivals(await service.getStation(q.station_id), q.route_id);
      }
      const out = await service.get({
        stationId: q.station_id,
        routeId: q.route_id,
        staOrder: q.sta_order,
      });
      return { ...out, source_mode: sourceMode };
    },
  );

  app.post(
    '/v1/transit/journeys',
    {
      schema: { body: TransitJourneyRequest, response: { 200: TransitJourneysResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-025'])],
    },
    async (req): Promise<TransitJourneysResponse> => {
      const body = req.body as TransitJourneyRequest;
      return deps.journeySource?.(body) ?? { status: 'unavailable', journeys: [] };
    },
  );

  app.get(
    '/v1/transit/stops/:stationId/arrivals',
    {
      schema: {
        params: TransitStationArrivalsParams,
        querystring: TransitStationArrivalsQuery,
        response: { 200: TransitStationArrivalsResponse },
      },
      onRequest: [requireDevice, rateLimit(LIMITS['API-027'])],
    },
    async (req) => {
      const { stationId } = req.params as { stationId: string };
      const result = await service.getStation(stationId);
      const { vehicle_types: vehicleTypes } = req.query as { vehicle_types?: '1' };
      if (vehicleTypes === '1' || result.status !== 'live') return result;
      // Legacy clients use one row per route and reject vehicle metadata.
      const routes = new Set<string>();
      return {
        ...result,
        items: result.items.flatMap(({ route_id, route_no, direction, eta_seconds }) => {
          if (routes.has(route_id)) return [];
          routes.add(route_id);
          return [{ route_id, route_no, direction, eta_seconds }];
        }),
      };
    },
  );
}
