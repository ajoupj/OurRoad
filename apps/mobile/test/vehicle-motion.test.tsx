import type { RouteStopsResponse } from '@modu/contracts';
import { localFrame } from '@modu/nav-core';
import {
  mergeVehicleTracks,
  prepareVehicleRouteGeometry,
  refreshVehicleMotion,
  vehicleTrackNextUpdateAt,
  vehicleTrackPositions,
} from '../src/features/bus/vehicle-motion.ts';

const NOW = Date.parse('2026-11-25T03:00:00Z');
const POINT = { lat: 35.1802, lng: 128.1077 };
const frame = localFrame(POINT);

function observation(ms: number, eastM = 0, id = 'bus-1', direction = '진주역', northM = 0) {
  return {
    id,
    ...frame.toLatLng({ x: eastM, y: northM }),
    observed_at: new Date(ms).toISOString(),
    low_floor: true,
    direction,
  };
}

function geometry(
  coordinates: [number, number][],
  stopEast = 130,
  options?: Parameters<typeof prepareVehicleRouteGeometry>[1],
) {
  const route: RouteStopsResponse = {
    route_id: 'JJB1',
    route_no: '1',
    reference_synced_at: new Date(NOW).toISOString(),
    stops: [
      {
        seq: 1,
        station_id: 'stop',
        name: '정류장',
        turn_point: false,
        ...frame.toLatLng({ x: stopEast, y: 0 }),
      },
    ],
    shape: {
      coordinates: coordinates.map(([x, y]) => {
        const { lat, lng } = frame.toLatLng({ x, y });
        return [lng, lat];
      }),
      synced_at: new Date(NOW).toISOString(),
    },
  };
  return prepareVehicleRouteGeometry(route, options)!;
}

test('projects from two recent GPS readings and stops at fifty metres', () => {
  const first = observation(NOW - 8_000);
  const last = observation(NOW, 80);
  const tracks = mergeVehicleTracks(mergeVehicleTracks([], [first], NOW - 8_000), [last], NOW);

  expect(vehicleTrackPositions(tracks, NOW)).toEqual([{ ...last, estimated: false }]);
  expect(vehicleTrackPositions(tracks, NOW + 40)).toEqual([{ ...last, estimated: false }]);
  expect(vehicleTrackNextUpdateAt(tracks, NOW + 40)).toBe(NOW + 1_000);
  const moved = vehicleTrackPositions(tracks, NOW + 1_000)[0]!;
  const stopped = vehicleTrackPositions(tracks, NOW + 8_000)[0]!;
  const frame = localFrame(last);
  expect(frame.toXY(moved).x).toBeCloseTo(10);
  expect(frame.toXY(stopped).x).toBeGreaterThanOrEqual(39);
  expect(frame.toXY(stopped).x).toBeLessThanOrEqual(50);
  expect(moved).toMatchObject({ observed_at: last.observed_at, estimated: true });
  expect(vehicleTrackPositions(tracks, NOW + 20_000)).toEqual([stopped]);
  expect(vehicleTrackNextUpdateAt(tracks, NOW)).toBe(NOW + 1_000);
  expect(vehicleTrackNextUpdateAt(tracks, NOW + 8_000)).toBe(NOW + 300_000);
});

test('does not project past eight seconds even with a slow believable speed', () => {
  const first = observation(NOW - 10_000);
  const last = observation(NOW, 20);
  const tracks = mergeVehicleTracks(mergeVehicleTracks([], [first], NOW - 10_000), [last], NOW);
  const stopped = vehicleTrackPositions(tracks, NOW + 9_000)[0]!;
  expect(localFrame(last).toXY(stopped).x).toBeCloseTo(16);
  expect(vehicleTrackPositions(tracks, NOW + 30_000)).toEqual([stopped]);
});

