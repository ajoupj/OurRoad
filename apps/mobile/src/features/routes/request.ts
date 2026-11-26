import {
  EdgeGroupEvidenceResponse,
  ROUTE_PROFILE_MAX_ALTERNATIVES,
  type ProfiledWalkRouteRequestInput,
  type WalkRouteResponse,
  type RouteLevel,
} from '@modu/contracts';
import { getForegroundLocationPermission } from '../../platform/foreground-location-permission.ts';
import { api, ApiError, type ApiClient } from '../../api/client.ts';
import { locationServicesEnabled } from '../../platform/location-services.ts';
import { preferLocationFix } from '../../platform/location-quality.ts';
import { locateOnce, type HereFix, type LocationRequestStatus } from '../map/here.ts';
import { routeOfflineWalkAsync } from '../offline/solver.ts';
import { loadOfflineWalkingGraph } from '../offline/walking-source.ts';
import type { DeviceSettings, RouteProfileChoice } from '../settings/index.ts';
import { routeProfileOf, routeRequestOptions } from '../settings/index.ts';
import type { TripPoint } from '../search/stores.ts';
import { DEFAULT_ROUTE_LEVEL } from './level.ts';

export interface Coord {
  lat: number;
  lng: number;
  accuracy_m?: number;
}

export type OriginFailureReason = Exclude<LocationRequestStatus, 'idle' | 'locating'>;
export type OriginResult =
  { status: 'ok'; origin: Coord } | { status: 'unavailable'; reason: OriginFailureReason };

export const ORIGIN_MAX_AGE_MS = 30_000;
const MAX_ORIGIN_ERROR_M = 500;

function routeOrigin({ lat, lng, accuracyM }: HereFix): Coord {
  return {
    lat,
    lng,
    ...(accuracyM === null ? {} : { accuracy_m: accuracyM }),
  };
}

export const WARM_ORIGIN_EVERY_MS = 5_000;
export const WARM_ORIGIN_MAX_MS = 120_000;
let warm: HereFix | undefined;
type Located = Awaited<ReturnType<typeof locateOnce>>;
const cancelled: Located = { kind: 'unavailable' };
interface OriginRequest {
  passive: boolean;
  fresh: boolean;
  controller: AbortController;
  users: number;
  fix: ReturnType<typeof locateOnce>;
}
let pendingOrigin: OriginRequest | undefined;

export function rememberRouteOrigin(fix: HereFix): void {
  if (fix.mapDisplayOnly || fix.accuracyM === null || fix.accuracyM > MAX_ORIGIN_ERROR_M) return;
  if (preferLocationFix(warm, fix)) warm = fix;
}

function waitForOrigin(request: OriginRequest, signal?: AbortSignal): Promise<Located> {
  request.users++;
  return new Promise((resolve) => {
    let waiting = true;
    const finish = (fix: Located) => {
      if (!waiting) return;
      waiting = false;
      signal?.removeEventListener('abort', stop);
      request.controller.signal.removeEventListener('abort', stop);
      request.users--;
      if (!request.users && pendingOrigin === request) {
        pendingOrigin = undefined;
        if (!request.controller.signal.aborted && signal?.aborted) request.controller.abort();
      }
      resolve(fix);
    };
    const stop = () => finish(cancelled);
    signal?.addEventListener('abort', stop, { once: true });
    request.controller.signal.addEventListener('abort', stop, { once: true });
    void request.fix.then(finish, stop);
    if (signal?.aborted || request.controller.signal.aborted) stop();
  });
}

async function acquireRouteOrigin(
  fresh: boolean,
  passive: boolean,
  signal?: AbortSignal,
): Promise<Located> {
  if (signal?.aborted) return cancelled;
  if (pendingOrigin?.passive && !passive) pendingOrigin.controller.abort();
  // Passive work never keeps an interactive lookup alive after its screen leaves.
  if (passive && pendingOrigin && !pendingOrigin.passive) return cancelled;
  const existing = pendingOrigin;
  if (existing) {
    const fix = await waitForOrigin(existing, signal);
    if (!fresh || existing.fresh || signal?.aborted) return fix;
    return acquireRouteOrigin(fresh, passive, signal);
  }
  const controller = new AbortController();
  const fix = locateOnce(fresh, {
    requestPermission: !passive,
    maxCachedAgeMs: ORIGIN_MAX_AGE_MS,
    maxAccuracyM: MAX_ORIGIN_ERROR_M,
    signal: controller.signal,
  });
  pendingOrigin = { passive, fresh, controller, fix, users: 0 };
  return waitForOrigin(pendingOrigin, signal);
}

