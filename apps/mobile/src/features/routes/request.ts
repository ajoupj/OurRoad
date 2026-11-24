import {
  EdgeGroupEvidenceResponse,
  type WalkRouteResponse,
  type RouteLevel,
  type WalkRouteRequestInput,
} from '@modu/contracts';
import * as Location from 'expo-location';
import { api, ApiError, type ApiClient } from '../../api/client.ts';
import { locateOnce, type HereFix } from '../map/here.ts';
import { routeOfflineWalk } from '../offline/solver.ts';
import { loadOfflineWalkingGraph } from '../offline/walking-source.ts';
import type { DeviceSettings } from '../settings/index.ts';
import { routeRequestOptions } from '../settings/index.ts';
import type { TripPoint } from '../search/stores.ts';
import { DEFAULT_ROUTE_LEVEL } from './level.ts';

export const MAX_ALTERNATIVES = 4;

export interface Coord {
  lat: number;
  lng: number;
  accuracy_m?: number;
}

export type OriginResult = { status: 'ok'; origin: Coord } | { status: 'unavailable' };

export const ORIGIN_MAX_AGE_MS = 10_000;

function routeOrigin({ lat, lng, accuracyM }: HereFix): Coord {
  return {
    lat,
    lng,
    ...(accuracyM === null ? {} : { accuracy_m: Math.min(500, accuracyM) }),
  };
}

export const WARM_ORIGIN_EVERY_MS = 5_000;
export const WARM_ORIGIN_MAX_MS = 120_000;
let warm: { origin: Coord; at: number } | null = null;
let pendingOrigin: ReturnType<typeof locateOnce> | null = null;

export function rememberRouteOrigin(fix: HereFix): void {
  if (!warm || fix.at >= warm.at) warm = { origin: routeOrigin(fix), at: fix.at };
}

export function startOriginWarmup(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const started = Date.now();
  const tick = async () => {
    const fix = await locateOnce(false, {
      requestPermission: false,
      maxCachedAgeMs: ORIGIN_MAX_AGE_MS,
    });
    if (stopped || fix.kind === 'denied') return;
    if (fix.kind === 'ok') rememberRouteOrigin(fix);
    if (Date.now() - started < WARM_ORIGIN_MAX_MS)
      timer = setTimeout(() => void tick(), WARM_ORIGIN_EVERY_MS);
  };
  timer = setTimeout(() => void tick(), WARM_ORIGIN_EVERY_MS);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

export function warmOrigin(now: number = Date.now()): Coord | null {
  return warm && now >= warm.at && now - warm.at <= ORIGIN_MAX_AGE_MS ? warm.origin : null;
}

export function resetOriginWarmup(): void {
  warm = null;
}

export async function resolveOrigin(point: TripPoint | null): Promise<OriginResult> {
  if (point?.kind === 'place' && point.lat !== undefined && point.lng !== undefined) {
    return { status: 'ok', origin: { lat: point.lat, lng: point.lng } };
  }
  const ready = warmOrigin();
  if (ready) {
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status === 'granted' && (await Location.hasServicesEnabledAsync())) {
        return { status: 'ok', origin: ready };
      }
    } catch {
      // Retry through the shared location request when warm-up cannot be reused.
    }
  }
  pendingOrigin ??= locateOnce(false, { maxCachedAgeMs: ORIGIN_MAX_AGE_MS }).finally(() => {
    pendingOrigin = null;
  });
  const fix = await pendingOrigin;
  if (fix.kind !== 'ok') return { status: 'unavailable' };
  rememberRouteOrigin(fix);
  return { status: 'ok', origin: routeOrigin(fix) };
}

export function buildWalkRequest(
  origin: Coord,
  destination: Coord,
  settings: DeviceSettings,
  screenReaderOn: boolean,
  level?: RouteLevel,
): WalkRouteRequestInput {
  const options = routeRequestOptions(settings, screenReaderOn);
  return {
    origin,
    destination: { lat: destination.lat, lng: destination.lng },
    ...options,
    level: level ?? options.level,
    max_alternatives: MAX_ALTERNATIVES,
  };
}

export async function calculateWalkRoutes(
  request: WalkRouteRequestInput,
  signal?: AbortSignal,
): Promise<WalkRouteResponse> {
  if (signal?.aborted) throw new ApiError(0, 'aborted');
  const graph = await loadOfflineWalkingGraph(request.origin);
  if (signal?.aborted) throw new ApiError(0, 'aborted');
  return routeOfflineWalk(graph, { ...request, level: request.level ?? DEFAULT_ROUTE_LEVEL });
}

export const fetchEdgeGroupEvidence = (edgeGroupId: string, client: ApiClient = api) =>
  client.get(
    `/v1/edge-groups/${encodeURIComponent(edgeGroupId)}/evidence`,
    EdgeGroupEvidenceResponse,
  );
