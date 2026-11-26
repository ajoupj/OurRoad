import type { RouteStopsResponse, RouteVehiclePositionsResponse } from '@modu/contracts';
import { ROUTE_VEHICLES_UNAVAILABLE } from '@modu/nav-core/transit';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useAppForeground } from '../../platform/useAppForeground.ts';
import {
  fetchRouteStops,
  fetchRouteVehiclePositions,
  fetchRouteVehicleShapes,
  routeVehicleHint,
} from './api.ts';
import {
  mergeVehicleTracks,
  prepareVehicleRouteGeometry,
  refreshVehicleMotion,
  vehicleTrackNextUpdateAt,
  vehicleTrackPositions,
  type VehicleArrivalHint,
  type VehicleMotionContext,
  type VehicleMotionPosition,
  type VehicleRouteGeometry,
  type VehicleTrack,
} from './vehicle-motion.ts';

type RouteVehicleRequest = { id: string; number?: string };
type VehiclePositionOptions = {
  loadGeometry?: boolean;
  retainRemovedTracks?: boolean;
  routeStops?: RouteStopsResponse | null;
  arrivalHints?: ReadonlyMap<string, VehicleArrivalHint>;
};
type FeedStatus = RouteVehiclePositionsResponse['status'];
type Observation = RouteVehiclePositionsResponse['vehicles'][number];
type VehicleSnapshot = { number?: string; status: FeedStatus; vehicles: VehicleMotionPosition[] };
type Snapshots = Partial<Record<string, VehicleSnapshot>>;
type BaseGeometry = { route: RouteStopsResponse; prepared: VehicleRouteGeometry | null };
type VariantGeometry = { prepared: VehicleRouteGeometry[]; expiresAt: number };
type RouteFeed = {
  number: string | undefined;
  status?: FeedStatus;
  tracks: VehicleTrack[];
  pollAfterS?: number;
  geometry?: BaseGeometry | null;
  variants: Map<string, VariantGeometry>;
};
type Poll = {
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  loadingGeometry?: boolean;
  loadingVariants: Set<string>;
};
const EMPTY_SNAPSHOTS: Snapshots = {};
const PUBLISH_DELAY_MS = 40;
const GEOMETRY_CACHE_LIMIT = 24;
const GEOMETRY_TTL_MS = 30 * 60_000;
const GEOMETRY_MISS_TTL_MS = 60_000;
const geometryCache = new Map<string, { value: BaseGeometry | null; expiresAt: number }>();

async function loadRouteGeometry(routeId: string, signal: AbortSignal) {
  const cached = geometryCache.get(routeId);
  if (cached && Date.now() < cached.expiresAt) {
    geometryCache.delete(routeId);
    geometryCache.set(routeId, cached);
    return cached.value;
  }
  const response = await fetchRouteStops(routeId, undefined, signal).catch(() => null);
  if (signal.aborted) return null;
  const value =
    response?.route_id === routeId
      ? { route: response, prepared: prepareVehicleRouteGeometry(response) }
      : null;
  geometryCache.delete(routeId);
  geometryCache.set(routeId, {
    value,
    expiresAt: Date.now() + (value?.prepared ? GEOMETRY_TTL_MS : GEOMETRY_MISS_TTL_MS),
  });
  const oldest = geometryCache.keys().next().value;
  if (oldest && geometryCache.size > GEOMETRY_CACHE_LIMIT) geometryCache.delete(oldest);
  return value;
}

function sameVehicles(a: readonly VehicleMotionPosition[], b: readonly VehicleMotionPosition[]) {
  return (
    a.length === b.length &&
    a.every((vehicle, index) => {
      const other = b[index]!;
      return (
        vehicle.id === other.id &&
        vehicle.lat === other.lat &&
        vehicle.lng === other.lng &&
        vehicle.observed_at === other.observed_at &&
        vehicle.estimated === other.estimated &&
        vehicle.low_floor === other.low_floor &&
        vehicle.direction === other.direction
      );
    })
  );
}

