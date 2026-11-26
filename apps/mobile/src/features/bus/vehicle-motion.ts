import type { RouteStopsResponse, RouteVehiclePositionsResponse } from '@modu/contracts';
import { localFrame, projectOnSegment, type LatLng } from '@modu/nav-core';

type VehicleObservation = RouteVehiclePositionsResponse['vehicles'][number];

type Motion = {
  pointAt: (elapsedMs: number) => LatLng;
  durationMs: number;
  routeOffsetAt?: (elapsedMs: number) => number;
};

export type VehicleArrivalHint = { stationId: string; fetchedAt: number; etaSeconds: number };

export type VehicleRouteGeometry = {
  lengthM: number;
  offsetOf: (point: LatLng, passedStopId?: string) => number | undefined;
  stopOffset: (stationId: string) => number | undefined;
  pointAt: (offsetM: number) => LatLng;
  forwardOnly?: boolean;
  variantId?: string;
  dir?: string;
  passedStopIds?: ReadonlySet<string>;
};

type VehicleSample = { latest: VehicleObservation; observedAt: number };
type VehicleRouteStop = Pick<RouteStopsResponse['stops'][number], 'station_id' | 'lat' | 'lng'> & {
  providerStopId?: string;
};
type RouteSection = { start: number; end: number };

export type VehicleMotionContext = {
  geometry?: VehicleRouteGeometry | null;
  routeGeometries?: readonly VehicleRouteGeometry[];
  observationHint?: (
    vehicle: VehicleObservation,
  ) => { variantId: string; dir?: string; passedStopId?: string } | undefined;
  arrival?: VehicleArrivalHint;
  unavailable?: boolean;
  pollAfterS?: number;
};

export type VehicleTrack = {
  latest: VehicleObservation;
  observedAt: number;
  receivedAt: number;
  missing: { since: number; until: number } | null;
  motion: Motion | null;
  correction: Motion | null;
  previousSample?: VehicleSample;
  motionGeometry?: VehicleRouteGeometry;
  motionArrivalKey?: string;
  pendingJump?: { observation: VehicleObservation; at: number; held: LatLng };
};

export type VehicleMotionPosition = VehicleObservation & { estimated: boolean };

export const VEHICLE_MOTION_TICK_MS = 1_000;
const MAX_VEHICLES_PER_ROUTE = 50;
const MAX_OBSERVATION_AGE_MS = 5 * 60_000;
const FUTURE_CLOCK_TOLERANCE_MS = 15_000;
const STALE_AFTER_MS = 30_000;
const MISSING_HOLD_MS = 75_000;
const UNAVAILABLE_HOLD_MS = 105_000;
const RETRY_GRACE_MS = 5_000;
const MAX_PROJECTION_MS = 8_000;
const MAX_PROJECTION_M = 50;
const ROUTE_POLL_DEFAULT_S = 30;
const MAX_ROUTE_PROJECTION_MS = 75_000;
const MAX_ROUTE_PROJECTION_M = 900;
const CORRECTION_MS = 3_000;
const CORRECTION_M_PER_S = 30;
const MAX_SHAPE_DISTANCE_M = 30;
const AMBIGUOUS_ROUTE_DISTANCE_M = 60;
const AMBIGUOUS_GPS_MARGIN_M = 5;
const MAX_ETA_AGE_MS = 45_000;
const MAX_ETA_DISTANCE_M = 600;
const MAX_SPEED_M_PER_S = 28;
const GPS_DISPLACEMENT_ALLOWANCE_M = 65;
const MIN_MOVEMENT_M = 8;
const MIN_SAMPLE_INTERVAL_MS = 3_000;
const MAX_SAMPLE_INTERVAL_MS = 90_000;

function validCoordinates(point: LatLng): boolean {
  return Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}

