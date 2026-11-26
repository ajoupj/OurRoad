import type { RouteVehiclePositionsResponse, TransitStationArrival } from '@modu/contracts';
import { act, renderHook } from '@testing-library/react-native';
import { fetchRouteVehiclePositions, searchNearbyBusRoutes } from '../src/features/bus/api.ts';
import { useStationVehicleMarkers } from '../src/features/bus/useStationVehicleMarkers.ts';

jest.mock('../src/features/bus/api.ts', () => ({
  fetchRouteStops: jest.fn(async () => null),
  fetchRouteVehiclePositions: jest.fn(),
  fetchRouteVehicleShapes: jest.fn(async () => []),
  routeVehicleHint: jest.fn(),
  searchNearbyBusRoutes: jest.fn(),
}));
jest.mock('../src/platform/useAppForeground.ts', () => ({ useAppForeground: () => true }));

function arrival(number: string): TransitStationArrival {
  return {
    route_id: `JJB${number}`,
    route_no: number,
    direction: null,
    eta_seconds: 60,
    low_floor: true,
  };
}

function response(id: string, number: string): RouteVehiclePositionsResponse {
  const observedAt = new Date().toISOString();
  return {
    status: 'live',
    fetched_at: observedAt,
    poll_after_s: 30,
    vehicles: [
      { id, lat: 35.18, lng: 128.11, observed_at: observedAt, low_floor: true, direction: number },
    ],
  };
}

const initialProps = {
  stationId: 'TAGO-38030-JJB381235018',
  active: true,
  arrivals: [arrival('120'), arrival('130')],
  boardReady: true,
  currentArrivals: [],
  arrivalFetchedAt: null,
  lowFloorOnly: false,
};
const nextStation = 'TAGO-38030-JJB381101003';
const stopPoint = { id: nextStation, lat: 35.1803, lng: 128.1079 };
const searchHit = (number: string) => ({
  id: `JJB${number}`,
  number,
  type: null,
  start: null,
  end: null,
  nearestStop: null,
});

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('a cold empty ETA board looks up nearby services once and shows only measured buses', async () => {
  jest.useFakeTimers();
  const lookup = jest.mocked(searchNearbyBusRoutes);
  const fetch = jest.mocked(fetchRouteVehiclePositions);
  lookup.mockResolvedValue({ items: ['11', '12', '13', '14'].map(searchHit) });
  fetch.mockImplementation(async (id) =>
    id === 'JJB12'
      ? response('bus-12', '12')
      : {
          status: 'none',
          poll_after_s: 30,
          fetched_at: new Date().toISOString(),
          vehicles: [],
        },
  );
  const props = {
    ...initialProps,
    stationId: nextStation,
    stationPoint: stopPoint,
    arrivals: [],
    boardReady: false,
  };
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps: props });
  expect(lookup).not.toHaveBeenCalled();
  await rerender({ ...props, boardReady: true });
  await act(() => jest.advanceTimersByTimeAsync(120_100));
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(lookup).toHaveBeenCalledWith(
    { lat: stopPoint.lat, lng: stopPoint.lng },
    '',
    expect.anything(),
  );
  expect(new Set(fetch.mock.calls.map(([id]) => id))).toEqual(new Set(['JJB11', 'JJB12', 'JJB13']));
  expect(result.current.map(({ marker }) => marker.id)).toEqual(['live-bus-12-bus-12']);
  await rerender({ ...props, boardReady: true, arrivals: [] });
  expect(lookup).toHaveBeenCalledTimes(1);
});

test('a nearby service matching a recent GPS bus wins a fallback polling slot after changing stations', async () => {
  jest.useFakeTimers();
  jest
    .mocked(searchNearbyBusRoutes)
    .mockResolvedValue({ items: ['11', '12', '13', '120'].map(searchHit) });
  const fetch = jest.mocked(fetchRouteVehiclePositions);
  fetch.mockImplementation(async (id) => response(id, id.slice(3)));
  const props = {
    ...initialProps,
    stationPoint: { ...stopPoint, id: initialProps.stationId },
    arrivals: [arrival('120')],
  };
  const { rerender } = await renderHook(useStationVehicleMarkers, { initialProps: props });
  await act(() => jest.advanceTimersByTimeAsync(100));
  expect(searchNearbyBusRoutes).not.toHaveBeenCalled();
  await rerender({ ...props, stationId: nextStation, stationPoint: stopPoint, arrivals: [] });
  await act(() => jest.advanceTimersByTimeAsync(120_100));
  expect(new Set(fetch.mock.calls.map(([id]) => id))).toEqual(
    new Set(['JJB120', 'JJB11', 'JJB12']),
  );
  expect(fetch.mock.calls.filter(([id]) => id === 'JJB120').length).toBeGreaterThan(3);
});

test('a late nearby-route response cannot restart polling after leaving the Jinju map', async () => {
  jest.useFakeTimers();
  let finish!: (routes: { items: ReturnType<typeof searchHit>[] }) => void;
  jest.mocked(searchNearbyBusRoutes).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const props = { ...initialProps, stationId: nextStation, stationPoint: stopPoint, arrivals: [] };
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps: props });
  const signal = jest.mocked(searchNearbyBusRoutes).mock.lastCall?.[2];
  await rerender({ ...props, active: false });
  expect(signal?.aborted).toBe(true);
  await act(async () => finish({ items: [searchHit('120')] }));
  expect(fetchRouteVehiclePositions).not.toHaveBeenCalled();
  expect(result.current).toEqual([]);
});

