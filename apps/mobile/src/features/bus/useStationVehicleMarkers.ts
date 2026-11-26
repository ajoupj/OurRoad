import type { TransitStationArrival } from '@modu/contracts';
import { isTagoRouteId } from '@modu/nav-core/transit';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { searchNearbyBusRoutes } from './api.ts';
import { lowFloorEta } from './arrival-estimate.ts';
import { mapVehicle, type MapVehicle } from './map-vehicle.ts';
import { useRouteVehiclePositions } from './useRouteVehiclePositions.ts';
import type { VehicleArrivalHint, VehicleMotionPosition } from './vehicle-motion.ts';

const ROUTE_LIMIT = 3;
const ROUTE_MISSING_GRACE_MS = 120_000;
const GPS_RECENCY_MS = 90_000;
const JINJU_VEHICLE_SCOPE = 'jinju-stations';
const EMPTY_MARKERS: MapVehicle[] = [];
type TrackedRoute = { id: string; number: string; missedAt?: number };
const EMPTY_ROUTES: TrackedRoute[] = [];

// TAGO IDs for either direction request the same citywide position feed by bus number.
// A municipal route ID requests just its own service variant.
const feedKey = (route: TrackedRoute) =>
  route.id.startsWith('JJB-local-') ? route.id : route.number;

function selectRoutes(
  candidates: readonly TrackedRoute[],
  previous: readonly TrackedRoute[],
  options?: { releaseMissing?: boolean; now?: number; hasRecentGps?: (id: string) => boolean },
): TrackedRoute[] {
  const now = options?.now ?? Date.now();
  const available = new Map<string, TrackedRoute>();
  const priorIds = new Set(previous.map(({ id }) => id));
  for (const route of candidates) {
    const key = feedKey(route);
    if (!available.has(key) || priorIds.has(route.id)) available.set(key, route);
  }
  const picked: TrackedRoute[] = [];
  const protectedRoutes: TrackedRoute[] = [];
  const missing: TrackedRoute[] = [];
  for (const route of previous) {
    const key = feedKey(route);
    const latest = available.get(key);
    if (latest) {
      picked.push(latest);
      available.delete(key);
    } else if (!options?.releaseMissing) {
      const missedAt = route.missedAt ?? now;
      const held = route.missedAt === undefined ? { ...route, missedAt } : route;
      const withinGrace = now - missedAt < ROUTE_MISSING_GRACE_MS;
      const keepPolling = withinGrace && options?.hasRecentGps?.(route.id);
      (keepPolling ? protectedRoutes : missing).push(held);
    }
  }
  return [...picked, ...protectedRoutes, ...available.values(), ...missing].slice(0, ROUTE_LIMIT);
}

