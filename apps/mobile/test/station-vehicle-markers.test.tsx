import type { TransitStationArrival } from '@modu/contracts';
import { act, renderHook } from '@testing-library/react-native';
import { useRouteVehiclePositions } from '../src/features/bus/useRouteVehiclePositions.ts';
import { useStationVehicleMarkers } from '../src/features/bus/useStationVehicleMarkers.ts';

jest.mock('../src/features/bus/useRouteVehiclePositions.ts', () => ({
  useRouteVehiclePositions: jest.fn(),
}));
jest.mock('../src/features/bus/api.ts', () => ({ searchNearbyBusRoutes: jest.fn() }));

function arrival(number: string, lowFloor = false): TransitStationArrival {
  return {
    route_id: `JJB${number}`,
    route_no: number,
    direction: null,
    eta_seconds: 40,
    low_floor: lowFloor,
  };
}

const routeFeed = jest.mocked(useRouteVehiclePositions);
const firstStation = 'TAGO-38030-JJB381235018';
const nextStation = 'TAGO-38030-JJB381101003';
const firstArrival = arrival('120');
const initialProps = {
  stationId: firstStation,
  active: true,
  arrivals: [firstArrival, arrival('130'), arrival('150')],
  boardReady: true,
  currentArrivals: [],
  arrivalFetchedAt: null,
  lowFloorOnly: false,
};
const markerId = 'live-bus-120-bus-1';
const requestedRoutes = () => routeFeed.mock.lastCall?.[0].map(({ id }) => id);

beforeEach(() => {
  routeFeed.mockReturnValue({
    active: true,
    snapshots: {
      JJB120: {
        status: 'live',
        vehicles: [
          {
            id: 'bus-1',
            lat: 35.18,
            lng: 128.11,
            observed_at: '2026-11-25T00:00:00.000Z',
            low_floor: false,
            direction: null,
            estimated: false,
          },
        ],
      },
    },
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('keeps polling through an empty board and gives a slot to newly reported arrivals', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-25T00:02:00.000Z'));
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
  expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);

  await rerender({ ...initialProps, arrivals: [] });
  expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);
  expect(requestedRoutes()).toEqual(['JJB120', 'JJB130', 'JJB150']);

  await act(() => jest.advanceTimersByTime(60_000));
  const partial = [arrival('130'), arrival('150'), arrival('180')];
  await rerender({ ...initialProps, arrivals: partial });
  // The latest ETA routes get polling slots immediately. Previously measured
  // buses that lose a slot are held by the vehicle feed until they expire.
  expect(requestedRoutes()).toEqual(['JJB130', 'JJB150', 'JJB180']);
  await act(() => jest.advanceTimersByTime(60_000));
  expect(requestedRoutes()).toEqual(['JJB130', 'JJB150', 'JJB180']);
});

test('retains the same vehicle while changing stops and releases routes absent from the next board', async () => {
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
  const scope = routeFeed.mock.lastCall?.[1];
  expect(scope).not.toBeNull();
  expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);

  await rerender({ ...initialProps, arrivals: [], boardReady: false, stationId: nextStation });
  expect(requestedRoutes()).toEqual(['JJB120', 'JJB130', 'JJB150']);
  expect(routeFeed.mock.lastCall?.[1]).toBe(scope);
  expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);

  await rerender({
    ...initialProps,
    arrivals: [firstArrival, arrival('145')],
    stationId: nextStation,
  });
  expect(requestedRoutes()).toEqual(['JJB120', 'JJB145']);
  expect(routeFeed.mock.lastCall?.[1]).toBe(scope);
  expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);

  await rerender({ ...initialProps, arrivals: [], stationId: firstStation });
  expect(requestedRoutes()).toEqual([]);
  expect(result.current).toEqual([]);
});

test('drops retained routes when the filter changes or Jinju vehicles are deactivated', async () => {
  const { rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
  await rerender({ ...initialProps, lowFloorOnly: true, arrivals: [arrival('145', true)] });
  expect(requestedRoutes()).toEqual(['JJB145']);
  await rerender({ ...initialProps, active: false });
  expect(requestedRoutes()).toEqual([]);
  expect(routeFeed.mock.lastCall?.[1]).toBeNull();
});

test('uses one polling slot for TAGO aliases that query the same citywide route number', async () => {
  const alias = { ...firstArrival, route_id: 'JJB120b' };
  const { rerender } = await renderHook(useStationVehicleMarkers, {
    initialProps: {
      ...initialProps,
      arrivals: [firstArrival, alias, arrival('130'), arrival('145')],
    },
  });
  expect(requestedRoutes()).toEqual(['JJB120', 'JJB130', 'JJB145']);
  await rerender({
    ...initialProps,
    arrivals: [alias, firstArrival, arrival('130'), arrival('145')],
  });
  expect(requestedRoutes()).toEqual(['JJB120', 'JJB130', 'JJB145']);
});

test('the low-floor filter follows the newest vehicle report across route aliases', async () => {
  const row = {
    id: 'shared',
    lat: 35.18,
    lng: 128.11,
    direction: null,
    low_floor: true,
    observed_at: '2026-11-25T00:00:00.000Z',
    estimated: true,
  };
  routeFeed.mockReturnValue({
    active: true,
    snapshots: {
      JJB120a: { number: '120', status: 'live', vehicles: [row] },
      JJB120b: {
        number: '120',
        status: 'live',
        vehicles: [
          {
            ...row,
            low_floor: false,
            estimated: false,
            observed_at: '2026-11-25T00:00:30.000Z',
          },
        ],
      },
    },
  });
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
  expect(result.current).toHaveLength(1);
  expect(result.current[0]).toMatchObject({ estimated: false, lowFloor: false });
  await rerender({ ...initialProps, lowFloorOnly: true });
  expect(result.current).toEqual([]);
});

test.each([
  { label: 'empty', arrivals: [], otherRoutes: [] },
  { label: 'partial', arrivals: [arrival('180')], otherRoutes: ['JJB180'] },
])(
  'continues tracking a live GPS position on a $label ETA board for the same stop',
  async ({ arrivals, otherRoutes }) => {
    jest.useFakeTimers();
    const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
    const scope = routeFeed.mock.lastCall?.[1];
    await rerender({ ...initialProps, arrivals });
    await act(() => jest.advanceTimersByTime(110_000));

    const update = routeFeed.mock.lastCall;
    expect(update?.[1]).toBe(scope);
    routeFeed.mockReturnValue({
      active: true,
      snapshots: {
        JJB120: {
          status: 'live',
          vehicles: [
            {
              id: 'bus-1',
              lat: 35.18,
              lng: 128.11,
              observed_at: new Date().toISOString(),
              low_floor: false,
              direction: null,
              estimated: false,
            },
          ],
        },
      },
    });
    await rerender({ ...initialProps, arrivals });
    await act(() => jest.advanceTimersByTime(10_000));
    expect(requestedRoutes()?.sort()).toEqual(['JJB120', ...otherRoutes].sort());
    expect(result.current.map(({ marker }) => marker.id)).toEqual([markerId]);

    await act(() => jest.advanceTimersByTime(90_000));
    expect(requestedRoutes()).toEqual(otherRoutes);
    expect(result.current).toEqual([]);
  },
);