test('preserves a real feed through a stop switch even while its next position request waits', async () => {
  jest.useFakeTimers();
  const fetch = jest.mocked(fetchRouteVehiclePositions);
  let first120 = true;
  let finish120!: (value: RouteVehiclePositionsResponse) => void;
  const update120 = new Promise<RouteVehiclePositionsResponse>((resolve) => {
    finish120 = resolve;
  });
  fetch.mockImplementation(async (routeId) => {
    if (routeId !== 'JJB120') return response(routeId, routeId.slice(3));
    if (!first120) return update120;
    first120 = false;
    return response('vehicle-120', '120');
  });
  const { result, rerender } = await renderHook(useStationVehicleMarkers, { initialProps });
  const markerIds = () => result.current.map(({ marker }) => marker.id);
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(markerIds()).toEqual(['live-bus-120-vehicle-120', 'live-bus-130-JJB130']);

  await rerender({ ...initialProps, stationId: nextStation, arrivals: [], boardReady: false });
  expect(markerIds()).toEqual(['live-bus-120-vehicle-120', 'live-bus-130-JJB130']);
  expect(fetch).toHaveBeenCalledTimes(2);

  await rerender({
    ...initialProps,
    stationId: nextStation,
    arrivals: [arrival('140'), arrival('120')],
  });
  expect(markerIds()).toContain('live-bus-130-JJB130');
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(markerIds().sort()).toEqual([
    'live-bus-120-vehicle-120',
    'live-bus-130-JJB130',
    'live-bus-140-JJB140',
  ]);

  expect(fetch.mock.calls.filter(([id]) => id === 'JJB120')).toHaveLength(1);
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  expect(fetch.mock.calls.filter(([id]) => id === 'JJB120')).toHaveLength(2);
  await act(() => finish120(response('vehicle-120', '120')));
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(markerIds().sort()).toEqual([
    'live-bus-120-vehicle-120',
    'live-bus-130-JJB130',
    'live-bus-140-JJB140',
  ]);
  expect(fetch.mock.calls.filter(([id]) => id === 'JJB130')).toHaveLength(1);
  await act(() => jest.advanceTimersByTimeAsync(300_001));
  expect(markerIds()).not.toContain('live-bus-130-JJB130');
});

test('a partial ETA board cannot evict a moving vehicle before the same-stop grace elapses', async () => {
  jest.useFakeTimers();
  const fetch = jest.mocked(fetchRouteVehiclePositions);
  fetch.mockImplementation(async (id) => response(id, id.slice(3)));
  const props = { ...initialProps, arrivals: ['120', '130', '140'].map(arrival) };
  const { result, rerender } = await renderHook(useStationVehicleMarkers, {
    initialProps: props,
  });
  await act(() => jest.advanceTimersByTimeAsync(50));
  const visibleVehicle = 'live-bus-120-JJB120';
  expect(result.current.some(({ marker }) => marker.id === visibleVehicle)).toBe(true);

  await rerender({ ...props, arrivals: ['130', '140', '150'].map(arrival) });
  await act(() => jest.advanceTimersByTimeAsync(90_000));
  expect(result.current.some(({ marker }) => marker.id === visibleVehicle)).toBe(true);
  expect(fetch.mock.calls.filter(([id]) => id === 'JJB120')).toHaveLength(4);
  expect(fetch.mock.calls.some(([id]) => id === 'JJB150')).toBe(false);

  await act(() => jest.advanceTimersByTimeAsync(30_100));
  expect(fetch.mock.calls.some(([id]) => id === 'JJB150')).toBe(true);
  await act(() => jest.advanceTimersByTimeAsync(80_000));
  expect(result.current.some(({ marker }) => marker.id === visibleVehicle)).toBe(false);
});

test('a first empty board and temporary absence of a station keep a measured bus until its finite expiry', async () => {
  jest.useFakeTimers();
  const fetch = jest.mocked(fetchRouteVehiclePositions);
  fetch.mockImplementation(async () => response('vehicle-120', '120'));
  const initial = {
    ...initialProps,
    stationId: initialProps.stationId as string | null,
    arrivals: [arrival('120')],
  };
  const { result, rerender } = await renderHook(useStationVehicleMarkers, {
    initialProps: initial,
  });
  await act(() => jest.advanceTimersByTimeAsync(50));
  const id = result.current[0]?.marker.id;
  expect(id).toBe('live-bus-120-vehicle-120');

  await rerender({ ...initial, stationId: nextStation, arrivals: [], boardReady: true });
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(result.current[0]).toMatchObject({ marker: { id }, estimated: true });
  await rerender({ ...initial, stationId: null, arrivals: [], boardReady: false });
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(result.current[0]?.marker.id).toBe(id);

  // The real vehicle returns with the opposite direction's TAGO route ID.
  await rerender({
    ...initial,
    stationId: nextStation,
    arrivals: [{ ...arrival('120'), route_id: 'JJB120b' }],
  });
  await act(() => jest.advanceTimersByTimeAsync(50));
  expect(result.current.map(({ marker }) => marker.id)).toEqual([id]);
  expect(result.current[0]?.estimated).toBe(false);
  await rerender({ ...initial, active: false });
  expect(result.current).toEqual([]);
});