export function prepareVehicleRouteGeometry(
  route:
    | {
        shape: Pick<NonNullable<RouteStopsResponse['shape']>, 'coordinates'> | null;
        stops: readonly VehicleRouteStop[];
      }
    | null
    | undefined,
  options?: {
    forwardOnly?: boolean;
    variantId?: string;
    dir?: string;
    passedStopIds?: readonly string[];
  },
): VehicleRouteGeometry | null {
  const coordinates = route?.shape?.coordinates;
  if (!coordinates?.length) return null;
  const [lng, lat] = coordinates[0]!;
  if (!validCoordinates({ lat, lng })) return null;
  const frame = localFrame({ lat, lng });
  const points = [{ x: 0, y: 0, offset: 0 }];
  for (const [lng, lat] of coordinates.slice(1)) {
    if (!validCoordinates({ lat, lng })) return null;
    const point = frame.toXY({ lat, lng });
    const last = points.at(-1)!;
    const length = Math.hypot(point.x - last.x, point.y - last.y);
    if (length > 0) points.push({ ...point, offset: last.offset + length });
  }
  if (points.length < 2) return null;
  const lengthM = points.at(-1)!.offset;
  const stopOffsets = new Map<string, number | undefined>();
  const sectionsByStop = new Map<string, RouteSection | undefined>();

  function projectOffset(point: LatLng, section?: RouteSection): number | undefined {
    const p = frame.toXY(point);
    let bestDistance = Infinity;
    let bestOffset = 0;
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1]!;
      const b = points[index]!;
      if (section && (b.offset < section.start || a.offset > section.end)) continue;
      const { t, d } = projectOnSegment(p, a, b);
      const offset = a.offset + (b.offset - a.offset) * t;
      if (d < bestDistance && (!section || (offset >= section.start && offset <= section.end))) {
        bestDistance = d;
        bestOffset = offset;
      }
    }
    if (bestDistance > MAX_SHAPE_DISTANCE_M) return undefined;
    // A parallel section or repeated loop can be as close as the correct road.
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1]!;
      const b = points[index]!;
      if (section && (b.offset < section.start || a.offset > section.end)) continue;
      if (
        a.offset >= bestOffset - AMBIGUOUS_ROUTE_DISTANCE_M &&
        b.offset <= bestOffset + AMBIGUOUS_ROUTE_DISTANCE_M
      )
        continue;
      const { t, d } = projectOnSegment(p, a, b);
      const otherOffset = a.offset + (b.offset - a.offset) * t;
      if (section && (otherOffset < section.start || otherOffset > section.end)) continue;
      if (
        d <= bestDistance + AMBIGUOUS_GPS_MARGIN_M &&
        Math.abs(otherOffset - bestOffset) > AMBIGUOUS_ROUTE_DISTANCE_M
      )
        return undefined;
    }
    return bestOffset;
  }

  function offsetOf(point: LatLng, passedStopId?: string): number | undefined {
    const direct = projectOffset(point);
    if (direct !== undefined || !passedStopId || !route) return direct;
    if (!sectionsByStop.has(passedStopId)) {
      const index = route.stops.findIndex((stop) => stop.providerStopId === passedStopId);
      const unique =
        index !== -1 &&
        !route.stops.some((stop, i) => i > index && stop.providerStopId === passedStopId);
      // A unique passed stop and its next stop can locate a fix on a repeated part of the path.
      const next = unique ? route.stops[index + 1] : undefined;
      const start = next ? projectOffset(route.stops[index]!) : undefined;
      const end = next ? projectOffset(next) : undefined;
      sectionsByStop.set(
        passedStopId,
        start !== undefined && end !== undefined && end > start ? { start, end } : undefined,
      );
    }
    const section = sectionsByStop.get(passedStopId);
    return section ? projectOffset(point, section) : undefined;
  }

  function stopOffset(stationId: string): number | undefined {
    if (!stopOffsets.has(stationId)) {
      const matches = route?.stops.filter((stop) => stop.station_id === stationId) ?? [];
      stopOffsets.set(stationId, matches.length === 1 ? offsetOf(matches[0]!) : undefined);
    }
    return stopOffsets.get(stationId);
  }

  function pointAt(offsetM: number): LatLng {
    let low = 0;
    let high = points.length - 1;
    const offset = Math.max(0, Math.min(lengthM, offsetM));
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (points[middle]!.offset > offset) high = middle;
      else low = middle;
    }
    const a = points[low]!;
    const b = points[high]!;
    const ratio = (offset - a.offset) / (b.offset - a.offset);
    return frame.toLatLng({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio });
  }

  return {
    lengthM,
    offsetOf,
    stopOffset,
    pointAt,
    forwardOnly: options?.forwardOnly,
    variantId: options?.variantId,
    dir: options?.dir,
    passedStopIds: options?.passedStopIds ? new Set(options.passedStopIds) : undefined,
  };
}