test('holds a single measured point through a short outage, then expires it', () => {
  const row = observation(NOW);
  let tracks = mergeVehicleTracks([], [row], NOW);
  tracks = mergeVehicleTracks(tracks, [], NOW + 5_000);
  tracks = mergeVehicleTracks(tracks, [], NOW + 30_000);

  expect(vehicleTrackPositions(tracks, NOW + 31_000)).toEqual([{ ...row, estimated: true }]);
  expect(vehicleTrackNextUpdateAt(tracks, NOW + 31_000)).toBe(NOW + 80_000);
  expect(vehicleTrackPositions(tracks, NOW + 79_999)).toEqual([{ ...row, estimated: true }]);
  expect(vehicleTrackPositions(tracks, NOW + 80_000)).toEqual([]);
  expect(vehicleTrackNextUpdateAt(tracks, NOW + 80_000)).toBeUndefined();
});

test('ignores out-of-order GPS and receives duplicate timestamps without creating motion', () => {
  const row = observation(NOW);
  const tracks = mergeVehicleTracks([], [row], NOW);
  const older = mergeVehicleTracks(tracks, [observation(NOW - 10_000, 80)], NOW + 10_000);
  expect(vehicleTrackPositions(older, NOW + 11_000)).toEqual([{ ...row, estimated: true }]);
  const conflicting = mergeVehicleTracks(tracks, [observation(NOW, 80)], NOW + 10_000);
  expect(vehicleTrackPositions(conflicting, NOW + 11_000)).toEqual([{ ...row, estimated: true }]);

  const repeated = mergeVehicleTracks(tracks, [row], NOW + 299_000);
  expect(vehicleTrackPositions(repeated, NOW + 299_999)).toEqual([{ ...row, estimated: true }]);
  expect(vehicleTrackPositions(repeated, NOW + 300_000)).toEqual([]);
});

test('an old GPS sample cannot repeatedly resurrect a vehicle after it has expired', () => {
  const first = observation(NOW);
  let tracks = mergeVehicleTracks([], [first], NOW);
  tracks = mergeVehicleTracks(tracks, [], NOW + 30_000);
  tracks = mergeVehicleTracks(tracks, [], NOW + 120_000);
  for (const elapsed of [150_000, 180_000]) {
    tracks = mergeVehicleTracks(tracks, [first], NOW + elapsed);
    expect(vehicleTrackPositions(tracks, NOW + elapsed)).toEqual([]);
    expect(vehicleTrackNextUpdateAt(tracks, NOW + elapsed)).toBeUndefined();
  }
  expect(mergeVehicleTracks(tracks, [first], NOW + 300_000)).toEqual([]);
  const resumed = observation(NOW + 210_000, 100);
  const recovered = mergeVehicleTracks(tracks, [resumed], NOW + 210_000);
  expect(vehicleTrackPositions(recovered, NOW + 210_000)).toEqual([
    { ...resumed, estimated: false },
  ]);
});

test('keeps actual coordinates for stationary, old, fast, or reversed observations', () => {
  const first = observation(NOW - 10_000);
  const tracks = mergeVehicleTracks([], [first], NOW - 10_000);
  for (const [last, receivedAt] of [
    [observation(NOW), NOW],
    [observation(NOW, 80), NOW + 9_000],
    [observation(NOW, 330), NOW],
    [observation(NOW, 80, 'bus-1', '시청'), NOW],
    [observation(NOW, 80, 'another-bus'), NOW],
  ] as const) {
    const result = mergeVehicleTracks(tracks, [last], receivedAt);
    expect(
      vehicleTrackPositions(result, receivedAt + 1_000).find(({ id }) => id === last.id),
    ).toEqual({ ...last, estimated: false });
    expect(vehicleTrackNextUpdateAt(result, receivedAt + 1_000)).toBe(NOW + 30_000);
  }
});

