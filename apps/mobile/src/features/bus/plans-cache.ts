import type { TransitJourney, TransitPlanRequest } from '@modu/contracts';
import { distanceM } from '../map/geo.ts';
import type { Coord } from '../routes/request.ts';
import type { TripPoint } from '../search/stores.ts';
import { fetchTransitJourneys, fetchTransitPlans } from './api.ts';

export const PREFETCH_TTL_MS = 120_000;
const ORIGIN_REUSE_DISTANCE_M = 10;

type PlanOptions = Omit<Partial<TransitPlanRequest>, 'origin' | 'destination' | 'max_plans'>;
export type TransitFilter = 'ALL' | TransitJourney['mode'];

interface Entry<Result> {
  key: string;
  origin: Coord;
  at: number;
  promise: Promise<Result>;
}

function createCache<Body, Result>(
  fetchResult: (body: Body) => Promise<Result>,
  keepResult: (value: Result) => boolean,
) {
  let entry: Entry<Result> | null = null;

  function read(key: string, now: number) {
    return entry?.key === key && now >= entry.at && now - entry.at < PREFETCH_TTL_MS ? entry : null;
  }

  function request(key: string, origin: Coord, body: Body, now: number = Date.now()) {
    const previous = read(key, now);
    if (previous && distanceM(previous.origin, origin) <= ORIGIN_REUSE_DISTANCE_M)
      return previous.promise;

    const pending = { key, origin, at: now, promise: fetchResult(body) };
    entry = pending;
    const discard = () => {
      if (entry === pending) entry = null;
    };
    void pending.promise.then((value) => {
      if (!keepResult(value)) discard();
    }, discard);
    return pending.promise;
  }

  return {
    read,
    request,
    invalidate(key?: string) {
      if (key === undefined || entry?.key === key) entry = null;
    },
  };
}

const plans = createCache(fetchTransitPlans, (response) => response.source_mode === 'live');
const journeys = createCache(fetchTransitJourneys, (response) => response.status === 'ok');
let selection: { key: string; filter: TransitFilter } | null = null;

export const PLAN_COUNT = 3;

export function transitTripKey(
  origin: TripPoint | null,
  destination: { lat: number; lng: number },
  options: PlanOptions,
): string {
  const from =
    origin?.kind === 'place' && origin.lat !== undefined && origin.lng !== undefined
      ? [origin.lat, origin.lng]
      : 'here';
  return JSON.stringify([from, destination.lat, destination.lng, options]);
}

export function transitPlanBody(
  origin: Coord,
  destination: { lat: number; lng: number },
  options: PlanOptions,
): Partial<TransitPlanRequest> {
  return {
    origin,
    destination: { lat: destination.lat, lng: destination.lng },
    ...options,
    max_plans: PLAN_COUNT,
  };
}

export function prefetchTransitPlans(
  key: string,
  origin: Coord,
  body: Partial<TransitPlanRequest>,
  now: number = Date.now(),
): void {
  if (!plans.read(key, now)) void plans.request(key, origin, body, now);
}

export function takePrefetchedPlans(key: string, now: number = Date.now()) {
  const entry = plans.read(key, now);
  return entry ? { origin: entry.origin, promise: entry.promise } : null;
}

export function resetTransitPrefetch(): void {
  plans.invalidate();
}

export function requestTransitComparison(
  key: string,
  origin: Coord,
  destination: { lat: number; lng: number },
  options: PlanOptions,
) {
  const from = { lat: origin.lat, lng: origin.lng };
  return {
    plans: plans.request(key, origin, transitPlanBody(origin, destination, options)),
    journeys: journeys.request(key, origin, { origin: from, destination }),
  };
}

export function invalidateTransitComparison(key: string): void {
  plans.invalidate(key);
  journeys.invalidate(key);
}

export function rememberedTransitFilter(
  key: string | null,
  fallback: TransitFilter = 'ALL',
): TransitFilter {
  return selection?.key === key ? selection.filter : fallback;
}

export function rememberTransitFilter(key: string, filter: TransitFilter): void {
  selection = { key, filter };
}
