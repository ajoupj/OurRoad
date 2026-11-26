import type { NearbyStopsResponse, TransitStationArrivalsResponse } from '@modu/contracts';
import { isJinjuPoint } from '@modu/nav-core';
import { isGbisStationId, isTagoStationId, nearbyJinjuStops } from '@modu/nav-core/transit';
import type { LatLng } from '@modu/ui/map';
import { useNetworkState } from 'expo-network';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client.ts';
import { isNetworkDisconnected } from '../../platform/network.ts';
import { useAppForeground } from '../../platform/useAppForeground.ts';
import { BUS_STOP_RADIUS_M, isBoardingStop } from '../offline/bus-stops.ts';
import { fetchStationArrivals } from './api.ts';
import { arrivalPollWindow, type ArrivalPollDeadline } from './arrival-poll-window.ts';
import { LOW_FLOOR_ARRIVAL_MAX_AGE_MS } from './low-floor-plans.ts';
import { fetchNearbyBusBoard } from './nearby-stops.ts';

interface NearbyArrivalStop extends LatLng {
  id: string;
  name: string;
  distanceM: number;
  stopCode?: string;
}

type StopsStatus = 'idle' | 'loading' | 'ready' | 'error';
type ArrivalsStatus =
  'idle' | 'loading' | 'live' | 'none' | 'unconfigured' | 'unavailable' | 'offline' | 'error';

type StopsLoad = { centerKey: string; stops: NearbyArrivalStop[]; offline: boolean };

type ArrivalsLoad = {
  key: string;
  status: 'live' | 'none' | 'unconfigured' | 'unavailable' | 'error';
  items: TransitStationArrivalsResponse['items'];
  fetchedAt: string | null;
  expiresAt?: number;
};

const MIN_POLL_SECONDS = 30;
const MAX_ERROR_RETRY_SECONDS = 120;
const NEARBY_STOP_CACHE_MS = MIN_POLL_SECONDS * 1_000;
const VEHICLE_ROUTE_HINT_MS = (MAX_ERROR_RETRY_SECONDS + MIN_POLL_SECONDS) * 1000;
const EMPTY_STOPS: NearbyArrivalStop[] = [];
const EMPTY_ARRIVALS: TransitStationArrivalsResponse['items'] = [];

function toArrivalStops(items: NearbyStopsResponse['items']): NearbyArrivalStop[] {
  return items.map((stop) => ({
    id: stop.station_id,
    name: stop.name,
    lat: stop.lat,
    lng: stop.lng,
    distanceM: stop.distance_m,
    ...(stop.mobile_no ? { stopCode: stop.mobile_no } : {}),
  }));
}

async function loadStops(
  center: LatLng,
  signal: AbortSignal,
): Promise<Omit<StopsLoad, 'centerKey'>> {
  const { items, offline } = await fetchNearbyBusBoard(center, undefined, signal);
  return { stops: toArrivalStops(items), offline };
}

