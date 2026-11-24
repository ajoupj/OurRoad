import {
  TransitPlanRequest,
  type RouteStopsResponse,
  type TransitPlan,
  type TransitPlansResponse,
  type WalkRoute,
} from '@modu/contracts';
import { directCandidates, isJinjuBusArea, type StopCandidate } from '@modu/nav-core/transit';
import { ApiError } from '../../api/client.ts';
import {
  fetchDirectNearbyStops,
  fetchDirectRouteStops,
  searchDirectBusRoutes,
} from '../../api/direct-transit.ts';
import { distanceM } from '../map/geo.ts';
import { containsOfflinePoint } from '../offline/pack.ts';
import { OFFLINE_POLICY_VERSION } from '../offline/solver.ts';
import { loadOfflineWalkingGraph } from '../offline/walking-source.ts';
import { calculateWalkRoutes, type Coord } from '../routes/request.ts';

const STOP_RADIUS_M = 500;
const ROUTE_LIMIT = 6;
const ROUTE_CONCURRENCY = 2;
const AT_STOP_M = 10;

function assertActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new ApiError(0, 'aborted');
}

function emptyPlans(reason: TransitPlansResponse['no_plan_reason']): TransitPlansResponse {
  return {
    policy_version: OFFLINE_POLICY_VERSION,
    source_mode: 'live',
    plans: [],
    no_plan_reason: reason,
    demo_network: false,
  };
}

export async function calculateDirectBusPlans(
  body: unknown,
  signal?: AbortSignal,
): Promise<TransitPlansResponse> {
  assertActive(signal);
  const parsed = TransitPlanRequest.safeParse(body);
  if (!parsed.success) throw new ApiError(400, 'invalid-transit-plan');
  const { origin, destination, max_plans, ...walkOptions } = parsed.data;
  if (isJinjuBusArea(origin.lat, origin.lng) !== isJinjuBusArea(destination.lat, destination.lng)) {
    return emptyPlans('OUT_OF_SERVICE_AREA');
  }
  const graph = await loadOfflineWalkingGraph(origin);
  assertActive(signal);
  if (!containsOfflinePoint(graph, origin) || !containsOfflinePoint(graph, destination)) {
    return emptyPlans('OUT_OF_SERVICE_AREA');
  }

  const [{ items: boards }, { items: alights }, { items: nearOrigin }, { items: nearDestination }] =
    await Promise.all([
      fetchDirectNearbyStops(origin, STOP_RADIUS_M, signal),
      fetchDirectNearbyStops(destination, STOP_RADIUS_M, signal),
      searchDirectBusRoutes(origin, '', STOP_RADIUS_M, signal),
      searchDirectBusRoutes(destination, '', STOP_RADIUS_M, signal),
    ]);
  assertActive(signal);
  if (boards.length === 0 || alights.length === 0) return emptyPlans('NO_DIRECT_ROUTE');
  const originIds = nearOrigin.map(({ id }) => id);
  const destinationIds = new Set(nearDestination.map(({ id }) => id));
  const matchingIds = originIds.filter((id) => destinationIds.has(id));
  // The closest stops of one endpoint can omit a route present at a slightly farther stop.
  const routeIds = [...new Set([...matchingIds, ...originIds, ...destinationIds])].slice(
    0,
    ROUTE_LIMIT,
  );

  const routes: RouteStopsResponse[] = [];
  let providerError: ApiError | undefined;
  for (let i = 0; i < routeIds.length; i += ROUTE_CONCURRENCY) {
    assertActive(signal);
    const batch = routeIds.slice(i, i + ROUTE_CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map(async (id) => {
        const route = await fetchDirectRouteStops(id, signal);
        if (route.route_id !== id) throw new ApiError(502, 'upstream-route-mismatch');
        return route;
      }),
    );
    for (const result of results) {
      if (result.status === 'fulfilled') routes.push(result.value);
      else if (!(result.reason instanceof ApiError) || result.reason.status !== 404) {
        providerError ??=
          result.reason instanceof ApiError
            ? result.reason
            : new ApiError(502, 'upstream-unavailable');
      }
    }
  }
  assertActive(signal);
  const stop = ({ station_id, name, lat, lng, distance_m }: StopCandidate): StopCandidate => ({
    station_id,
    name,
    lat,
    lng,
    distance_m: Math.round(distance_m),
  });
  const candidates = directCandidates(boards.map(stop), alights.map(stop), routes).slice(
    0,
    max_plans * 2,
  );
  if (candidates.length === 0) {
    if (providerError) throw providerError;
    return emptyPlans('NO_DIRECT_ROUTE');
  }

  // A null leg means the user is at the stop. Undefined means the walk was unrouteable.
  const walks = new Map<string, WalkRoute | null | undefined>();
  const walk = async (from: Coord, to: Coord): Promise<WalkRoute | null | undefined> => {
    const distance = distanceM(from, to);
    if (
      distance === 0 ||
      (distance < AT_STOP_M &&
        walkOptions.constraints.length === 0 &&
        walkOptions.min_width_m === undefined &&
        walkOptions.level !== 'ADVANCED' &&
        (from.accuracy_m ?? 0) <= 50)
    ) {
      return null;
    }
    const key = `${from.lat},${from.lng}>${to.lat},${to.lng}:${from.accuracy_m ?? ''}`;
    if (!walks.has(key)) {
      const response = await calculateWalkRoutes(
        {
          ...walkOptions,
          origin: {
            lat: from.lat,
            lng: from.lng,
            ...(from.accuracy_m === undefined ? {} : { accuracy_m: from.accuracy_m }),
          },
          destination: { lat: to.lat, lng: to.lng },
          max_alternatives: 1,
        },
        signal,
      );
      const best = response.routes[0];
      walks.set(
        key,
        best &&
          best.distance_m > 0 &&
          best.status !== 'CONDITIONS_NOT_MET' &&
          !response.conditions_relaxed
          ? best
          : undefined,
      );
    }
    return walks.get(key);
  };

  const plans: TransitPlan[] = [];
  for (const candidate of candidates) {
    assertActive(signal);
    const access = await walk(origin, candidate.board);
    if (access === undefined) continue;
    const egress = await walk(candidate.alight, destination);
    if (egress === undefined) continue;
    plans.push({
      plan_id: `tp_${candidate.route_id}_${candidate.board.seq}_${candidate.alight.seq}`,
      route_id: candidate.route_id,
      route_no: candidate.route_no,
      direction_name: candidate.direction_name,
      board_station: candidate.board,
      alight_station: candidate.alight,
      stops_count: candidate.stops_count,
      est_ride_min: candidate.est_ride_min,
      access_walk: access,
      access_status: null,
      egress_walk: egress,
      egress_status: null,
      low_floor_hint: 'UNKNOWN',
      note_key: 'transit.estimate_only',
      transfer: null,
    });
  }
  assertActive(signal);
  if (plans.length === 0) {
    if (providerError) throw providerError;
    return emptyPlans('ACCESS_ALL_VIOLATE');
  }
  const tripSeconds = (plan: TransitPlan) =>
    plan.est_ride_min * 60 +
    (plan.access_walk?.duration_s ?? 0) +
    (plan.egress_walk?.duration_s ?? 0);
  plans.sort((a, b) => tripSeconds(a) - tripSeconds(b));
  return { ...emptyPlans(null), plans: plans.slice(0, max_plans) };
}