test('moves around a route corner and applies the next GPS correction without a jump', () => {
  const shape = geometry([
    [0, 0],
    [50, 0],
    [50, 130],
  ]);
  const first = observation(NOW - 6_000);
  const last = observation(NOW, 30);
  const prior = mergeVehicleTracks([], [first], NOW - 6_000);
  const tracks = mergeVehicleTracks(prior, [last], NOW, { geometry: shape });

  const aroundCorner = frame.toXY(vehicleTrackPositions(tracks, NOW + 10_000)[0]!);
  expect(aroundCorner.x).toBeCloseTo(50);
  expect(aroundCorner.y).toBeCloseTo(30);
  const corrected = observation(NOW + 11_000, 49, 'bus-1', '진주역', 38);
  const missing = mergeVehicleTracks(tracks, [], NOW + 10_000, { geometry: shape });
  const updated = mergeVehicleTracks(missing, [corrected], NOW + 11_000, { geometry: shape });
  const before = vehicleTrackPositions(missing, NOW + 11_000)[0]!;
  expect(vehicleTrackPositions(updated, NOW + 11_000)[0]).toMatchObject({
    id: before.id,
    lat: before.lat,
    lng: before.lng,
    observed_at: corrected.observed_at,
    estimated: true,
  });
  const midway = frame.toXY(vehicleTrackPositions(updated, NOW + 12_000)[0]!);
  expect(midway.x).toBeCloseTo(50);
  expect(midway.y).toBeGreaterThan(35);
  expect(vehicleTrackNextUpdateAt(updated, NOW + 11_000)).toBe(NOW + 12_000);
});

test('moves from the first measured point through a plausible 30-second GPS update on the route', () => {
  const shape = geometry([
    [0, 0],
    [500, 0],
  ]);
  const first = observation(NOW - 30_000, 10);
  const last = observation(NOW, 260);
  const prior = mergeVehicleTracks([], [first], NOW - 30_000);
  const updated = mergeVehicleTracks(prior, [last], NOW, { geometry: shape });

  expect(vehicleTrackPositions(updated, NOW)).toEqual([
    { ...last, lat: first.lat, lng: first.lng, estimated: true },
  ]);
  const halfway = frame.toXY(vehicleTrackPositions(updated, NOW + 4_000)[0]!);
  const arrived = frame.toXY(vehicleTrackPositions(updated, NOW + 9_000)[0]!);
  expect(halfway.x).toBeGreaterThan(100);
  expect(halfway.x).toBeLessThan(260);
  expect(arrived.x).toBeCloseTo(335);
  expect(updated[0]?.latest).toEqual(last);
});

test('continues along the actual route through one missed 30-second refresh', () => {
  const shape = geometry([
    [0, 0],
    [210, 0],
    [210, 600],
  ]);
  const prior = mergeVehicleTracks([], [observation(NOW - 30_000)], NOW - 30_000);
  const latest = observation(NOW, 120);
  const tracked = mergeVehicleTracks(prior, [latest], NOW, { geometry: shape, pollAfterS: 30 });
  const missed = mergeVehicleTracks(tracked, [], NOW + 30_000, { pollAfterS: 30 });
  const first = vehicleTrackPositions(missed, NOW + 31_000)[0]!;
  const later = vehicleTrackPositions(missed, NOW + 60_000)[0]!;

  expect(first).toMatchObject({ id: latest.id, estimated: true });
  expect(later).toMatchObject({ id: latest.id, observed_at: latest.observed_at, estimated: true });
  expect(frame.toXY(first).x).toBeCloseTo(210);
  expect(frame.toXY(later).x).toBeCloseTo(210);
  expect(frame.toXY(later).y - frame.toXY(first).y).toBeCloseTo(116);
  expect(vehicleTrackPositions(missed, NOW + 66_000)).toEqual(
    vehicleTrackPositions(missed, NOW + 74_000),
  );
});

