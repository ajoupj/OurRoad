import { expect, it } from 'vitest';
import { localFrame } from '../src/geo.ts';
import { createNavigator } from '../src/nav-machine.ts';
import { DEFAULT_NAV_POLICY } from '../src/policy.ts';
import { buildManeuvers, type ManeuverSegment } from '../src/walking-maneuvers.ts';

const points: [number, number][] = [
  [127, 37],
  [127.0006, 37],
  [127.0012, 37],
  [127.0018, 37],
];
const lead = DEFAULT_NAV_POLICY.lead_distances.voice;

function segment(from: number, isCrossing: boolean): ManeuverSegment {
  return {
    coords: [points[from]!, points[from + 1]!],
    lengthM: 53,
    isCrossing,
    isElevator: false,
  };
}

it('announces a crossing at the route origin with the first reliable fix', () => {
  const maneuvers = buildManeuvers([segment(0, true), segment(1, true), segment(2, false)], lead);
  expect(maneuvers.map((step) => step.type)).toEqual(['DEPART', 'CROSSING', 'ARRIVE']);
  expect(maneuvers[1]).toMatchObject({ at: { lng: 127, lat: 37 }, distance_from_prev_m: 0 });

  const navigator = createNavigator(
    { geometry: { coordinates: points }, maneuvers },
    { voice: true },
  );
  navigator.start(1_000);
  const fix = { lng: 127, lat: 37, accuracy_m: 5 };
  expect(navigator.onFix({ ...fix, t: 2_000 })).toMatchObject([
    { evt: 'EVT-CROSSING', distanceM: 0 },
  ]);
  expect(navigator.onFix({ ...fix, t: 3_000 })).toEqual([]);
});

it('keeps a regular departure and the distance to a subsequent crossing', () => {
  const maneuvers = buildManeuvers([segment(0, false), segment(1, true), segment(2, true)], lead);
  expect(maneuvers.map((step) => step.type)).toEqual(['DEPART', 'CROSSING', 'ARRIVE']);
  expect(maneuvers[1]?.distance_from_prev_m).toBe(53);
  expect(buildManeuvers([segment(0, false)], lead).map((step) => step.type)).toEqual([
    'DEPART',
    'ARRIVE',
  ]);
});

it('waits for an on-route fix before cueing the opening crossing', () => {
  const maneuvers = buildManeuvers([segment(0, true), segment(1, false), segment(2, false)], lead);
  const route = { geometry: { coordinates: points }, maneuvers };
  const origin = { lng: 127, lat: 37 };
  const frame = localFrame(origin);
  const offRoute = frame.toLatLng({ x: 1, y: 100 });
  const navigator = createNavigator(route, { voice: true });
  navigator.start(1_000);

  expect(navigator.onFix({ ...offRoute, t: 2_000, accuracy_m: 5 })).toEqual([]);
  expect(navigator.snapshot().state).toBe('GUIDING');
  expect(navigator.onFix({ ...offRoute, t: 3_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'OFF_ROUTE' },
  ]);

  const delayed = createNavigator(route, { voice: true });
  delayed.start(10_000);
  expect(delayed.onFix({ ...offRoute, t: 11_000, accuracy_m: 5 })).toEqual([]);
  expect(delayed.onFix({ ...origin, t: 18_000, accuracy_m: 5 })).toMatchObject([
    { evt: 'EVT-CROSSING', distanceM: 0 },
  ]);
});

it('restores a final crossing cue on a reliable GPS recovery without repeating it', () => {
  const maneuvers = buildManeuvers([segment(0, true), segment(1, false), segment(2, false)], lead);
  const navigator = createNavigator(
    { geometry: { coordinates: points }, maneuvers },
    { voice: true },
  );
  const origin = { lng: 127, lat: 37, speed_mps: 0 };
  navigator.start(1_000);

  expect(navigator.onFix({ ...origin, t: 2_000, accuracy_m: 120 })).toMatchObject([
    { kind: 'UNCERTAIN', crossing: true },
  ]);
  expect(navigator.onFix({ ...origin, t: 3_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'RECOVERED' },
    { evt: 'EVT-CROSSING', distanceM: 0, final: true },
  ]);
  navigator.onFix({ ...origin, t: 4_000, accuracy_m: 120 });
  expect(navigator.onFix({ ...origin, t: 5_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'RECOVERED' },
  ]);
});

it('waits for an on-route recovery and also announces a crossing when returning to the route', () => {
  const maneuvers = buildManeuvers([segment(0, true), segment(1, false), segment(2, false)], lead);
  const navigator = createNavigator(
    { geometry: { coordinates: points }, maneuvers },
    { voice: true },
  );
  const origin = { lng: 127, lat: 37, speed_mps: 0 };
  const outside = { ...localFrame(origin).toLatLng({ x: 0, y: 100 }), speed_mps: 0 };
  navigator.start(1_000);

  navigator.onFix({ ...outside, t: 2_000, accuracy_m: 120 });
  expect(navigator.onFix({ ...outside, t: 3_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'RECOVERED' },
  ]);
  navigator.onFix({ ...outside, t: 4_000, accuracy_m: 5 });
  expect(navigator.onFix({ ...outside, t: 5_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'OFF_ROUTE' },
  ]);
  navigator.onFix({ ...origin, t: 12_000, accuracy_m: 5 });
  expect(navigator.onFix({ ...origin, t: 13_000, accuracy_m: 5 })).toMatchObject([
    { kind: 'BACK_ON_ROUTE' },
    { evt: 'EVT-CROSSING', distanceM: 0, final: true },
  ]);
  expect(navigator.onFix({ ...origin, t: 14_000, accuracy_m: 5 })).toEqual([]);
});