function expiresAt(track: VehicleTrack): number {
  return Math.min(track.observedAt + MAX_OBSERVATION_AGE_MS, track.missing?.until ?? Infinity);
}

function routeProjectionWindow(pollAfterS = ROUTE_POLL_DEFAULT_S): number {
  // Allow the next poll and a short interruption. Never extend this when an old fix repeats.
  return Math.min(MAX_ROUTE_PROJECTION_MS, Math.max(30_000, pollAfterS * 2_000 + RETRY_GRACE_MS));
}

function observedOffset(
  geometry: VehicleRouteGeometry,
  observation: VehicleObservation,
  context: VehicleMotionContext,
) {
  return geometry.offsetOf(observation, context.observationHint?.(observation)?.passedStopId);
}

function arrivalAlongRoute(
  geometry: VehicleRouteGeometry,
  from: number,
  now: number,
  arrival?: VehicleArrivalHint,
) {
  if (!arrival) return null;
  const age = now - arrival.fetchedAt;
  const remaining = arrival.etaSeconds * 1_000 - age;
  if (age < 0 || age > MAX_ETA_AGE_MS || remaining < 1_000) return null;
  const stop = geometry.stopOffset(arrival.stationId);
  if (stop === undefined) return null;
  const delta = stop - from;
  const distance = Math.abs(delta);
  const rate = distance / remaining;
  if (
    distance < MIN_MOVEMENT_M ||
    distance > MAX_ETA_DISTANCE_M ||
    rate * 1_000 > MAX_SPEED_M_PER_S
  )
    return null;
  return { direction: Math.sign(delta), distance, rate };
}

function predictMotion(
  previous: VehicleSample | undefined,
  latest: VehicleObservation,
  observedAt: number,
  receivedAt: number,
  geometry: VehicleRouteGeometry | undefined,
  arrival: VehicleArrivalHint | undefined,
  context: VehicleMotionContext,
): Motion | null {
  const interval = previous ? observedAt - previous.observedAt : 0;
  const age = Math.max(0, receivedAt - observedAt);
  if (
    previous &&
    (interval < MIN_SAMPLE_INTERVAL_MS ||
      interval > MAX_SAMPLE_INTERVAL_MS ||
      (previous.latest.direction &&
        latest.direction &&
        previous.latest.direction !== latest.direction))
  ) {
    return null;
  }

  if (geometry) {
    const window = routeProjectionWindow(context.pollAfterS) - age;
    if (window <= 0) return null;
    const to = observedOffset(geometry, latest, context);
    if (to === undefined) return null;
    const eta = arrivalAlongRoute(geometry, to, receivedAt, arrival);
    let direction = eta?.direction ?? 0;
    let rate = eta?.rate ?? 0;
    if (previous) {
      const from = observedOffset(geometry, previous.latest, context);
      if (from === undefined) return null;
      const delta = to - from;
      rate = Math.abs(delta) / interval;
      if (Math.abs(delta) < MIN_MOVEMENT_M || rate * 1_000 > MAX_SPEED_M_PER_S) return null;
      direction = Math.sign(delta);
    }
    if (!direction || !rate || (geometry.forwardOnly && direction < 0)) return null;
    const etaAhead = eta?.direction === direction ? eta : null;
    if (etaAhead && etaAhead.rate >= rate * 0.5 && etaAhead.rate <= rate * 1.5)
      rate = etaAhead.rate;
    const limit = Math.min(
      direction > 0 ? geometry.lengthM - to : to,
      MAX_ROUTE_PROJECTION_M,
      etaAhead?.distance ?? Infinity,
    );
    const durationMs = Math.min(window, Math.ceil(limit / rate));
    if (durationMs <= 0) return null;
    const routeOffsetAt = (ms: number) => to + direction * Math.min(limit, rate * ms);
    return {
      pointAt: (ms) => geometry.pointAt(routeOffsetAt(ms)),
      durationMs,
      routeOffsetAt,
    };
  }

  if (!previous || age >= MAX_PROJECTION_MS) return null;

  const { x, y } = localFrame(previous.latest).toXY(latest);
  const distance = Math.hypot(x, y);
  const speed = (distance / interval) * 1000;
  if (distance < MIN_MOVEMENT_M || speed > MAX_SPEED_M_PER_S) return null;

  const duration = Math.min(MAX_PROJECTION_MS - age, (MAX_PROJECTION_M / speed) * 1000);
  const durationMs = Math.floor(duration / VEHICLE_MOTION_TICK_MS) * VEHICLE_MOTION_TICK_MS;
  const latPerMs = (latest.lat - previous.latest.lat) / interval;
  const lngPerMs = (latest.lng - previous.latest.lng) / interval;
  const limit = {
    lat: latest.lat + latPerMs * durationMs,
    lng: latest.lng + lngPerMs * durationMs,
  };
  return durationMs > 0 && validCoordinates(limit)
    ? {
        durationMs,
        pointAt: (ms) => ({ lat: latest.lat + latPerMs * ms, lng: latest.lng + lngPerMs * ms }),
      }
    : null;
}