test('uses the vehicle variant and GPS progression to select its inbound path', () => {
  const variantId = 'JJB-local-120-0';
  const outgoing = geometry(
    [
      [0, 0],
      [200, 0],
    ],
    130,
    { variantId, dir: '1', forwardOnly: true },
  );
  const incoming = geometry(
    [
      [200, 0],
      [0, 0],
    ],
    50,
    { variantId, dir: '2', forwardOnly: true },
  );
  const otherService = geometry(
    [
      [200, 1],
      [0, 1],
    ],
    50,
    {
      variantId: 'JJB-local-120-1',
      dir: '2',
      forwardOnly: true,
    },
  );
  const context = {
    geometry: outgoing,
    routeGeometries: [outgoing, otherService, incoming],
    observationHint: () => ({ variantId }),
  };
  const prior = mergeVehicleTracks([], [observation(NOW - 10_000, 100)], NOW - 10_000, context);
  const tracks = mergeVehicleTracks(prior, [observation(NOW, 80)], NOW, context);

  expect(frame.toXY(vehicleTrackPositions(tracks, NOW + 6_000)[0]!).x).toBeCloseTo(68);
  expect(tracks[0]?.motionGeometry).toBe(incoming);
});

test('uses the last passed stop to match a first fix where two paths run close together', () => {
  const variantId = 'JJB-local-120-0';
  const first = geometry(
    [
      [0, 0],
      [200, 0],
    ],
    130,
    {
      variantId,
      dir: '1',
      forwardOnly: true,
      passedStopIds: ['1001'],
    },
  );
  const second = geometry(
    [
      [0, 6],
      [200, 6],
    ],
    130,
    {
      variantId,
      dir: '2',
      forwardOnly: true,
      passedStopIds: ['1002'],
    },
  );
  const fix = observation(NOW, 30, 'bus-1', '진주역', 2);
  const tracks = mergeVehicleTracks([], [fix], NOW, {
    routeGeometries: [first, second],
    observationHint: () => ({ variantId, passedStopId: '1002' }),
    arrival: { stationId: 'stop', fetchedAt: NOW, etaSeconds: 20 },
  });
  const predicted = frame.toXY(vehicleTrackPositions(tracks, NOW + 10_000)[0]!);
  expect(predicted.x).toBeCloseTo(80);
  expect(predicted.y).toBeCloseTo(6);
});

test('starts when a previously missing route path arrives without resetting GPS freshness', () => {
  const variantId = 'JJB-local-120-0';
  const context = { observationHint: () => ({ variantId }) };
  const first = observation(NOW - 12_000, 15);
  const latest = observation(NOW, 75);
  const prior = mergeVehicleTracks([], [first], NOW - 12_000, context);
  const waiting = mergeVehicleTracks(prior, [latest], NOW, context);
  const shape = geometry(
    [
      [0, 0],
      [500, 0],
    ],
    130,
    { variantId, forwardOnly: true },
  );
  const ready = { ...context, routeGeometries: [shape] };
  const started = refreshVehicleMotion(waiting, NOW + 4_000, ready);
  const duplicate = mergeVehicleTracks(started, [latest], NOW + 8_000, ready);
  const repeated = refreshVehicleMotion(duplicate, NOW + 9_000, ready);

  expect(vehicleTrackPositions(waiting, NOW + 4_000)[0]).toMatchObject(latest);
  expect(frame.toXY(vehicleTrackPositions(repeated, NOW + 10_000)[0]!).x).toBeCloseTo(105);
  expect(repeated[0]?.latest.observed_at).toBe(latest.observed_at);
  expect(repeated[0]?.receivedAt).toBe(NOW + 4_000);
  expect(vehicleTrackPositions(repeated, NOW + 300_000)).toEqual([]);
});

test('holds stopped or old vehicles when route geometry arrives', () => {
  const variantId = 'JJB-local-120-0';
  const context = { observationHint: () => ({ variantId }) };
  const first = observation(NOW - 12_000, 30);
  const stopped = observation(NOW, 30);
  const prior = mergeVehicleTracks([], [first], NOW - 12_000, context);
  const waiting = mergeVehicleTracks(prior, [stopped], NOW, context);
  const shape = geometry(
    [
      [0, 0],
      [500, 0],
    ],
    130,
    { variantId, forwardOnly: true },
  );
  const ready = {
    ...context,
    routeGeometries: [shape],
    arrival: { stationId: 'stop', fetchedAt: NOW, etaSeconds: 20 },
  };

  expect(refreshVehicleMotion(waiting, NOW + 4_000, ready)[0]?.motion).toBeNull();
  const old = mergeVehicleTracks([], [first], NOW - 12_000, context);
  expect(refreshVehicleMotion(old, NOW + 95_000, ready)[0]?.motion).toBeNull();
});

