import {
  WalkRoute,
  type ConstraintKey,
  type RouteStopsResponse,
  type TransitPlan,
} from '@modu/contracts';
import { tSpeech } from '@modu/copy';
import { ALIGHT, buildManeuvers, DEFAULT_NAV_POLICY } from '@modu/nav-core';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import BusRide from '../app/bus/ride.tsx';
import type { RideView, startRideSession } from '../src/features/bus/ride.ts';
import { guidanceOutput } from '../src/guidance-output/index.ts';
import type { createGuidanceOutput } from '../src/guidance-output/output.ts';
import type { NavFix } from '../src/platform/location.ts';
import { routeSession } from '../src/features/routes/session.ts';

const mockSpeak = jest.fn();
const mockStopSpeech = jest.fn();
const mockFetchStops = jest.fn<Promise<RouteStopsResponse>, [string]>();
const mockStartRide = jest.fn(() => ({ stop: jest.fn(), end: jest.fn(), notYet: jest.fn() }));
const mockReplace = jest.fn();
const mockSetOrigin = jest.fn();
let mockCompanion: ConstraintKey[] = [];
const mockDestination = { name: '도서관', lat: 37.212, lng: 127 };
let mockReplay: (() => void) | undefined;

const board = { station_id: 'board', name: 'Board', seq: 1, lat: 37.2, lng: 127, distance_m: 0 };
const alight = {
  station_id: 'alight',
  name: 'Alight',
  seq: 2,
  lat: 37.21,
  lng: 127,
  distance_m: 0,
};
const mockPlan: TransitPlan = {
  plan_id: 'current-plan',
  route_id: 'current-route',
  route_no: '12',
  direction_name: alight.name,
  board_station: board,
  alight_station: alight,
  stops_count: 1,
  est_ride_min: 5,
  access_walk: null,
  access_status: null,
  egress_walk: null,
  egress_status: null,
  low_floor_hint: 'UNKNOWN',
  note_key: 'transit.estimate_only',
  transfer: null,
};
const stops: RouteStopsResponse = {
  route_id: mockPlan.route_id,
  route_no: mockPlan.route_no,
  reference_synced_at: '2026-01-01T00:00:00Z',
  stops: [board, alight].map(({ station_id, name, seq, lat, lng }) => ({
    station_id,
    name,
    seq,
    lat,
    lng,
    turn_point: false,
  })),
  shape: null,
};

jest.mock('expo-router', () => {
  const navigation = { addListener: () => () => {} };
  return {
    useNavigation: () => navigation,
    router: { replace: (...args: unknown[]) => mockReplace(...args) },
  };
});
jest.mock('../src/features/bus/api.ts', () => ({
  fetchRouteStops: (routeId: string) => mockFetchStops(routeId),
}));
jest.mock('../src/features/bus/session.ts', () => ({
  useBusSession: () => ({
    selected: mockPlan,
    full: mockPlan,
    leg: 0,
    riding: true,
    stops: null,
    response: { demo_network: false },
  }),
  busSession: { getState: () => ({ selected: mockPlan }), setStops: jest.fn() },
  hasNextLeg: () => !!mockPlan.transfer,
}));
jest.mock('../src/features/bus/ride.ts', () => ({ startRideSession: () => mockStartRide() }));
jest.mock('../src/features/bus/TripParts.tsx', () => ({
  RouteBadge: () => null,
  TripTimeline: () => null,
}));
jest.mock('../src/features/device/useEarphoneReplay.ts', () => ({
  useEarphoneReplay(active: boolean, onPress: () => void) {
    mockReplay = active ? onPress : undefined;
  },
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: () => null }));
jest.mock('../src/features/settings/index.ts', () => ({
  useRoutingSettings: () => ({ constraints: [] }),
  withExtraConstraints: (_: unknown, constraints: ConstraintKey[]) => ({ constraints }),
  routeRequestOptions: (s: { constraints: ConstraintKey[] }) => ({ ...s, level: 'BASIC' }),
  displayOf: () => ({ earphone_replay: true }),
}));
jest.mock('../src/features/search/stores.ts', () => ({
  useTrip: () => ({ origin: null, destination: mockDestination, companion: mockCompanion }),
  tripStore: { setField: (...args: unknown[]) => mockSetOrigin(...args) },
}));
jest.mock('../src/features/onboarding/Scaffold.tsx', () => ({ Scaffold: () => null }));
jest.mock('../src/platform/a11y.ts', () => ({ announce: jest.fn() }));
jest.mock('../src/platform/location.ts', () => ({ startNavTracking: jest.fn() }));
jest.mock('../src/ui/Guidance.tsx', () => ({
  GuidanceBanner: () => null,
  GuidanceModal: () => null,
  ProgressBar: () => null,
  Note: () => null,
  Tag: () => null,
}));
jest.mock('../src/ui/Icon.tsx', () => ({ Icon: () => null }));
jest.mock('../src/ui/MapSheetScreen.tsx', () => ({
  MapSheetScreen: ({ peek, footer }: { peek: ReactNode; footer: ReactNode }) => (
    <>
      {peek}
      {footer}
    </>
  ),
}));
jest.mock('../src/features/navigate/heading.ts', () => ({ requestHeadingPermission: jest.fn() }));
jest.mock('../src/ui/show-card.ts', () => ({ openCard: jest.fn() }));
jest.mock('../src/guidance-output/index.ts', () => {
  const output = jest.requireActual<{ createGuidanceOutput: typeof createGuidanceOutput }>(
    '../src/guidance-output/output.ts',
  );
  return {
    guidanceOutput: output.createGuidanceOutput(
      {
        speech: {
          speak: (text) => mockSpeak(text),
          stop: () => mockStopSpeech(),
          koreanAvailable: async () => true,
        },
        haptics: { play: jest.fn(), stop: jest.fn() },
        announcer: { announce: jest.fn() },
      },
      { screenReaderOn: () => false, prefs: () => ({ voice: true, haptic: false }), now: () => 0 },
    ),
  };
});