function motionGeometryFor(
  latest: VehicleObservation,
  previous: VehicleSample | undefined,
  arrival: VehicleArrivalHint | undefined,
  context: VehicleMotionContext,
): VehicleRouteGeometry | undefined {
  const hint = context.observationHint?.(latest);
  let paths = context.routeGeometries?.filter((path) => !hint || path.variantId === hint.variantId);
  if (!paths?.length) return hint ? undefined : (context.geometry ?? undefined);
  if (hint?.dir) {
    const direction = paths.filter((path) => path.dir === hint.dir);
    if (direction.length) paths = direction;
  }
  const at = localFrame(latest);
  const matches = paths.flatMap((path) => {
    const end = observedOffset(path, latest, context);
    const start = previous ? observedOffset(path, previous.latest, context) : undefined;
    if (end === undefined || (previous && start === undefined)) return [];
    const delta = start === undefined ? 0 : end - start;
    if (path.forwardOnly && delta < -MIN_MOVEMENT_M) return [];
    const { x, y } = at.toXY(path.pointAt(end));
    return [
      {
        path,
        error: Math.hypot(x, y),
        passedStop: Boolean(hint?.passedStopId && path.passedStopIds?.has(hint.passedStopId)),
        etaAhead: arrival && (path.stopOffset(arrival.stationId) ?? -Infinity) > end,
      },
    ];
  });
  if (matches.length === 1) return matches[0]!.path;
  const byStop = matches.filter((match) => match.passedStop);
  if (byStop.length === 1) return byStop[0]!.path;
  const eligible = byStop.length ? byStop : matches;
  if (!previous && arrival) {
    const toArrival = eligible.filter((match) => match.etaAhead);
    if (toArrival.length === 1) return toArrival[0]!.path;
  }
  eligible.sort((a, b) => a.error - b.error);
  const [closest, other] = eligible;
  return closest && (!other || other.error - closest.error > AMBIGUOUS_GPS_MARGIN_M)
    ? closest.path
    : undefined;
}

function displayPosition(track: VehicleTrack, now: number) {
  if (track.pendingJump) return { point: track.pendingJump.held, estimated: true };
  const elapsed = Math.max(0, now - track.receivedAt);
  const step = Math.floor(elapsed / VEHICLE_MOTION_TICK_MS) * VEHICLE_MOTION_TICK_MS;
  if (track.correction && step < track.correction.durationMs) {
    return { point: track.correction.pointAt(step), estimated: true };
  }
  const predictedMs = Math.min(step, track.motion?.durationMs ?? 0);
  return {
    point: track.motion && predictedMs > 0 ? track.motion.pointAt(predictedMs) : track.latest,
    estimated:
      predictedMs > 0 || track.missing !== null || now >= track.observedAt + STALE_AFTER_MS,
  };
}