test('brings an overshot bus back toward a late plausible GPS update without teleporting', () => {
  const shape = geometry([
    [0, 0],
    [2_000, 0],
  ]);
  const prior = mergeVehicleTracks([], [observation(NOW - 30_000, 100)], NOW - 30_000);
  const track = mergeVehicleTracks(prior, [observation(NOW, 460)], NOW, { geometry: shape });
  const at = NOW + 55_000;
  const before = vehicleTrackPositions(track, at)[0]!;
  const fix = observation(at, 500);
  const corrected = mergeVehicleTracks(track, [fix], at, { geometry: shape });
  const after = vehicleTrackPositions(corrected, at)[0]!;

  expect(frame.toXY(before).x).toBeGreaterThan(1_000);
  expect(after).toMatchObject({ lat: before.lat, lng: before.lng, observed_at: fix.observed_at });
  const midway = frame.toXY(vehicleTrackPositions(corrected, at + 5_000)[0]!).x;
  expect(midway).toBeLessThan(frame.toXY(before).x);
  expect(midway).toBeGreaterThan(500);
});

test('uses a fresh ETA on a matched route to move a single bus before its next GPS fix', () => {
  const shape = geometry([
    [0, 0],
    [200, 0],
  ]);
  const initial = observation(NOW, 30);
  const arrival = { stationId: 'stop', fetchedAt: NOW, etaSeconds: 20 };
  const tracked = mergeVehicleTracks([], [initial], NOW, { geometry: shape, arrival });

  expect(frame.toXY(vehicleTrackPositions(tracked, NOW + 10_000)[0]!).x).toBeCloseTo(80);
  expect(frame.toXY(vehicleTrackPositions(tracked, NOW + 25_000)[0]!).x).toBeCloseTo(130);
  const other = observation(NOW, 10, 'bus-2');
  const ambiguous = mergeVehicleTracks([], [initial, other], NOW, { geometry: shape, arrival });
  expect(vehicleTrackPositions(ambiguous, NOW + 10_000)[0]).toEqual({
    ...initial,
    estimated: false,
  });
});

test('does not teleport for an isolated or repeated implausible fix', () => {
  const first = observation(NOW - 30_000, 10);
  const jump = observation(NOW, 2_500);
  const prior = mergeVehicleTracks([], [first], NOW - 30_000);
  const pending = mergeVehicleTracks(prior, [jump], NOW);
  const duplicate = mergeVehicleTracks(pending, [jump], NOW + 15_000);

  expect(vehicleTrackPositions(pending, NOW)).toEqual([{ ...first, estimated: true }]);
  expect(vehicleTrackPositions(duplicate, NOW + 15_000)).toEqual([{ ...first, estimated: true }]);

  const normal = observation(NOW + 30_000, 240);
  const recovered = mergeVehicleTracks(duplicate, [normal], NOW + 30_000);
  expect(vehicleTrackPositions(recovered, NOW + 30_000)).toEqual([{ ...normal, estimated: false }]);
});

test('accepts a confirmed relocation without projecting between disconnected fixes', () => {
  const first = observation(NOW - 30_000, 10);
  const jump = observation(NOW, 2_500);
  const confirmed = observation(NOW + 30_000, 2_600);
  const prior = mergeVehicleTracks([], [first], NOW - 30_000);
  const pending = mergeVehicleTracks(prior, [jump], NOW);
  const updated = mergeVehicleTracks(pending, [confirmed], NOW + 30_000);

  expect(vehicleTrackPositions(updated, NOW + 35_000)).toEqual([
    { ...confirmed, estimated: false },
  ]);
});