export function useStationVehicleMarkers({
  stationId,
  stationPoint,
  active,
  arrivals,
  boardReady,
  currentArrivals,
  arrivalFetchedAt,
  lowFloorOnly,
}: {
  stationId: string | null | undefined;
  stationPoint?: { id: string; lat: number; lng: number } | null;
  active: boolean;
  arrivals: readonly TransitStationArrival[];
  boardReady: boolean;
  currentArrivals: readonly TransitStationArrival[];
  arrivalFetchedAt: string | null;
  lowFloorOnly: boolean;
}): MapVehicle[] {
  const station = active ? (stationId ?? null) : null;
  const hasBoard = boardReady || arrivals.length > 0;
  const etaRoutes = useMemo(
    () =>
      arrivals
        .filter(
          (row) => isTagoRouteId(row.route_id) && (!lowFloorOnly || lowFloorEta(row) !== null),
        )
        .map((row) => ({ id: row.route_id, number: row.route_no })),
    [arrivals, lowFloorOnly],
  );
  const [nearby, setNearby] = useState<{ station: string; routes: TrackedRoute[] }>();
  const lookupStation =
    station && stationPoint?.id === station && boardReady && !etaRoutes.length ? station : null;
  const candidates = lookupStation && nearby?.station === lookupStation ? nearby.routes : etaRoutes;
  const [selection, setSelection] = useState(() => ({
    station,
    boardStation: hasBoard ? station : null,
    lowFloorOnly,
    candidates,
    hasBoard,
    routes: station ? selectRoutes(candidates, EMPTY_ROUTES) : EMPTY_ROUTES,
  }));
  const routes = selection.routes;
  const requests = useMemo(() => routes.map(({ id, number }) => ({ id, number })), [routes]);
  const arrivalHints = useMemo(() => {
    const hints = new Map<string, VehicleArrivalHint>();
    const conflicting = new Set<string>();
    const fetchedAt = arrivalFetchedAt ? Date.parse(arrivalFetchedAt) : NaN;
    if (!stationId || !Number.isFinite(fetchedAt)) return hints;
    for (const row of currentArrivals) {
      if (
        row.eta_precision !== 'seconds' ||
        !Number.isFinite(row.eta_seconds) ||
        conflicting.has(row.route_id)
      )
        continue;
      const prior = hints.get(row.route_id);
      if (prior && prior.etaSeconds !== row.eta_seconds) {
        conflicting.add(row.route_id);
        hints.delete(row.route_id);
      } else hints.set(row.route_id, { stationId, fetchedAt, etaSeconds: row.eta_seconds });
    }
    return hints;
  }, [stationId, currentArrivals, arrivalFetchedAt]);

  // Positions belong to a route, regardless of which Jinju station supplied its ETA.
  const { snapshots } = useRouteVehiclePositions(requests, active ? JINJU_VEHICLE_SCOPE : null, {
    loadGeometry: true,
    retainRemovedTracks: true,
    arrivalHints,
  });
  const sameFilter = selection.lowFloorOnly === lowFloorOnly;
  if (
    selection.station !== station ||
    !sameFilter ||
    selection.candidates !== candidates ||
    selection.hasBoard !== hasBoard
  ) {
    const changedBoard = hasBoard && selection.boardStation !== station;
    setSelection({
      station,
      boardStation: hasBoard || !station ? station : selection.boardStation,
      lowFloorOnly,
      candidates,
      hasBoard,
      routes: station
        ? selectRoutes(candidates, sameFilter ? selection.routes : EMPTY_ROUTES, {
            releaseMissing: changedBoard,
            hasRecentGps: (id) =>
              selection.boardStation === station &&
              hasRecentObservation(snapshots[id]?.vehicles, lowFloorOnly),
          })
        : EMPTY_ROUTES,
    });
  }
  const prioritizeObserved = useEffectEvent((routes: TrackedRoute[]) => {
    const observed = new Set<string>();
    const now = Date.now();
    for (const [id, snapshot] of Object.entries(snapshots)) {
      if (snapshot?.number && hasRecentObservation(snapshot.vehicles, lowFloorOnly, now)) {
        observed.add(feedKey({ id, number: snapshot.number }));
      }
    }
    return routes.sort(
      (a, b) => Number(observed.has(feedKey(b))) - Number(observed.has(feedKey(a))),
    );
  });
  const lat = stationPoint?.lat;
  const lng = stationPoint?.lng;
  const knownStation = nearby?.station;
  useEffect(() => {
    if (!lookupStation || lookupStation === knownStation || lat === undefined || lng === undefined)
      return;
    const controller = new AbortController();
    void searchNearbyBusRoutes({ lat, lng }, '', controller.signal).then(
      ({ items }) => {
        if (controller.signal.aborted) return;
        const routes = items
          .filter((r) => isTagoRouteId(r.id))
          .map(({ id, number }) => ({ id, number }));
        setNearby({ station: lookupStation, routes: prioritizeObserved(routes) });
      },
      () => {
        // A later visit or a new arrival board can supply route hints again.
      },
    );
    return () => controller.abort();
  }, [lookupStation, knownStation, lat, lng]);
  const hasRecentGps = useEffectEvent(
    (id: string, now: number) =>
      selection.boardStation === station &&
      hasRecentObservation(snapshots[id]?.vehicles, lowFloorOnly, now),
  );
  const missingDeadlines = useRef(new WeakMap<TrackedRoute, number>());
  useEffect(() => {
    // A partial ETA board can omit a bus that still has a recent GPS fix. A pending new
    // station can borrow old tracks during lookup, but cannot extend its missing-route grace.
    const now = Date.now();
    const deadlines = missingDeadlines.current;
    let nextDeadline = Infinity;
    for (const route of routes) {
      if (route.missedAt === undefined) continue;
      const deadline = deadlines.get(route) ?? route.missedAt + ROUTE_MISSING_GRACE_MS;
      deadlines.set(route, deadline);
      nextDeadline = Math.min(nextDeadline, deadline);
    }
    if (!Number.isFinite(nextDeadline)) return undefined;
    const timer = setTimeout(
      () => {
        const checkedAt = Date.now();
        const expired = new Set<TrackedRoute>();
        const recent = new Set<string>();
        for (const route of routes) {
          const hasGps = hasRecentGps(route.id, checkedAt);
          if (hasGps) recent.add(route.id);
          if ((deadlines.get(route) ?? Infinity) > nextDeadline) continue;
          if (hasGps) deadlines.set(route, checkedAt + GPS_RECENCY_MS);
          else expired.add(route);
        }
        setSelection((current) => ({
          ...current,
          routes: selectRoutes(
            current.candidates,
            current.routes.filter((route) => !expired.has(route)),
            { now: checkedAt, hasRecentGps: (id) => recent.has(id) },
          ),
        }));
      },
      Math.max(0, nextDeadline - now),
    );
    return () => clearTimeout(timer);
  }, [routes]);
  return useMemo(() => {
    if (!active) return EMPTY_MARKERS;
    const buses = new Map<string, { number: string; vehicle: VehicleMotionPosition }>();
    for (const [id, snapshot] of Object.entries(snapshots)) {
      if (!snapshot) continue;
      const number = snapshot.number ?? routes.find((route) => route.id === id)?.number;
      if (!number) continue;
      for (const vehicle of snapshot.vehicles) {
        const markerId = `live-bus-${number}-${vehicle.id}`;
        const prior = buses.get(markerId)?.vehicle;
        if (
          !prior ||
          vehicle.observed_at > prior.observed_at ||
          (vehicle.observed_at === prior.observed_at && prior.estimated && !vehicle.estimated)
        ) {
          buses.set(markerId, { number, vehicle });
        }
      }
    }
    const markers: MapVehicle[] = [];
    for (const [id, { number, vehicle }] of buses) {
      if (!lowFloorOnly || vehicle.low_floor === true)
        markers.push(mapVehicle(id, number, vehicle));
    }
    return markers.length ? markers : EMPTY_MARKERS;
  }, [active, routes, snapshots, lowFloorOnly]);
}

function hasRecentObservation(
  vehicles: readonly VehicleMotionPosition[] | undefined,
  lowFloorOnly: boolean,
  now = Date.now(),
) {
  return (
    vehicles?.some(
      (vehicle) =>
        (!lowFloorOnly || vehicle.low_floor === true) &&
        now - Date.parse(vehicle.observed_at) < GPS_RECENCY_MS,
    ) ?? false
  );
}