function routeCorrection(
  previous: VehicleTrack,
  latest: VehicleObservation,
  observedAt: number,
  motion: Motion | null,
  receivedAt: number,
  geometry: VehicleRouteGeometry,
  context: VehicleMotionContext,
): Motion | null {
  const interval = observedAt - previous.observedAt;
  const age = receivedAt - observedAt;
  // The sample window limits forecasting. A later measured fix can still correct the marker.
  if (
    previous.latest.direction !== latest.direction ||
    interval <= 0 ||
    age < 0 ||
    age >= MAX_ROUTE_PROJECTION_MS
  )
    return null;

  const before = displayPosition(previous, receivedAt);
  const previousFix = observedOffset(geometry, previous.latest, context);
  const newFix = observedOffset(geometry, latest, context);
  if (previousFix === undefined || newFix === undefined) return null;
  if (Math.abs(newFix - previousFix) * 1_000 > MAX_SPEED_M_PER_S * interval) return null;
  return smoothAlongRoute(
    before,
    motion,
    geometry,
    newFix,
    before.point === previous.latest ? previousFix : undefined,
  );
}

function smoothAlongRoute(
  before: ReturnType<typeof displayPosition>,
  motion: Motion | null,
  geometry: VehicleRouteGeometry,
  latestOffset: number | undefined,
  from = geometry.offsetOf(before.point),
): Motion | null {
  if (from === undefined || latestOffset === undefined) return null;
  const distance = Math.abs(latestOffset - from);
  if (
    (distance < MIN_MOVEMENT_M && (!before.estimated || !motion)) ||
    distance > MAX_ROUTE_PROJECTION_M
  )
    return null;
  const durationMs = Math.max(CORRECTION_MS, Math.ceil(distance / CORRECTION_M_PER_S) * 1_000);
  const to = motion?.routeOffsetAt?.(Math.min(durationMs, motion.durationMs)) ?? latestOffset;
  return {
    durationMs,
    pointAt: (ms) =>
      ms === 0 ? before.point : geometry.pointAt(from + ((to - from) * ms) / durationMs),
  };
}

function gpsCorrection(
  previous: VehicleTrack,
  latest: VehicleObservation,
  observedAt: number,
  receivedAt: number,
): Motion | null {
  const interval = observedAt - previous.observedAt;
  if (
    interval <= 0 ||
    receivedAt - observedAt >= STALE_AFTER_MS ||
    previous.latest.direction !== latest.direction ||
    displayPosition(previous, receivedAt).point !== previous.latest
  )
    return null;
  const start = previous.latest;
  const { x, y } = localFrame(start).toXY(latest);
  const distance = Math.hypot(x, y);
  if (
    distance < MIN_MOVEMENT_M ||
    distance > MAX_PROJECTION_M ||
    distance * 1_000 > MAX_SPEED_M_PER_S * interval
  )
    return null;

  // Replay only the short distance between measured fixes when the route cannot be matched.
  return {
    durationMs: CORRECTION_MS,
    pointAt: (ms) => ({
      lat: start.lat + (latest.lat - start.lat) * (ms / CORRECTION_MS),
      lng: start.lng + (latest.lng - start.lng) * (ms / CORRECTION_MS),
    }),
  };
}

const arrivalKey = (arrival: VehicleArrivalHint | undefined) =>
  arrival && `${arrival.stationId}:${arrival.fetchedAt}:${arrival.etaSeconds}`;