export function useNearbyArrivals({
  center,
  stationId,
  active,
  arrivalsVisible = true,
}: {
  center: LatLng | null | undefined;
  stationId: string | null | undefined;
  active: boolean;
  arrivalsVisible?: boolean;
}) {
  const network = useNetworkState();
  const offline = isNetworkDisconnected(network);
  const foreground = useAppForeground();
  const enabled = active && foreground;
  const pollingEnabled = enabled && arrivalsVisible;
  const lat = center?.lat;
  const lng = center?.lng;
  const centerKey = lat !== undefined && lng !== undefined ? `${lat}:${lng}` : null;
  const bundledStops = useMemo(() => {
    if (offline || lat === undefined || lng === undefined || !isJinjuPoint({ lat, lng }))
      return EMPTY_STOPS;
    return toArrivalStops(
      nearbyJinjuStops(lat, lng, BUS_STOP_RADIUS_M).filter(({ name }) => isBoardingStop(name)),
    );
  }, [offline, lat, lng]);
  const [request, setRequest] = useState({ enabled, offline, centerKey, revision: 0 });
  if (
    request.enabled !== enabled ||
    request.offline !== offline ||
    request.centerKey !== centerKey
  ) {
    setRequest({ enabled, offline, centerKey, revision: request.revision + 1 });
  }

  const [loadedStops, setLoadedStops] = useState<StopsLoad>();
  const [failedStopsKey, setFailedStopsKey] = useState<string>();
  const [stopRetry, setStopRetry] = useState(0);
  const [loadedArrivals, setLoadedArrivals] = useState<ArrivalsLoad>();
  const [vehicleBoard, setVehicleBoard] = useState<{
    stationId: string;
    items: TransitStationArrivalsResponse['items'];
  }>();
  const lastStopsLoad = useRef<{ key: string; at: number } | null>(null);
  const nextArrivalPoll = useRef<ArrivalPollDeadline | null>(null);
  const stopsKey = enabled && centerKey ? `${centerKey}:${request.revision}:${stopRetry}` : null;

  useEffect(() => {
    if (!stopsKey || !centerKey || lat === undefined || lng === undefined) return undefined;
    const cacheKey = `${centerKey}:${offline}:${stopRetry}`;
    const cached = lastStopsLoad.current;
    if (cached?.key === cacheKey && Date.now() - cached.at < NEARBY_STOP_CACHE_MS) return undefined;
    const request = new AbortController();
    const { signal } = request;
    void loadStops({ lat, lng }, signal).then(
      (result) => {
        if (signal.aborted) return;
        lastStopsLoad.current =
          result.offline === offline ? { key: cacheKey, at: Date.now() } : null;
        setLoadedStops({ centerKey, ...result });
      },
      () => {
        if (!signal.aborted) setFailedStopsKey(stopsKey);
      },
    );
    return () => request.abort();
  }, [centerKey, lat, lng, offline, stopRetry, stopsKey]);

  // Stop coordinates stay usable during a same-location refresh, unlike arrival times.
  const stopResult = loadedStops?.centerKey === centerKey ? loadedStops : undefined;
  const usesBundledStops = !stopResult && bundledStops.length > 0;
  const stops = stopResult?.stops ?? bundledStops;
  const selectedStop = stops.find((stop) => stop.id === stationId);
  const waitingForSelectedStop = usesBundledStops && !!stationId && !selectedStop;
  const readyFromBundle = usesBundledStops && !waitingForSelectedStop;
  const stopsStatus: StopsStatus = !stopsKey
    ? 'idle'
    : failedStopsKey === stopsKey && !readyFromBundle
      ? 'error'
      : stopResult || readyFromBundle
        ? 'ready'
        : 'loading';
  // Once local data starts the ETA request, a reordered online list should not interrupt it.
  const bundledDefault = bundledStops[0]?.id;
  const defaultStop = stops.find((stop) => stop.id === bundledDefault) ?? stops[0];
  const station = selectedStop ?? (waitingForSelectedStop ? null : (defaultStop ?? null));
  const currentStationId = station?.id;
  const localStops = usesBundledStops || stopResult?.offline === true;
  // Focus controls polling. The station ID identifies the display data across tab switches.
  const arrivalScope =
    !offline &&
    currentStationId &&
    (!localStops || isGbisStationId(currentStationId) || isTagoStationId(currentStationId))
      ? currentStationId
      : null;
  const [arrivalRequest, setArrivalRequest] = useState({ scope: arrivalScope, revision: 0 });
  if (arrivalRequest.scope !== arrivalScope) {
    setArrivalRequest({ scope: arrivalScope, revision: arrivalRequest.revision + 1 });
  }
  const arrivalsKey = arrivalScope ? `${arrivalScope}:${arrivalRequest.revision}` : null;

  useEffect(() => {
    if (loadedArrivals?.expiresAt === undefined) return undefined;
    const timer = setTimeout(
      () => {
        setLoadedArrivals((current) => (current === loadedArrivals ? undefined : current));
      },
      Math.max(0, loadedArrivals.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [loadedArrivals]);

  useEffect(() => {
    if (!vehicleBoard) return;
    const timer = setTimeout(() => {
      setVehicleBoard((current) => (current === vehicleBoard ? undefined : current));
    }, VEHICLE_ROUTE_HINT_MS);
    return () => clearTimeout(timer);
  }, [vehicleBoard]);

  useEffect(() => {
    if (!arrivalsKey || !currentStationId) return undefined;
    const cached = arrivalPollWindow(
      nextArrivalPoll,
      (key) => setLoadedArrivals((previous) => (previous?.key === key ? undefined : previous)),
      arrivalsKey,
    );
    if (!pollingEnabled) {
      if (!cached) return undefined;
      const expiry = setTimeout(cached.expire, cached.wait);
      return () => clearTimeout(expiry);
    }
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let errorDelay = MIN_POLL_SECONDS;

    const poll = async () => {
      try {
        const response = await fetchStationArrivals(currentStationId, signal);
        if (signal.aborted) return;
        if (response.station_id !== currentStationId) {
          nextArrivalPoll.current = null;
          setLoadedArrivals({
            key: arrivalsKey,
            status: 'error',
            items: EMPTY_ARRIVALS,
            fetchedAt: null,
          });
          return;
        }
        const now = Date.now();
        const expiresAt =
          response.status === 'live'
            ? Math.min(Date.parse(response.fetched_at), now) + LOW_FLOOR_ARRIVAL_MAX_AGE_MS
            : undefined;
        const status = expiresAt === undefined || expiresAt > now ? response.status : 'unavailable';
        setLoadedArrivals({
          key: arrivalsKey,
          status,
          items: status === 'live' ? response.items : EMPTY_ARRIVALS,
          fetchedAt: response.fetched_at,
          ...(status === 'live' && expiresAt !== undefined ? { expiresAt } : null),
        });
        // Route membership can still guide a GPS lookup after the ETA itself expires.
        if (status === 'live' && response.items.length > 0) {
          setVehicleBoard({ stationId: currentStationId, items: response.items });
        }
        errorDelay = MIN_POLL_SECONDS;
        const minimum = response.status === 'unavailable' ? 60 : MIN_POLL_SECONDS;
        const delay = Math.max(minimum, response.poll_after_s) * 1000;
        nextArrivalPoll.current = { key: arrivalsKey, at: Date.now() + delay };
        timer = setTimeout(() => void poll(), delay);
      } catch (error) {
        if (signal.aborted) return;
        nextArrivalPoll.current = null;
        const apiError = error instanceof ApiError ? error : undefined;
        const httpStatus = apiError?.status;
        const status =
          apiError?.slug === 'direct-transit-unconfigured'
            ? 'unconfigured'
            : httpStatus === 404
              ? 'unavailable'
              : 'error';
        setLoadedArrivals({ key: arrivalsKey, status, items: EMPTY_ARRIVALS, fetchedAt: null });
        if (
          httpStatus === 0 ||
          httpStatus === 429 ||
          (httpStatus !== undefined && httpStatus >= 500)
        ) {
          timer = setTimeout(() => void poll(), errorDelay * 1000);
          errorDelay = Math.min(errorDelay * 2, MAX_ERROR_RETRY_SECONDS);
        }
      }
    };

    if (cached) {
      timer = setTimeout(() => {
        if (cached.wait === 0) cached.expire();
        void poll();
      }, cached.wait);
    } else {
      void poll();
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [arrivalsKey, currentStationId, pollingEnabled]);

  const arrivalResult = loadedArrivals?.key === arrivalsKey ? loadedArrivals : undefined;
  const arrivalsStatus: ArrivalsStatus =
    arrivalsKey && (pollingEnabled || arrivalResult)
      ? (arrivalResult?.status ?? 'loading')
      : station && (offline || localStops)
        ? 'offline'
        : 'idle';
  const refresh = useCallback(() => {
    if (stopsStatus === 'error' || localStops) setStopRetry((current) => current + 1);
    setArrivalRequest((current) => ({ ...current, revision: current.revision + 1 }));
  }, [localStops, stopsStatus]);

  return {
    stops,
    stopsStatus,
    station,
    arrivals: arrivalResult?.items ?? EMPTY_ARRIVALS,
    vehicleRouteArrivals:
      vehicleBoard?.stationId === arrivalScope ? vehicleBoard.items : EMPTY_ARRIVALS,
    arrivalFetchedAt: arrivalResult?.fetchedAt ?? null,
    arrivalsStatus,
    localStops,
    refresh,
  };
}
