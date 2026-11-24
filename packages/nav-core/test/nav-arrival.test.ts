import { expect, it } from 'vitest';
import { localFrame } from '../src/geo.ts';
import { createNavigator } from '../src/nav-machine.ts';
import { DEFAULT_NAV_POLICY } from '../src/policy.ts';
import type { NavRouteInput } from '../src/progress.ts';

const origin = { lat: 37, lng: 127 };
const frame = localFrame(origin);
const waypoints = [
  { x: 0, y: 0 },
  { x: 0, y: 120 },
  { x: 11, y: 120 },
  { x: 11, y: 0 },
].map(frame.toLatLng);
const route: NavRouteInput = {
  geometry: { coordinates: waypoints.map(({ lat, lng }) => [lng, lat]) },
  maneuvers: [],
};

function start() {
  const navigator = createNavigator(route, { voice: true });
  navigator.start(1_000);
  return navigator;
}

it('finishes a detour at its final approach even when its endpoints are close', () => {
  const navigator = start();

  for (const [index, waypoint] of waypoints.entries()) {
    const events = navigator.onFix({
      ...waypoint,
      accuracy_m: 5,
      speed_mps: 0,
      t: 2_000 + index * 10_000,
    });
    expect(events.some((event) => event.kind === 'ARRIVED')).toBe(index === waypoints.length - 1);
  }
  const { routeLength, along, state } = navigator.snapshot();
  expect(state).toBe('ARRIVED');
  expect(routeLength - along).toBeLessThanOrEqual(DEFAULT_NAV_POLICY.arrive_radius_m);
});

it('does not announce arrival when GPS recovers on the wrong side of the detour', () => {
  const navigator = start();
  expect(navigator.onFix({ ...origin, accuracy_m: 120, t: 2_000 })).toMatchObject([
    { kind: 'UNCERTAIN' },
  ]);
  expect(navigator.onFix({ ...origin, accuracy_m: 5, t: 3_000 })).toMatchObject([
    { kind: 'RECOVERED' },
  ]);
  expect(navigator.snapshot().state).toBe('GUIDING');
});

it('identifies a fresh first position at the actual destination', () => {
  const navigator = start();
  expect(navigator.onFix({ ...waypoints.at(-1)!, accuracy_m: 5, t: 2_000 })).toMatchObject([
    { kind: 'ARRIVED' },
  ]);
});
