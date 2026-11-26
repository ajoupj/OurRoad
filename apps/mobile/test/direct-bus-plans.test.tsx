import { TransitPlansResponse, type WalkRouteResponse } from '@modu/contracts';
import { buildManeuvers, DEFAULT_NAV_POLICY } from '@modu/nav-core';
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
const noWalk: WalkRouteResponse = {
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
};

const interchange = {
  ...board,
  station_id: '201000131',
  name: '시청',
  lat: 37.277,
  lng: 127.006,
  seq: 4,
};

function twoRoutes(nextBoard = interchange, nextAlight = alight) {
  const first = { ...detail, stops: [board, interchange] };
  const second = {
    ...detail,
    route_id: '200000102',
    route_no: '15',
    stops: [nextBoard, nextAlight],
  };
  jest.mocked(searchDirectBusRoutes).mockImplementation(async ({ lat }) => {
    const r = lat < 37.27 ? first : second;
    return {
      items: [
        {
          id: r.route_id,
          number: r.route_no,
          type: null,
          start: null,
          end: null,
          nearestStop: null,
        },
      ],
    };
  });
  jest
    .mocked(fetchDirectRouteStops)
    .mockImplementation(async (id) => (id === first.route_id ? first : second));
}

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
  jest.mocked(calculateWalkRoutes).mockResolvedValue(noWalk);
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

test('connects two forward routes at a shared stop without another provider search', async () => {
  twoRoutes();
  const result = await calculateDirectBusPlans({ origin, destination, constraints: [] });
  expect(TransitPlansResponse.safeParse(result).success).toBe(true);
  expect(result.plans).toEqual([
    expect.objectContaining({
      route_no: '11',
      board_station: expect.objectContaining({ station_id: board.station_id }),
      alight_station: expect.objectContaining({ station_id: interchange.station_id }),
      transfer: expect.objectContaining({
        route_no: '15',
        board_station: expect.objectContaining({ station_id: interchange.station_id }),
        alight_station: expect.objectContaining({ station_id: alight.station_id }),
        walk: null,
        walk_m: 0,
      }),
    }),
  ]);
  expect(searchDirectBusRoutes).toHaveBeenCalledTimes(2);
  expect(fetchDirectRouteStops).toHaveBeenCalledTimes(2);
  expect(calculateWalkRoutes).not.toHaveBeenCalled();
});

test('requires a routable footpath between distinct nearby platforms, using trip constraints', async () => {
  const oppositePlatform = {
    ...interchange,
    station_id: '201000132',
    lng: interchange.lng + 0.00004,
  };
  twoRoutes(oppositePlatform);
  jest.mocked(calculateWalkRoutes).mockResolvedValue(noWalk);
  const result = await calculateDirectBusPlans({
    origin,
    destination,
    constraints: ['AVOID_STAIRS'],
  });
  expect(result).toMatchObject({ plans: [], no_plan_reason: 'ACCESS_ALL_VIOLATE' });
  expect(calculateWalkRoutes).toHaveBeenCalledWith(
    expect.objectContaining({
      origin: { lat: interchange.lat, lng: interchange.lng },
      destination: { lat: oppositePlatform.lat, lng: oppositePlatform.lng },
      constraints: ['AVOID_STAIRS'],
    }),
    undefined,
  );
});

test('does not transfer onto a bus which has already passed the destination', async () => {
  twoRoutes(interchange, { ...alight, seq: 1 });
  await expect(
    calculateDirectBusPlans({ origin, destination, constraints: [] }),
  ).resolves.toMatchObject({
    plans: [],
    no_plan_reason: 'NO_DIRECT_ROUTE',
  });
  expect(calculateWalkRoutes).not.toHaveBeenCalled();
});

test('preserves the calculated walk between separate platforms even when they are within ten metres', async () => {
  const other = { ...interchange, station_id: '201000132', lng: interchange.lng + 0.00004 };
  twoRoutes(other);
  const coords: [number, number][] = [
    [interchange.lng, interchange.lat],
    [other.lng, other.lat],
  ];
  const walkingLeg: WalkRouteResponse['routes'][number] = {
    route_id: `rt_${'0'.repeat(26)}`,
    rank: 1,
    status: 'NOT_EVALUATED',
    distance_m: 18,
    duration_s: 25,
    geometry: { type: 'LineString', coordinates: coords },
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
      [{ coords, lengthM: 18, isCrossing: false, isElevator: false }],
      DEFAULT_NAV_POLICY.lead_distances.voice,
    ),
  };
  jest.mocked(calculateWalkRoutes).mockResolvedValue({
    ...noWalk,
    no_route_reason: null,
    routes: [walkingLeg],
  });
  const result = await calculateDirectBusPlans({ origin, destination, constraints: [] });
  expect(TransitPlansResponse.safeParse(result).success).toBe(true);
  expect(result.plans[0]?.transfer?.walk).toEqual(walkingLeg);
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