test('uses ETA only with one tracked vehicle and stops guessing at the selected stop', () => {
  const shape = geometry([
    [0, 0],
    [200, 0],
  ]);
  const first = observation(NOW - 10_000, 20);
  const last = observation(NOW, 70);
  const arrival = { stationId: 'stop', fetchedAt: NOW, etaSeconds: 10 };
  const prior = mergeVehicleTracks([], [first], NOW - 10_000);
  const single = mergeVehicleTracks(prior, [last], NOW, { geometry: shape, arrival });
  const other = observation(NOW, 5, 'bus-2');
  const several = mergeVehicleTracks(prior, [last, other], NOW, { geometry: shape, arrival });

  expect(frame.toXY(vehicleTrackPositions(single, NOW + 5_000)[0]!).x).toBeCloseTo(100);
  expect(frame.toXY(vehicleTrackPositions(single, NOW + 20_000)[0]!).x).toBeCloseTo(130);
  expect(frame.toXY(vehicleTrackPositions(several, NOW + 5_000)[0]!).x).toBeCloseTo(95);
});

test('does not choose a shape offset where nearby branches make it ambiguous', () => {
  const shape = geometry([
    [0, 0],
    [100, 0],
    [100, 4],
    [0, 4],
  ]);
  expect(shape.offsetOf(frame.toLatLng({ x: 20, y: 2 }))).toBeUndefined();
});

test('moves along a loop when the last passed stop identifies the correct section', () => {
  const variantId = 'JJB-local-120-0';
  const coordinates: [number, number][] = [
    [-40, -20],
    [0, 0],
    [200, 0],
    [240, -20],
    [260, 20],
    [200, 4],
    [0, 4],
    [-40, 24],
  ];
  const shape = prepareVehicleRouteGeometry(
    {
      shape: {
        coordinates: coordinates.map(([x, y]) => {
          const { lat, lng } = frame.toLatLng({ x, y });
          return [lng, lat];
        }),
      },
      stops: [
        { station_id: 'first', providerStopId: '1001', ...frame.toLatLng({ x: -40, y: -20 }) },
        { station_id: 'next', providerStopId: '1002', ...frame.toLatLng({ x: 240, y: -20 }) },
      ],
    },
    { variantId, forwardOnly: true },
  )!;
  const prior = observation(NOW - 20_000, 40, 'bus-1', '진주역', 2);
  const latest = observation(NOW, 90, 'bus-1', '진주역', 2);
  expect(shape.offsetOf(latest)).toBeUndefined();
  expect(shape.offsetOf(latest, 'no-matching-stop')).toBeUndefined();
  const context = {
    routeGeometries: [shape],
    observationHint: () => ({ variantId, passedStopId: '1001' }),
  };
  const result = mergeVehicleTracks(
    mergeVehicleTracks([], [prior], NOW - 20_000, context),
    [latest],
    NOW,
    context,
  );
  const point = frame.toXY(vehicleTrackPositions(result, NOW + 5_000)[0]!);
  expect(point.x).toBeCloseTo(102.5);
  expect(point.y).toBeCloseTo(0);
  expect(result[0]?.latest).toEqual(latest);
});

test('replays a short measured GPS change without a shape, stopping at the latest fix', () => {
  const context = { observationHint: () => ({ variantId: 'JJB-local-120-0' }) };
  const first = observation(NOW - 10_000, 30);
  const latest = observation(NOW, 60);
  const prior = mergeVehicleTracks([], [first], NOW - 10_000, context);
  const tracked = mergeVehicleTracks(prior, [latest], NOW, context);
  const midway = vehicleTrackPositions(tracked, NOW + 1_000)[0]!;
  expect(frame.toXY(midway).x).toBeCloseTo(40);
  expect(midway.estimated).toBe(true);
  expect(vehicleTrackPositions(tracked, NOW + 5_000)).toEqual([{ ...latest, estimated: false }]);
  const repeated = mergeVehicleTracks(tracked, [latest], NOW + 10_000, context);
  expect(vehicleTrackPositions(repeated, NOW + 11_000)).toEqual([{ ...latest, estimated: false }]);
  const stopped = mergeVehicleTracks(
    tracked,
    [observation(NOW + 10_000, 60)],
    NOW + 10_000,
    context,
  );
  expect(stopped[0]?.correction).toBeNull();
});

