import {
  TransitPlanRequest,
  type RouteStopsResponse,
  type TransitPlan,
  type TransitPlansResponse,
  type WalkRoute,
} from '@modu/contracts';
import {
  directCandidates,
  dropDetours,
  isJinjuBusArea,
  transferCandidates,
  type StopCandidate,
} from '@modu/nav-core/transit';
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
const TRANSFER_CANDIDATE_LIMIT = 3;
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
  const destinationIds = nearDestination.map(({ id }) => id);
  // Prioritize direct service, then give both ends room in the same provider request budget.
  const rankedIds = new Set(originIds.filter((id) => destinationIds.includes(id)));
  for (let i = 0; i < Math.max(originIds.length, destinationIds.length); i++) {
    const from = originIds[i];
    const to = destinationIds[i];
    if (from) rankedIds.add(from);
    if (to) rankedIds.add(to);
  }
  const routeIds = [...rankedIds].slice(0, ROUTE_LIMIT);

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
  const starts = boards.map(stop);
  const ends = alights.map(stop);
  const direct = directCandidates(starts, ends, routes).slice(0, max_plans * 2);
  const transfers = transferCandidates(starts, ends, routes, { limit: TRANSFER_CANDIDATE_LIMIT });
  const candidates = [
    ...direct.map((first) => ({ first, second: null, transfer_m: 0 })),
    ...transfers,
  ];
  if (candidates.length === 0) {
    if (providerError) throw providerError;
    return emptyPlans('NO_DIRECT_ROUTE');
  }

  // A null leg means the user is at the stop. Undefined means the walk was unrouteable.
  const walks = new Map<string, WalkRoute | null | undefined>();
  const walk = async (
    from: Coord,
    to: Coord,
    betweenPlatforms = false,
  ): Promise<WalkRoute | null | undefined> => {
    const distance = distanceM(from, to);
    if (
      !betweenPlatforms &&
      (distance === 0 ||
        (distance < AT_STOP_M &&
          walkOptions.constraints.length === 0 &&
          walkOptions.min_width_m === undefined &&
          walkOptions.level !== 'ADVANCED' &&
          (from.accuracy_m ?? 0) <= 50))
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

  type Scored = { plan: TransitPlan; _total: number };
  const directPlans: Scored[] = [];
  const transferPlans: Scored[] = [];
  for (const { first, second, transfer_m } of candidates) {
    assertActive(signal);
    const between =
      second && first.alight.station_id !== second.board.station_id
        ? await walk(first.alight, second.board, true)
        : null;
    if (between === undefined) continue;
    const access = await walk(origin, first.board);
    if (access === undefined) continue;
    const egress = await walk(second?.alight ?? first.alight, destination);
    if (egress === undefined) continue;
    const firstId = `tp_${first.route_id}_${first.board.seq}_${first.alight.seq}`;
    const plan: TransitPlan = {
      plan_id: second
        ? `${firstId}__${second.route_id}_${second.board.seq}_${second.alight.seq}`
        : firstId,
      route_id: first.route_id,
      route_no: first.route_no,
      direction_name: first.direction_name,
      board_station: first.board,
      alight_station: first.alight,
      stops_count: first.stops_count,
      est_ride_min: first.est_ride_min,
      access_walk: access,
      access_status: null,
      egress_walk: egress,
      egress_status: null,
      low_floor_hint: 'UNKNOWN',
      note_key: 'transit.estimate_only',
      transfer: second && {
        route_id: second.route_id,
        route_no: second.route_no,
        direction_name: second.direction_name,
        board_station: second.board,
        alight_station: second.alight,
        stops_count: second.stops_count,
        est_ride_min: second.est_ride_min,
        walk: between,
        walk_m: transfer_m,
      },
    };
    const minutes =
      first.est_ride_min +
      (second?.est_ride_min ?? 0) +
      ((access?.duration_s ?? 0) + (between?.duration_s ?? 0) + (egress?.duration_s ?? 0)) / 60;
    (second ? transferPlans : directPlans).push({ plan, _total: minutes });
  }
  assertActive(signal);
  if (directPlans.length === 0 && transferPlans.length === 0) {
    if (providerError) throw providerError;
    return emptyPlans('ACCESS_ALL_VIOLATE');
  }
  const rank = (a: Scored, b: Scored) => a._total - b._total;
  const keptTransfers = dropDetours(directPlans, transferPlans).sort(rank);
  const plans = [
    ...directPlans.sort(rank).slice(0, max_plans),
    ...keptTransfers.slice(0, directPlans.length ? 2 : max_plans),
  ].map(({ plan }) => plan);
  return { ...emptyPlans(null), plans };
}
