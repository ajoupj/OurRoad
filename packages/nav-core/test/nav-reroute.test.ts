import { describe, expect, it } from 'vitest';
import { localFrame } from '../src/geo.ts';
import { createNavigator } from '../src/nav-machine.ts';
import { DEFAULT_NAV_POLICY } from '../src/policy.ts';
import type { NavRouteInput } from '../src/progress.ts';

const frame = localFrame({ lat: 37, lng: 127 });
const destination = frame.toLatLng({ x: 250, y: 0 });
const route: NavRouteInput = {
  geometry: {
    coordinates: [
      [127, 37],
      [destination.lng, destination.lat],
    ],
  },
  maneuvers: [],
};

function position(t: number, x: number, y: number, accuracy_m: number) {
  return { ...frame.toLatLng({ x, y }), t, accuracy_m, speed_mps: 0 };
}

function navigatorAfterLeaving() {
  const navigator = createNavigator(route, { voice: true });
  navigator.start(1_000);
  navigator.onFix(position(2_000, 5, 33, 5));
  expect(navigator.onFix(position(3_000, 6, 33, 5))).toMatchObject([{ kind: 'OFF_ROUTE' }]);
  return navigator;
}

describe('rerouting with location uncertainty', () => {
  it('waits for a reliable fix and allows another request after recovery', () => {
    const navigator = navigatorAfterLeaving();

    expect(navigator.onFix(position(4_000, 8, 34, 120))).toMatchObject([{ kind: 'UNCERTAIN' }]);
    expect(navigator.snapshot().state).toBe('LOCATION_UNCERTAIN');
    expect(navigator.requestReroute()).toEqual([]);
    expect(navigator.rerouteResult(route)).toEqual([]);

    expect(navigator.onFix(position(5_000, 9, 34, 5))).toMatchObject([{ kind: 'RECOVERED' }]);
    expect(navigator.snapshot().state).toBe('OFF_ROUTE');
    navigator.requestReroute(1_000);
    expect(navigator.rerouteResult(route)).toMatchObject([{ kind: 'REROUTED' }]);
  });

  it('blocks a cached fix older than the policy timeout', () => {
    const navigator = navigatorAfterLeaving();
    const age = DEFAULT_NAV_POLICY.no_fix_uncertain_s * 1_000 + 1;

    expect(navigator.requestReroute(age)).toMatchObject([{ kind: 'UNCERTAIN' }]);
    expect(navigator.rerouteResult(route)).toEqual([]);
  });

  it('ignores an in-flight result if GPS deteriorates', () => {
    const navigator = navigatorAfterLeaving();
    navigator.requestReroute(0);
    expect(navigator.snapshot().state).toBe('REROUTING');

    expect(navigator.onFix(position(4_000, 8, 34, 120))).toMatchObject([{ kind: 'UNCERTAIN' }]);
    expect(navigator.rerouteResult(route)).toEqual([]);
    expect(navigator.onFix(position(5_000, 9, 34, 5))).toMatchObject([{ kind: 'RECOVERED' }]);
    expect(navigator.snapshot().state).toBe('OFF_ROUTE');
  });
});