beforeEach(() => {
  guidanceOutput.stopAll();
  mockPlan.egress_walk = null;
  mockPlan.transfer = null;
  mockCompanion = [];
  routeSession.reset();
  jest.clearAllMocks();
});

test.each(['walk', 'stairs required', 'transfer'] as const)(
  'offers the next leg after alighting (%s)',
  async (next) => {
    mockFetchStops.mockReturnValueOnce(new Promise(() => {}));
    const coords: [number, number][] = [
      [alight.lng, alight.lat],
      [mockDestination.lng, mockDestination.lat],
    ];
    const walk = WalkRoute.parse({
      route_id: `rt_${'0'.repeat(26)}`,
      rank: 1,
      status: 'NOT_EVALUATED',
      geometry: { type: 'LineString', coordinates: coords },
      distance_m: 220,
      duration_s: 240,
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
        [{ coords, lengthM: 220, isCrossing: false, isElevator: false }],
        DEFAULT_NAV_POLICY.lead_distances.voice,
      ),
    });
    mockPlan.egress_walk = walk;
    mockCompanion = next === 'stairs required' ? ['AVOID_STAIRS'] : [];
    if (next === 'transfer') {
      mockPlan.transfer = { ...mockPlan, route_no: '20', walk: null, walk_m: 0 };
    }
    await render(<BusRide />);
    await fireEvent.press(screen.getByTestId('ride-end'));
    if (next === 'transfer') {
      expect(screen.getByTestId('ride-next-leg')).toBeTruthy();
      expect(screen.queryByTestId('ride-walk-to-destination')).toBeNull();
      expect(screen.queryByTestId('ride-egress-summary')).toBeNull();
    } else if (next === 'stairs required') {
      expect(screen.queryByTestId('ride-walk-to-destination')).toBeNull();
      await fireEvent.press(screen.getByTestId('ride-find-walk'));
      expect(mockSetOrigin).toHaveBeenCalledWith(
        'origin',
        expect.objectContaining({ kind: 'current' }),
      );
      expect(mockReplace).toHaveBeenCalledWith('/routes');
      expect(routeSession.getState().transitWalk).toBeUndefined();
    } else {
      expect(screen.getByText('도서관까지 도보 약 4분')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('ride-walk-to-destination'));
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: '/navigate',
        params: { transitRoute: walk.route_id },
      });
      expect(routeSession.getState().transitWalk).toEqual({
        leg: 'egress',
        route: walk,
        destination: mockDestination,
        level: 'BASIC',
      });
      expect(mockSetOrigin).not.toHaveBeenCalled();
    }
  },
);

test('earphone replay waits for guidance from the current ride', async () => {
  let resolveStops: (value: RouteStopsResponse) => void = () => {};
  mockFetchStops.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveStops = resolve;
    }),
  );
  guidanceOutput.emit({ type: 'EVT-ALIGHT-NOW', stop: 'Previous stop' });
  const previous = mockSpeak.mock.calls[0]?.[0];

  await render(<BusRide />);
  expect(mockFetchStops).toHaveBeenCalledWith(mockPlan.route_id);
  expect(mockStartRide).not.toHaveBeenCalled();
  await act(() => mockReplay?.());
  const duringLoading = mockSpeak.mock.calls.length;

  await act(() => resolveStops(stops));
  expect(mockStartRide).toHaveBeenCalledTimes(1);
  await act(() => mockReplay?.());
  expect([duringLoading, mockSpeak.mock.calls.length]).toEqual([1, 1]);
  expect(mockStopSpeech).toHaveBeenCalledTimes(1);

  guidanceOutput.emit({ type: 'EVT-ALIGHT-NEXT', stop: alight.name });
  await act(() => mockReplay?.());
  const current = tSpeech('bus.alight_next', { stop: alight.name });
  expect(mockSpeak.mock.calls.map(([text]) => text)).toEqual([previous, current, current]);
});