export function refreshVehicleMotion(
  tracks: readonly VehicleTrack[],
  now: number,
  context: VehicleMotionContext,
): VehicleTrack[] {
  const active = tracks.filter((track) => now < expiresAt(track));
  const arrival = active.length === 1 ? context.arrival : undefined;
  const key = arrivalKey(arrival);
  return tracks.map((track) => {
    if (track.pendingJump || now >= expiresAt(track)) return track;
    const geometry = motionGeometryFor(track.latest, track.previousSample, arrival, context);
    if (!geometry) return track;
    const newEta = !track.previousSample && !track.motion && key !== track.motionArrivalKey;
    if (geometry === track.motionGeometry && !newEta) return track;
    const motion = predictMotion(
      track.previousSample,
      track.latest,
      track.observedAt,
      now,
      geometry,
      arrival,
      context,
    );
    if (!motion) return { ...track, motionGeometry: geometry, motionArrivalKey: key };
    return {
      ...track,
      receivedAt: now,
      motion,
      correction: smoothAlongRoute(
        displayPosition(track, now),
        motion,
        geometry,
        observedOffset(geometry, track.latest, context),
      ),
      motionGeometry: geometry,
      motionArrivalKey: key,
    };
  });
}

function plausibleDisplacement(from: LatLng, to: LatLng, elapsedMs: number): boolean {
  const { x, y } = localFrame(from).toXY(to);
  return Math.hypot(x, y) <= GPS_DISPLACEMENT_ALLOWANCE_M + (MAX_SPEED_M_PER_S * elapsedMs) / 1_000;
}

// Only provider observations can update the track. A projected position is read-only display data.
export function mergeVehicleTracks(
  previous: readonly VehicleTrack[],
  next: readonly VehicleObservation[],
  receivedAt: number,
  context: VehicleMotionContext = {},
): VehicleTrack[] {
  if (!Number.isFinite(receivedAt)) return [];
  const past = new Map(previous.map((track) => [track.latest.id, track]));
  const observed = new Map<string, VehicleTrack>();
  // The stop feed reports a route ETA, never a vehicle ID. Don't assign it among several buses.
  const arrival =
    next.length === 1 &&
    previous.every((track) => track.latest.id === next[0]!.id || receivedAt >= expiresAt(track))
      ? context.arrival
      : undefined;
  for (const latest of next) {
    const observedAt = Date.parse(latest.observed_at);
    if (
      !latest.id ||
      !validCoordinates(latest) ||
      !Number.isFinite(observedAt) ||
      observedAt > receivedAt + FUTURE_CLOCK_TOLERANCE_MS ||
      receivedAt >= observedAt + MAX_OBSERVATION_AGE_MS
    ) {
      continue;
    }

    const alreadyObserved = observed.get(latest.id);
    if (alreadyObserved && observedAt <= alreadyObserved.observedAt) continue;
    const prior = past.get(latest.id);
    if (prior && observedAt <= prior.observedAt) {
      if (
        observedAt === prior.observedAt &&
        receivedAt < expiresAt(prior) &&
        prior.latest.lat === latest.lat &&
        prior.latest.lng === latest.lng
      ) {
        observed.set(latest.id, {
          ...prior,
          latest,
          missing: null,
          motion: prior.latest.direction === latest.direction ? prior.motion : null,
          correction: prior.latest.direction === latest.direction ? prior.correction : null,
        });
      }
      continue;
    }

    let continuing = prior && receivedAt < expiresAt(prior) ? prior : undefined;
    if (continuing) {
      const elapsed = observedAt - continuing.observedAt;
      if (
        elapsed <= MAX_SAMPLE_INTERVAL_MS &&
        !plausibleDisplacement(continuing.latest, latest, elapsed)
      ) {
        const pending = continuing.pendingJump;
        const confirmationAge = pending ? observedAt - pending.at : Infinity;
        if (
          pending &&
          confirmationAge >= MIN_SAMPLE_INTERVAL_MS &&
          confirmationAge <= MAX_SAMPLE_INTERVAL_MS &&
          plausibleDisplacement(pending.observation, latest, confirmationAge)
        ) {
          // A second fix confirms relocation. Resume at that fix without inventing a path there.
          continuing = undefined;
        } else {
          // A single impossible displacement must not move the marker or reset its expiry.
          observed.set(latest.id, {
            ...continuing,
            motion: null,
            correction: null,
            pendingJump:
              pending && observedAt <= pending.at
                ? pending
                : {
                    observation: latest,
                    at: observedAt,
                    held: displayPosition(continuing, receivedAt).point,
                  },
          });
          continue;
        }
      }
    }
    const variant = context.observationHint?.(latest)?.variantId;
    const lastVariant = continuing && context.observationHint?.(continuing.latest)?.variantId;
    const previousSample =
      continuing && (!variant || !lastVariant || variant === lastVariant)
        ? { latest: continuing.latest, observedAt: continuing.observedAt }
        : undefined;
    const geometry = motionGeometryFor(latest, previousSample, arrival, context);
    const needsRoute = Boolean(variant || context.geometry || context.routeGeometries?.length);
    const motion =
      geometry || !needsRoute
        ? predictMotion(previousSample, latest, observedAt, receivedAt, geometry, arrival, context)
        : null;
    observed.set(latest.id, {
      latest,
      observedAt,
      receivedAt,
      missing: null,
      motion,
      previousSample,
      motionGeometry: geometry,
      motionArrivalKey: arrivalKey(arrival),
      correction:
        continuing && previousSample && geometry
          ? routeCorrection(continuing, latest, observedAt, motion, receivedAt, geometry, context)
          : continuing && previousSample && needsRoute && !motion
            ? gpsCorrection(continuing, latest, observedAt, receivedAt)
            : null,
    });
  }

  const tracks = [...observed.values()];
  const expired: VehicleTrack[] = [];
  for (const track of previous) {
    if (tracks.length >= MAX_VEHICLES_PER_ROUTE) break;
    if (observed.has(track.latest.id) || receivedAt >= track.observedAt + MAX_OBSERVATION_AGE_MS)
      continue;
    if (receivedAt >= expiresAt(track)) {
      // Remember the last timestamp until the supplier can no longer return it. A cached
      // duplicate otherwise resurrects the marker after its missing-response grace ended.
      expired.push(track);
      continue;
    }
    const holdMs = Math.max(
      context.unavailable ? UNAVAILABLE_HOLD_MS : MISSING_HOLD_MS,
      (context.pollAfterS ?? 0) * 2_000 + RETRY_GRACE_MS,
    );
    const since = track.missing?.since ?? receivedAt;
    const until = Math.max(track.missing?.until ?? 0, since + holdMs);
    tracks.push({ ...track, missing: { since, until } });
  }
  return tracks.concat(expired).slice(0, MAX_VEHICLES_PER_ROUTE);
}

