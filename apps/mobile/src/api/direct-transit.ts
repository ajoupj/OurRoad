import {
  STATION_ARRIVAL_LIMIT,
  type SubwayArrivalsRequest,
  type TransitArrivalsResponse,
  type TransitStationArrivalsResponse,
} from '@modu/contracts';
import {
  ArrivalFetchError,
  createGbisArrivalSource,
  createGbisNearbyStopSource,
  createGbisRouteSource,
  createSubwayArrivalsSource,
  createTagoTransitSource,
  decideStatus,
  GBIS_NEARBY_RADIUS_M,
  isFrozen,
  isGbisStationId,
  isJinjuBusArea,
  isStable,
  isTagoRouteId,
  isTagoStationId,
  nearbyJinjuStops,
  updateHistory,
  type PlateHistory,
} from '@modu/nav-core/transit';
import Constants from 'expo-constants';
import { ApiError } from './client.ts';
import { usesDirectNativeApi } from './runtime.ts';

type DirectKey = 'gbisServiceKey' | 'tagoServiceKey' | 'seoulSubwayApiKey';

function configuredKey(name: DirectKey): string | undefined {
  if (!usesDirectNativeApi) return undefined;
  const config: unknown = Constants.expoConfig?.extra?.directTransit;
  if (!config || typeof config !== 'object') return undefined;
  const key = (config as Record<string, unknown>)[name];
  return typeof key === 'string' ? key.trim() || undefined : undefined;
}

const gbisKey = configuredKey('gbisServiceKey');
const tagoKey = configuredKey('tagoServiceKey');
const gbis = gbisKey ? createGbisArrivalSource({ serviceKey: gbisKey }) : undefined;
const gbisStops = gbisKey ? createGbisNearbyStopSource({ serviceKey: gbisKey }) : undefined;
const gbisRoutes = gbisKey
  ? createGbisRouteSource({ serviceKey: gbisKey, nearbyStops: gbisStops })
  : undefined;
const subway = createSubwayArrivalsSource({ apiKey: configuredKey('seoulSubwayApiKey') });

// Provider plate numbers stay in a bounded session map instead of becoming UI identifiers.
const vehicleIds = new Map<string, string>();
let nextVehicleId = 0;
function vehicleId(routeNo: string, plate: string): string {
  const key = JSON.stringify([routeNo, plate]);
  const id = vehicleIds.get(key) ?? `vehicle-${++nextVehicleId}`;
  vehicleIds.delete(key);
  vehicleIds.set(key, id);
  if (vehicleIds.size > 512) vehicleIds.delete(vehicleIds.keys().next().value!);
  return id;
}

const tago = tagoKey ? createTagoTransitSource({ serviceKey: tagoKey, vehicleId }) : undefined;
const histories = new Map<string, PlateHistory[]>();

function missingProvider(): ApiError {
  return new ApiError(404, 'direct-transit-unconfigured');
}

function canceled(): ApiError {
  return new ApiError(0, 'aborted');
}

function requestError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const kind = error instanceof ArrivalFetchError ? error.kind : 'http';
  if (kind === 'key') return new ApiError(403, 'direct-transit-key');
  if (kind === 'quota') return new ApiError(429, 'direct-transit-quota');
  if (kind === 'timeout') return new ApiError(504, 'upstream-timeout');
  return new ApiError(502, 'upstream-unavailable');
}

