import { TransitPlansResponse } from '@modu/contracts';
import { ApiError } from '../src/api/client.ts';
import {
  fetchDirectNearbyStops,
  fetchDirectRouteStops,
  searchDirectBusRoutes,
} from '../src/api/direct-transit.ts';
import { calculateDirectBusPlans } from '../src/features/bus/direct-plans.ts';
import { calculateWalkRoutes } from '../src/features/routes/request.ts';

jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));
jest.mock('../src/api/direct-transit.ts', () => ({
  fetchDirectNearbyStops: jest.fn(),
  fetchDirectRouteStops: jest.fn(),
  searchDirectBusRoutes: jest.fn(),
}));
jest.mock('../src/features/offline/walking-source.ts', () => ({
  loadOfflineWalkingGraph: async () => ({ contains: () => true }),
}));
jest.mock('../src/features/routes/request.ts', () => ({ calculateWalkRoutes: jest.fn() }));

const origin = { lat: 37.266, lng: 127 };
const destination = { lat: 37.288, lng: 127.012 };
const board = { ...origin, station_id: '201000101', name: '정류장 A', seq: 2, turn_point: false };
const alight = {
  ...destination,
  station_id: '201000201',
  name: '정류장 B',
  seq: 9,
  turn_point: false,
};
const detail = {
  route_id: '200000101',
  route_no: '11',
  reference_synced_at: '2026-11-25T00:00:00.000Z',
  shape: null,
  stops: [board, alight],
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(fetchDirectNearbyStops).mockImplementation(async ({ lat }) => {
    const { seq: _seq, turn_point: _turn, ...stop } = lat < 37.27 ? board : alight;
    return { items: [{ ...stop, distance_m: 0, mobile_no: null, route_count: 1 }] };
  });
  jest.mocked(searchDirectBusRoutes).mockResolvedValue({
    items: [
      { id: detail.route_id, number: '11', type: null, start: null, end: null, nearestStop: null },
    ],
  });
  jest.mocked(fetchDirectRouteStops).mockResolvedValue(detail);
});

test('builds a valid direct plan only from exact station IDs in travel order', async () => {
  const result = await calculateDirectBusPlans({ origin, destination, constraints: [] });
  expect(TransitPlansResponse.safeParse(result).success).toBe(true);
  expect(result.plans).toEqual([
    expect.objectContaining({
      route_id: detail.route_id,
      board_station: expect.objectContaining({ station_id: board.station_id, seq: 2 }),
      alight_station: expect.objectContaining({ station_id: alight.station_id, seq: 9 }),
      stops_count: 7,
      access_walk: null,
      egress_walk: null,
      low_floor_hint: 'UNKNOWN',
    }),
  ]);
  expect(calculateWalkRoutes).not.toHaveBeenCalled();

  jest.mocked(fetchDirectRouteStops).mockResolvedValue({
    ...detail,
    stops: [board, { ...alight, station_id: '201000301' }],
  });
  await expect(
    calculateDirectBusPlans({ origin, destination, constraints: [] }),
  ).resolves.toMatchObject({
    plans: [],
    no_plan_reason: 'NO_DIRECT_ROUTE',
  });
  jest.mocked(fetchDirectRouteStops).mockResolvedValue({
    ...detail,
    stops: [
      { ...board, seq: 9 },
      { ...alight, seq: 2 },
    ],
  });
  await expect(
    calculateDirectBusPlans({ origin, destination, constraints: [] }),
  ).resolves.toMatchObject({ plans: [], no_plan_reason: 'NO_DIRECT_ROUTE' });
});

test('runs configured walking constraints for a leg even within ten metres of a stop', async () => {
  jest.mocked(calculateWalkRoutes).mockResolvedValue({
    request_id: 'req_00000000000000000000000000',
    policy_version: '2026-11-21.0',
    generated_at: '2026-11-25T00:00:00.000Z',
    requested_level: 'INTERMEDIATE',
    level: 'INTERMEDIATE',
    fallback: [],
    conditions_relaxed: false,
    handoff: null,
    routes: [],
    blocked_segments: [],
    no_route_reason: 'ALL_CANDIDATES_VIOLATE',
    unverified_summary: null,
    data_freshness: { network_built_at: null, evidence_latest: null },
    warnings: [],
    demo_network: false,
  });
  const start = { ...origin, lat: origin.lat + 0.00003 };
  await expect(
    calculateDirectBusPlans({
      origin: start,
      destination,
      constraints: ['AVOID_NARROW'],
      min_width_m: 0.8,
      level: 'INTERMEDIATE',
    }),
  ).resolves.toMatchObject({ plans: [], no_plan_reason: 'ACCESS_ALL_VIOLATE' });
  expect(calculateWalkRoutes).toHaveBeenCalledWith(
    expect.objectContaining({
      origin: start,
      destination: origin,
      constraints: ['AVOID_NARROW'],
      min_width_m: 0.8,
      level: 'INTERMEDIATE',
      max_alternatives: 1,
    }),
    undefined,
  );
});

test('does not route between provider regions or use a canceled request', async () => {
  await expect(
    calculateDirectBusPlans({
      origin,
      destination: { lat: 35.18, lng: 128.1077 },
      constraints: [],
    }),
  ).resolves.toMatchObject({ plans: [], no_plan_reason: 'OUT_OF_SERVICE_AREA' });
  const signal = AbortSignal.abort();
  await expect(
    calculateDirectBusPlans({ origin, destination, constraints: [] }, signal),
  ).rejects.toMatchObject({
    slug: 'aborted',
  });
  expect(fetchDirectNearbyStops).not.toHaveBeenCalled();
});

test('surfaces a typed provider failure when no remaining plan can be evaluated', async () => {
  jest.mocked(fetchDirectRouteStops).mockRejectedValue(new ApiError(429, 'direct-transit-quota'));
  await expect(
    calculateDirectBusPlans({ origin, destination, constraints: [] }),
  ).rejects.toMatchObject({
    status: 429,
    slug: 'direct-transit-quota',
  });
});