test('smooths a fresh fix after a long GPS gap without predicting beyond it', () => {
  const shape = geometry([
    [0, 0],
    [500, 0],
  ]);
  const first = observation(NOW - 120_000, 10);
  const latest = observation(NOW, 160);
  const prior = mergeVehicleTracks([], [first], NOW - 120_000);
  const tracked = mergeVehicleTracks(prior, [latest], NOW, { geometry: shape });
  expect(tracked[0]?.motion).toBeNull();
  const midway = frame.toXY(vehicleTrackPositions(tracked, NOW + 2_000)[0]!).x;
  expect(midway).toBeGreaterThan(10);
  expect(midway).toBeLessThan(160);
  expect(vehicleTrackPositions(tracked, NOW + 10_000)).toEqual([{ ...latest, estimated: false }]);
});

test('holds estimated markers through a delayed unavailable-feed retry', () => {
  const row = observation(NOW);
  const prior = mergeVehicleTracks([], [row], NOW);
  const unavailable = mergeVehicleTracks(prior, [], NOW + 30_000, { unavailable: true });
  expect(vehicleTrackPositions(unavailable, NOW + 120_000)).toEqual([{ ...row, estimated: true }]);
  expect(vehicleTrackPositions(unavailable, NOW + 135_000)).toEqual([]);
});

test('keeps an estimated marker across two slower retries without extending indefinitely', () => {
  const row = observation(NOW);
  const prior = mergeVehicleTracks([], [row], NOW);
  const missing = mergeVehicleTracks(prior, [], NOW + 30_000, { pollAfterS: 30 });
  const unavailable = mergeVehicleTracks(missing, [], NOW + 60_000, {
    unavailable: true,
    pollAfterS: 60,
  });
  const repeated = mergeVehicleTracks(unavailable, [], NOW + 120_000, {
    unavailable: true,
    pollAfterS: 60,
  });
  expect(vehicleTrackPositions(repeated, NOW + 154_999)).toEqual([{ ...row, estimated: true }]);
  expect(vehicleTrackNextUpdateAt(repeated, NOW + 154_999)).toBe(NOW + 155_000);
  expect(vehicleTrackPositions(repeated, NOW + 155_000)).toEqual([]);
});

test('holds the GPS fix when a known route cannot be matched unambiguously', () => {
  const shape = geometry([
    [0, 0],
    [100, 0],
    [100, 4],
    [0, 4],
  ]);
  const first = observation(NOW - 10_000, 20);
  const last = observation(NOW, 50);
  const prior = mergeVehicleTracks([], [first], NOW - 10_000);
  const tracks = mergeVehicleTracks(prior, [last], NOW, { geometry: shape });
  expect(vehicleTrackPositions(tracks, NOW + 5_000)).toEqual([{ ...last, estimated: false }]);
});

test('projects an opposite-direction bus along the same route without overshooting its stop', () => {
  const shape = geometry(
    [
      [0, 0],
      [200, 0],
    ],
    50,
  );
  const first = observation(NOW - 10_000, 150);
  const last = observation(NOW, 100);
  const prior = mergeVehicleTracks([], [first], NOW - 10_000);
  const tracks = mergeVehicleTracks(prior, [last], NOW, {
    geometry: shape,
    arrival: { stationId: 'stop', fetchedAt: NOW, etaSeconds: 10 },
  });
  expect(frame.toXY(vehicleTrackPositions(tracks, NOW + 4_000)[0]!).x).toBeCloseTo(80);
  expect(frame.toXY(vehicleTrackPositions(tracks, NOW + 20_000)[0]!).x).toBeCloseTo(50);
});