function trackedRide() {
  const rideService = jest.requireActual<{ startRideSession: typeof startRideSession }>(
    '../src/features/bus/ride.ts',
  );
  const views: RideView[] = [];
  let onFix: (fix: NavFix) => void = () => {};
  let onTick: () => void = () => {};
  let clock = 0;
  const session = rideService.startRideSession(
    { stops, boardSeq: board.seq, alightSeq: alight.seq },
    (view) => views.push(view),
    {
      now: () => clock,
      setTimer: (tick) => {
        onTick = tick;
        return 0;
      },
      track: async (listener) => {
        onFix = listener;
        return { status: 'ok', mode: 'foreground', stop: async () => {} };
      },
    },
  );
  const fix = (lat: number, t: number) => onFix({ lat, lng: board.lng, accuracy_m: 5, t });
  const tick = (at: number) => {
    clock = at;
    onTick();
  };
  return { session, views, fix, tick };
}

test('dismissing the alight alert stops that speech and leaves the next valid alert eligible', () => {
  const { session, views, fix } = trackedRide();
  const alightNow = tSpeech('bus.alight_now');
  const otherSpeech = 'Other guidance';

  try {
    fix(board.lat, 1_000);
    fix(alight.lat, 120_000);
    expect(views.at(-1)?.ride.state).toBe('ALIGHT_NOW');
    expect(mockSpeak).toHaveBeenLastCalledWith(alightNow);
    expect(guidanceOutput.say('other', { screen: otherSpeech, speech: otherSpeech })).toBe(
      'queued',
    );
    expect(guidanceOutput.pending()).toBe(1);

    const stopCalls = mockStopSpeech.mock.calls.length;
    session.notYet();
    expect(views.at(-1)?.ride.state).toBe('NEXT_IS_ALIGHT');
    const lastAfterDismiss = mockSpeak.mock.lastCall?.[0];
    const stopsAfterDismiss = mockStopSpeech.mock.calls.length;
    guidanceOutput.replay();
    expect([lastAfterDismiss, mockSpeak.mock.lastCall?.[0], stopsAfterDismiss]).toEqual([
      otherSpeech,
      otherSpeech,
      stopCalls + 1,
    ]);

    fix(alight.lat, 121_000);
    expect(views.at(-1)?.ride.state).toBe('NEXT_IS_ALIGHT');
    fix(alight.lat - 0.001, 140_000);
    expect(views.at(-1)?.ride.nowArmed).toBe(true);
    fix(alight.lat, 160_000);
    expect(views.at(-1)?.ride.state).toBe('ALIGHT_NOW');
    expect(mockSpeak.mock.calls.map(([text]) => text)).toEqual([
      alightNow,
      otherSpeech,
      otherSpeech,
      alightNow,
    ]);
  } finally {
    session.stop();
  }
});

test.each(['end', 'stop', 'timeout'] as const)(
  'stopping a ride through %s removes the obsolete now alert and preserves valid output',
  (finish) => {
    const { session, views, fix, tick } = trackedRide();
    const alightAt = 120_000;
    const alightNow = tSpeech('bus.alight_now');
    const otherSpeech = 'Other guidance';
    const expected = finish === 'timeout' ? tSpeech('bus.ride.ended') : otherSpeech;

    try {
      fix(board.lat, 1_000);
      fix(alight.lat, alightAt);
      expect(views.at(-1)?.ride.state).toBe('ALIGHT_NOW');
      expect(mockSpeak).toHaveBeenLastCalledWith(alightNow);
      if (finish !== 'timeout') {
        guidanceOutput.say('other', { screen: otherSpeech, speech: otherSpeech });
      }

      const stopCalls = mockStopSpeech.mock.calls.length;
      if (finish === 'timeout') tick(alightAt + ALIGHT.endAfterNowMs);
      else session[finish]();
      if (finish !== 'stop') expect(views.at(-1)?.ride.state).toBe('ENDED');

      const afterStop = mockSpeak.mock.lastCall?.[0];
      const stopsAfterFinish = mockStopSpeech.mock.calls.length;
      guidanceOutput.replay();
      expect([afterStop, mockSpeak.mock.lastCall?.[0], stopsAfterFinish]).toEqual([
        expected,
        expected,
        stopCalls + 1,
      ]);
    } finally {
      session.stop();
    }
  },
);