export function vehicleTrackPositions(
  tracks: readonly VehicleTrack[],
  now: number,
): VehicleMotionPosition[] {
  if (!Number.isFinite(now)) return [];
  const positions: VehicleMotionPosition[] = [];
  for (const track of tracks) {
    if (now >= expiresAt(track)) continue;
    const { point, estimated } = displayPosition(track, now);
    positions.push({
      ...track.latest,
      lat: point.lat,
      lng: point.lng,
      estimated,
    });
  }
  return positions;
}

export function vehicleTrackNextUpdateAt(
  tracks: readonly VehicleTrack[],
  now: number,
): number | undefined {
  if (!Number.isFinite(now)) return undefined;
  let next = Infinity;
  for (const track of tracks) {
    const expiry = expiresAt(track);
    if (now >= expiry) continue;
    next = Math.min(next, expiry);
    const motionDuration = Math.max(
      track.motion?.durationMs ?? 0,
      track.correction?.durationMs ?? 0,
    );
    if (now < track.receivedAt + motionDuration) {
      const elapsed = Math.max(0, now - track.receivedAt);
      const nextStep = Math.floor(elapsed / VEHICLE_MOTION_TICK_MS) + 1;
      next = Math.min(next, track.receivedAt + nextStep * VEHICLE_MOTION_TICK_MS);
    } else if (!track.motion && track.missing === null) {
      const staleAt = track.observedAt + STALE_AFTER_MS;
      if (now < staleAt) next = Math.min(next, staleAt);
    }
  }
  return Number.isFinite(next) ? next : undefined;
}
