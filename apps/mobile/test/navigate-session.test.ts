import { WalkRoute } from '@modu/contracts';
import { buildManeuvers, DEFAULT_NAV_POLICY } from '@modu/nav-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { navSession } from '../src/features/navigate/session.ts';
import type { NavFix } from '../src/platform/location.ts';

const mocks = vi.hoisted(() => ({ track: vi.fn(), emit: vi.fn() }));

vi.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: async () => ({ isConnected: true }),
  addNetworkStateListener: () => ({ remove: vi.fn() }),
}));
vi.mock('../src/guidance-output/index.ts', () => ({
  guidanceOutput: {
    emit: mocks.emit,
    say: vi.fn(),
    stopAll: vi.fn(),
    setLocationUncertain: vi.fn(),
  },
  isScreenReaderOn: () => false,
  setGuidanceOverride: vi.fn(),
  NEAR_STAGES: [],
  UNVERIFIED_HAPTIC: {},
}));
vi.mock('../src/platform/location.ts', () => ({ startNavTracking: mocks.track }));
vi.mock('../src/features/navigate/route-cache.ts', () => ({
  routeCache: { clear: async () => undefined, save: async () => undefined },
}));
vi.mock('../src/features/navigate/policy.ts', () => ({ loadNavPolicy: vi.fn() }));
vi.mock('../src/features/offline/solver.ts', () => ({ isOfflineRouteId: () => true }));
vi.mock('../src/features/routes/request.ts', () => ({
  buildWalkRequest: vi.fn(),
  calculateWalkRoutes: vi.fn(),
}));
vi.mock('../src/features/routes/present.ts', () => ({
  distancePhrase: vi.fn(),
  phrase: vi.fn(),
  routeCautionSpans: () => [],
}));
vi.mock('../src/features/search/stores.ts', () => ({ tripStore: { getState: () => ({}) } }));
vi.mock('../src/features/settings/index.ts', () => ({
  settingsStore: { getState: () => ({ settings: null }) },
  displayOf: () => ({}),
  withExtraConstraints: vi.fn(),
}));

const coordinates: [number, number][] = [
  [127, 37],
  [127.005, 37],
];
const route = WalkRoute.parse({
  route_id: 'rt_' + '0'.repeat(26),
  rank: 1,
  status: 'NOT_EVALUATED',
  distance_m: 444,
  duration_s: 444,
  geometry: { type: 'LineString', coordinates },
  constraint_checks: [],
  unknown_segments: [],
  verified_ratio: 1,
  unverified_spans: [],
  condition_violations: [],
  connectors: [],
  report_flags: [],
  segment_attributes: [],
  rest_facilities: [],
  environment: null,
  maneuvers: buildManeuvers(
    [{ coords: coordinates, lengthM: 444, isCrossing: false, isElevator: false }],
    DEFAULT_NAV_POLICY.lead_distances.voice,
  ),
});
const destination = { lng: 127.005, lat: 37 };
const approach = { lng: 127.0001, lat: 37 };
const ageLimitMs = DEFAULT_NAV_POLICY.no_fix_uncertain_s * 1_000;
let clock = 100_000;
let buffered: NavFix | undefined;
let timeInStartup = 0;
let receiveFix: ((fix: NavFix) => void) | undefined;

beforeEach(() => {
  clock = 100_000;
  buffered = undefined;
  timeInStartup = 0;
  receiveFix = undefined;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  mocks.emit.mockClear();
  mocks.track.mockImplementation(async (sink: (fix: NavFix) => void) => {
    receiveFix = sink;
    if (buffered) sink(buffered);
    clock += timeInStartup;
    return { status: 'ok', mode: 'background', stop: async () => undefined };
  });
});

afterEach(async () => {
  await navSession.__resetForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function send(position: { lat: number; lng: number }, t = clock, speed?: number) {
  if (!receiveFix) throw new Error('Navigation tracking has not started');
  receiveFix({ ...position, accuracy_m: 5, t, ...(speed === undefined ? {} : { speed }) });
}

it.each([
  { seedAge: 60_000, startupDelay: 0 },
  { seedAge: ageLimitMs - 2_000, startupDelay: 3_000 },
])(
  'ignores a startup estimate that is stale by activation ($seedAge/$startupDelay)',
  async ({ seedAge, startupDelay }) => {
    buffered = { ...destination, accuracy_m: 5, t: clock - seedAge };
    timeInStartup = startupDelay;
    expect(await navSession.start(route, destination)).toBe('active');
    expect(navSession.getState()).toMatchObject({ phase: 'active', hasFix: false });
    expect(mocks.emit).not.toHaveBeenCalledWith({ type: 'EVT-ARRIVED' });
  },
);

it('ignores delayed updates and still announces a fresh arrival', async () => {
  await navSession.start(route, destination);
  send(destination, clock - 60_000);
  expect(navSession.getState()).toMatchObject({ phase: 'active', hasFix: false });

  clock += 1_000;
  send(approach);
  const progress = navSession.getState().snapshot?.along;
  expect(progress).toBeGreaterThan(0);
  clock += ageLimitMs * 2;
  send(destination, clock - ageLimitMs - 1);
  expect(navSession.getState()).toMatchObject({ phase: 'active', snapshot: { along: progress } });

  clock += 1_000;
  send(destination);
  expect(navSession.getState().phase).toBe('arrived');
  expect(mocks.emit).toHaveBeenCalledWith({ type: 'EVT-ARRIVED' });
});

it('rejects a future timestamp and accepts the next current update', async () => {
  await navSession.start(route, destination);
  send(destination, clock + 60_000);
  expect(navSession.getState()).toMatchObject({ phase: 'active', hasFix: false });

  clock += 1_000;
  send(approach);
  expect(navSession.getState()).toMatchObject({ phase: 'active', hasFix: true });
  expect(navSession.getState().cameraPosition).toEqual(approach);
});

it.each([
  { speed: 1.2, uncertain: true },
  { speed: 0, uncertain: false },
])('uses provider speed to check for GPS loss (speed $speed)', async ({ speed, uncertain }) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  await navSession.start(route, destination);
  send(approach, clock, speed);

  clock += ageLimitMs;
  vi.advanceTimersByTime(ageLimitMs);

  expect(navSession.getState().banner?.kind === 'uncertain').toBe(uncertain);
  expect(mocks.emit.mock.calls.some(([event]) => event.type === 'EVT-UNCERTAIN')).toBe(uncertain);
});