export function startOriginWarmup(): () => void {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const started = Date.now();
  const tick = async () => {
    const fix = await acquireRouteOrigin(false, true, controller.signal);
    if (controller.signal.aborted || fix.kind === 'denied') return;
    if (fix.kind === 'ok') rememberRouteOrigin(fix);
    if (Date.now() - started < WARM_ORIGIN_MAX_MS)
      timer = setTimeout(() => void tick(), WARM_ORIGIN_EVERY_MS);
  };
  timer = setTimeout(() => void tick(), WARM_ORIGIN_EVERY_MS);
  return () => {
    controller.abort();
    if (timer) clearTimeout(timer);
  };
}

export function warmOrigin(now: number = Date.now()): Coord | null {
  return warm && now >= warm.at && now - warm.at <= ORIGIN_MAX_AGE_MS ? routeOrigin(warm) : null;
}

export async function resolveOrigin(
  point: TripPoint | null,
  { refresh = false, signal }: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<OriginResult> {
  if (signal?.aborted) return { status: 'unavailable', reason: 'failed' };
  if (point?.kind === 'place' && point.lat !== undefined && point.lng !== undefined) {
    return { status: 'ok', origin: { lat: point.lat, lng: point.lng } };
  }
  if (!refresh && warmOrigin()) {
    try {
      const perm = await getForegroundLocationPermission(false);
      if (perm?.status === 'granted' && (await locationServicesEnabled()) && !signal?.aborted) {
        const ready = warmOrigin();
        if (ready && (perm.android?.accuracy !== 'coarse' || warm?.approximatePermission)) {
          return { status: 'ok', origin: ready };
        }
      }
    } catch {
      // Retry through the shared location request when warm-up cannot be reused.
    }
  }
  const fix = await acquireRouteOrigin(refresh, false, signal);
  if (signal?.aborted) return { status: 'unavailable', reason: 'failed' };
  if (fix.kind !== 'ok') {
    return {
      status: 'unavailable',
      reason: fix.kind === 'denied' ? 'denied' : (fix.reason ?? 'failed'),
    };
  }
  if (fix.mapDisplayOnly || fix.accuracyM === null || fix.accuracyM > MAX_ORIGIN_ERROR_M) {
    return { status: 'unavailable', reason: 'location-too-imprecise' };
  }
  rememberRouteOrigin(fix);
  return { status: 'ok', origin: routeOrigin(fix) };
}

export function buildWalkRequest(
  origin: Coord,
  destination: Coord,
  settings: DeviceSettings,
  screenReaderOn: boolean,
  {
    level,
    profile = routeProfileOf(settings),
    maxAlternatives = ROUTE_PROFILE_MAX_ALTERNATIVES,
  }: {
    level?: RouteLevel;
    profile?: RouteProfileChoice;
    maxAlternatives?: number;
  } = {},
): ProfiledWalkRouteRequestInput {
  const options = routeRequestOptions(settings, screenReaderOn);
  return {
    origin,
    destination: { lat: destination.lat, lng: destination.lng },
    ...options,
    level: level ?? options.level,
    max_alternatives: maxAlternatives,
    ...(profile === 'CUSTOM' ? {} : { profile }),
  };
}

export async function calculateWalkRoutes(
  request: ProfiledWalkRouteRequestInput,
  signal?: AbortSignal,
): Promise<WalkRouteResponse> {
  if (signal?.aborted) throw new ApiError(0, 'aborted');
  const graph = await loadOfflineWalkingGraph(request.origin);
  if (signal?.aborted) throw new ApiError(0, 'aborted');
  try {
    return await routeOfflineWalkAsync(
      graph,
      { ...request, level: request.level ?? DEFAULT_ROUTE_LEVEL },
      signal,
    );
  } catch (error) {
    if (signal?.aborted) throw new ApiError(0, 'aborted');
    throw error;
  }
}

export const fetchEdgeGroupEvidence = (edgeGroupId: string, client: ApiClient = api) =>
  client.get(
    `/v1/edge-groups/${encodeURIComponent(edgeGroupId)}/evidence`,
    EdgeGroupEvidenceResponse,
  );