async function observe<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw canceled();
  let onAbort: (() => void) | undefined;
  try {
    if (!signal) return await start();
    const abort = new Promise<never>((_, reject) => {
      onAbort = () => reject(canceled());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    // TAGO requests may be shared with another active display through the provider cache.
    return await Promise.race([start(), abort]);
  } catch (error) {
    throw requestError(error);
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchDirectNearbyStops(
  { lat, lng }: { lat: number; lng: number },
  radiusM: number,
  signal?: AbortSignal,
) {
  return observe(async () => {
    const items = isJinjuBusArea(lat, lng)
      ? ((await tago?.nearbyStops(lat, lng, radiusM)) ?? nearbyJinjuStops(lat, lng, radiusM))
      : ((await gbisStops?.(lat, lng, Math.min(radiusM, GBIS_NEARBY_RADIUS_M))) ?? []);
    return { items };
  }, signal);
}

export function fetchDirectStationArrivals(
  stationId: string,
  signal?: AbortSignal,
): Promise<TransitStationArrivalsResponse> {
  return observe(async () => {
    const items = isTagoStationId(stationId)
      ? await tago?.fetchStation(stationId)
      : isGbisStationId(stationId)
        ? await gbis?.fetchStation?.(stationId, async () => undefined)
        : undefined;
    if (!items) throw missingProvider();
    const base = { station_id: stationId, fetched_at: new Date().toISOString(), poll_after_s: 30 };
    return items.length
      ? { ...base, status: 'live', items: items.slice(0, STATION_ARRIVAL_LIMIT) }
      : { ...base, status: 'none', items: [] };
  }, signal);
}

export function fetchDirectRouteArrivals(
  stationId: string,
  routeId: string,
  stopOrder?: number,
): Promise<TransitArrivalsResponse> {
  return observe(async () => {
    if (isTagoStationId(stationId)) {
      if (routeId.startsWith('JJB-local-'))
        throw new ApiError(404, 'direct-tago-route-arrivals-unavailable');
      const board = await fetchDirectStationArrivals(stationId);
      const match = board.items.find((item) => item.route_id === routeId);
      return {
        status: match ? 'OK' : 'NO_SERVICE',
        source_mode: 'live',
        fetched_at: board.fetched_at,
        source_time: null,
        source_age_s: 0,
        poll_after_s: board.poll_after_s,
        arrivals: match
          ? [
              {
                order: 1,
                predict_min: Math.ceil(match.eta_seconds / 60),
                remaining_stops: null,
                plate_no: null,
                low_floor: match.low_floor ?? null,
                stable: false,
              },
            ]
          : [],
      };
    }
    if (!gbis || !isGbisStationId(stationId)) throw missingProvider();
    const { arrivals, sourceTime, noService } = await gbis.fetch(
      { stationId, routeId, staOrder: stopOrder },
      async () => undefined,
    );
    const now = new Date();
    const key = JSON.stringify([stationId, routeId, stopOrder]);
    const observations = arrivals.map((arrival) => ({
      ...arrival,
      plate_no: arrival.plate_no ? vehicleId(routeId, arrival.plate_no) : null,
    }));
    const history = updateHistory(histories.get(key) ?? [], observations, now);
    histories.delete(key);
    histories.set(key, history);
    if (histories.size > 32) histories.delete(histories.keys().next().value!);
    const status = decideStatus({
      now,
      lastSuccessAt: now,
      failCount: 0,
      lastFail: null,
      noService,
      frozen: isFrozen(observations, history, sourceTime, now),
    });
    return {
      status,
      source_mode: 'live',
      fetched_at: now.toISOString(),
      source_time: sourceTime?.toISOString() ?? null,
      source_age_s: sourceTime ? Math.max(0, Math.round((now.getTime() - +sourceTime) / 1000)) : 0,
      poll_after_s: 30,
      arrivals: observations.map((arrival) => ({
        ...arrival,
        stable:
          status === 'OK' && isStable(history.find((entry) => entry.plate === arrival.plate_no)),
      })),
    };
  });
}

export const fetchDirectSubwayArrivals = (input: SubwayArrivalsRequest, signal: AbortSignal) =>
  observe(() => subway(input), signal);

export const searchDirectBusRoutes = (
  center: { lat: number; lng: number },
  query: string,
  radius_m: number,
  signal?: AbortSignal,
) =>
  observe(async () => {
    const source = isJinjuBusArea(center.lat, center.lng) ? tago : gbisRoutes;
    if (!source) throw missingProvider();
    return { items: await source.searchRoutes({ ...center, query, radius_m }) };
  }, signal);

export const fetchDirectRouteStops = (routeId: string, signal?: AbortSignal) =>
  observe(async () => {
    const source = isTagoRouteId(routeId) ? tago : gbisRoutes;
    if (!source) throw missingProvider();
    const result = await source.fetchRouteStops(routeId);
    if (!result) throw new ApiError(404, 'not-found');
    return result;
  }, signal);

export const fetchDirectRouteVehiclePositions = (
  routeId: string,
  signal?: AbortSignal,
  routeNumber?: string,
) =>
  observe(async () => {
    if (!tago || !isTagoRouteId(routeId)) throw missingProvider();
    return tago.fetchRouteVehiclePositions(routeId, routeNumber);
  }, signal);