export function useRouteVehiclePositions(
  routes: readonly RouteVehicleRequest[],
  scope: string | null,
  options?: VehiclePositionOptions,
) {
  const foreground = useAppForeground();
  const retainRemoved = options?.retainRemovedTracks === true;
  const activeScope = foreground && (routes.length || retainRemoved) ? scope : null;
  const loadGeometry = options?.loadGeometry === true;
  const key = JSON.stringify(routes);
  const [request, setRequest] = useState({ key, routes });
  if (request.key !== key) setRequest({ key, routes });
  const [loaded, setLoaded] = useState<{ scope: string; snapshots: Snapshots }>();
  if (loaded && !activeScope) setLoaded(undefined);
  const previousFeeds = useRef<{ scope: string; routes: Map<string, RouteFeed> }>(undefined);
  const selectRoutes = useRef<((selected: readonly RouteVehicleRequest[]) => void) | undefined>(
    undefined,
  );
  const refreshInputs = useRef<(() => void) | undefined>(undefined);
  const routeStops = options?.routeStops;
  const arrivalHints = options?.arrivalHints;
  const suppliedGeometry = useMemo(() => prepareVehicleRouteGeometry(routeStops), [routeStops]);
  const latestRouteContext = useEffectEvent(
    (id: string, feed: RouteFeed): VehicleMotionContext => ({
      geometry:
        routeStops?.route_id === id
          ? (suppliedGeometry ?? feed.geometry?.prepared)
          : feed.geometry?.prepared,
      routeGeometries: [...feed.variants.values()].flatMap(({ prepared }) => prepared),
      observationHint: routeVehicleHint,
      arrival: arrivalHints?.get(id),
      pollAfterS: feed.pollAfterS,
    }),
  );
  const latestRouteStops = useEffectEvent((id: string, feed: RouteFeed) =>
    routeStops?.route_id === id ? routeStops.stops : (feed.geometry?.route.stops ?? []),
  );

  useEffect(() => {
    if (!activeScope) return;
    const feeds =
      previousFeeds.current?.scope === activeScope
        ? previousFeeds.current.routes
        : new Map<string, RouteFeed>();
    previousFeeds.current = { scope: activeScope, routes: feeds };
    const polls = new Map<string, Poll>();
    let published: Snapshots | undefined;
    let queued: ReturnType<typeof setTimeout> | undefined;
    let nextMotionUpdate: ReturnType<typeof setTimeout> | undefined;

    const publish = () => {
      clearTimeout(queued);
      clearTimeout(nextMotionUpdate);
      queued = undefined;
      const now = Date.now();
      const snapshots: Snapshots = {};
      let changed = false;
      let updateAt = Infinity;
      for (const [id, feed] of feeds) {
        if (feed.status === undefined) continue;
        const vehicles = vehicleTrackPositions(feed.tracks, now);
        if (!polls.has(id) && !vehicles.length) {
          feeds.delete(id);
          continue;
        }
        const status = feed.status === 'live' && !vehicles.length ? 'none' : feed.status;
        const prior = published?.[id];
        const same =
          prior?.status === status &&
          prior.number === feed.number &&
          sameVehicles(prior.vehicles, vehicles);
        snapshots[id] = same ? prior : { number: feed.number, status, vehicles };
        changed ||= !same;
        updateAt = Math.min(updateAt, vehicleTrackNextUpdateAt(feed.tracks, now) ?? Infinity);
      }
      if (
        !published ||
        changed ||
        Object.keys(published).length !== Object.keys(snapshots).length
      ) {
        published = snapshots;
        setLoaded({ scope: activeScope, snapshots });
      }
      if (Number.isFinite(updateAt))
        nextMotionUpdate = setTimeout(publish, Math.max(1, updateAt - now));
    };

    const queuePublish = () => {
      queued ??= setTimeout(publish, PUBLISH_DELAY_MS);
    };

    const refreshFeed = (routeId: string, feed: RouteFeed) => {
      if (!feed.tracks.length) return;
      feed.tracks = refreshVehicleMotion(
        feed.tracks,
        Date.now(),
        latestRouteContext(routeId, feed),
      );
      queuePublish();
    };

    const loadVariants = (
      route: RouteVehicleRequest,
      feed: RouteFeed,
      job: Poll,
      observations: readonly Observation[],
    ) => {
      const now = Date.now();
      const missing = new Map<string, Observation>();
      for (const observation of observations) {
        const variantId = routeVehicleHint(observation)?.variantId;
        if (
          variantId &&
          !job.loadingVariants.has(variantId) &&
          now >= (feed.variants.get(variantId)?.expiresAt ?? 0)
        ) {
          missing.set(variantId, observation);
        }
      }
      if (!missing.size) return;
      for (const id of missing.keys()) job.loadingVariants.add(id);
      const { signal } = job.controller;
      void fetchRouteVehicleShapes(route.id, signal, route.number, [...missing.values()])
        .catch(() => [])
        .then((shapes) => {
          if (signal.aborted) return;
          const fallbackStops = latestRouteStops(route.id, feed);
          const finishedAt = Date.now();
          for (const variantId of missing.keys()) {
            job.loadingVariants.delete(variantId);
            const paths = shapes.filter((shape) => shape.variantId === variantId);
            const prepared = paths.flatMap(({ dir, coordinates, stops }) => {
              const knownStops = stops?.length
                ? stops.map(({ id, stationId, lat, lng }) => ({
                    station_id: stationId,
                    providerStopId: id,
                    lat,
                    lng,
                  }))
                : fallbackStops;
              const shape = prepareVehicleRouteGeometry(
                { shape: { coordinates }, stops: knownStops },
                { forwardOnly: true, variantId, dir, passedStopIds: stops?.map(({ id }) => id) },
              );
              return shape ? [shape] : [];
            });
            const complete =
              prepared.length > 0 &&
              prepared.length === paths.length &&
              paths.every((path) => path.stops?.length);
            const previous = feed.variants.get(variantId)?.prepared ?? [];
            feed.variants.delete(variantId);
            feed.variants.set(variantId, {
              prepared: prepared.length ? prepared : previous,
              expiresAt: finishedAt + (complete ? GEOMETRY_TTL_MS : GEOMETRY_MISS_TTL_MS),
            });
          }
          while (feed.variants.size > GEOMETRY_CACHE_LIMIT) {
            feed.variants.delete(feed.variants.keys().next().value!);
          }
          refreshFeed(route.id, feed);
        });
    };

    const poll = async (route: RouteVehicleRequest, feed: RouteFeed, job: Poll) => {
      const { signal } = job.controller;
      if (loadGeometry && !feed.geometry?.prepared && !job.loadingGeometry) {
        job.loadingGeometry = true;
        void loadRouteGeometry(route.id, signal).then((geometry) => {
          if (signal.aborted) return;
          job.loadingGeometry = false;
          if (feed.geometry === geometry) return;
          feed.geometry = geometry;
          refreshFeed(route.id, feed);
        });
      }
      const response = await fetchRouteVehiclePositions(route.id, signal, route.number).catch(
        () => ROUTE_VEHICLES_UNAVAILABLE,
      );
      if (signal.aborted) return;
      feed.status = response.status;
      feed.pollAfterS = response.poll_after_s;
      feed.tracks = mergeVehicleTracks(feed.tracks, response.vehicles, Date.now(), {
        ...latestRouteContext(route.id, feed),
        unavailable: response.status === 'unavailable',
      });
      loadVariants(route, feed, job, response.vehicles);
      queuePublish();
      job.timer = setTimeout(() => void poll(route, feed, job), response.poll_after_s * 1000);
    };

    const stopPoll = (id: string, job: Poll) => {
      job.controller.abort();
      clearTimeout(job.timer);
      polls.delete(id);
      const feed = feeds.get(id);
      if (feed) feed.tracks = mergeVehicleTracks(feed.tracks, [], Date.now());
    };

    selectRoutes.current = (selected) => {
      const byId = new Map(selected.map((route) => [route.id, route]));
      for (const [id, job] of polls) {
        if (!byId.has(id) || byId.get(id)?.number !== feeds.get(id)?.number) stopPoll(id, job);
      }
      for (const id of feeds.keys()) {
        if (!byId.has(id) && (!retainRemoved || !feeds.get(id)?.tracks.length)) feeds.delete(id);
      }
      for (const route of byId.values()) {
        if (polls.has(route.id)) continue;
        const prior = feeds.get(route.id);
        const feed =
          prior && prior.number === route.number
            ? prior
            : { number: route.number, tracks: [], variants: new Map<string, VariantGeometry>() };
        feeds.set(route.id, feed);
        const job = { controller: new AbortController(), loadingVariants: new Set<string>() };
        polls.set(route.id, job);
        void poll(route, feed, job);
      }
      publish();
    };
    refreshInputs.current = () => {
      for (const id of polls.keys()) {
        const feed = feeds.get(id);
        if (feed) refreshFeed(id, feed);
      }
    };
    return () => {
      selectRoutes.current = undefined;
      refreshInputs.current = undefined;
      for (const [id, job] of polls) stopPoll(id, job);
      clearTimeout(queued);
      clearTimeout(nextMotionUpdate);
    };
  }, [activeScope, loadGeometry, retainRemoved]);

  useEffect(() => {
    selectRoutes.current?.(request.routes);
  }, [activeScope, loadGeometry, retainRemoved, request]);

  useEffect(() => {
    refreshInputs.current?.();
  }, [activeScope, arrivalHints, routeStops]);

  const active = activeScope !== null;
  const snapshots = active && loaded?.scope === activeScope ? loaded.snapshots : EMPTY_SNAPSHOTS;
  return { active, snapshots };
}
