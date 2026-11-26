import type { RouteStopsResponse, RouteVehiclePositionsResponse } from '@modu/contracts';
import { act, renderHook } from '@testing-library/react-native';
import {
  fetchRouteStops,
  fetchRouteVehiclePositions,
  fetchRouteVehicleShapes,
  routeVehicleHint,
} from '../src/features/bus/api.ts';
import { useRouteVehiclePositions } from '../src/features/bus/useRouteVehiclePositions.ts';
import type { VehicleArrivalHint } from '../src/features/bus/vehicle-motion.ts';
import { useAppForeground } from '../src/platform/useAppForeground.ts';

jest.mock('../src/features/bus/api.ts', () => ({
  fetchRouteStops: jest.fn(),
  fetchRouteVehiclePositions: jest.fn(),
  fetchRouteVehicleShapes: jest.fn(),
  routeVehicleHint: jest.fn(),
}));
jest.mock('../src/platform/useAppForeground.ts', () => ({ useAppForeground: jest.fn() }));

function current(id: string): RouteVehiclePositionsResponse {
  const observed_at = new Date().toISOString();
  return {
    status: 'live',
    fetched_at: observed_at,
    poll_after_s: 30,
    vehicles: [{ id, observed_at, lat: 35.18, lng: 128.1, low_floor: true, direction: null }],
  };
}

function useStationRoutes({ routes, scope }: { routes: string[]; scope: string | null }) {
  return useRouteVehiclePositions(
    routes.map((number) => ({ id: number, number })),
    scope,
    { retainRemovedTracks: true },
  );
}

const fetch = jest.mocked(fetchRouteVehiclePositions);
const tick = async (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  jest.mocked(useAppForeground).mockReturnValue(true);
});
afterEach(() => jest.useRealTimers());

function path(routeId: string): RouteStopsResponse {
  const [lng, lat] = [128.1, 35.18];
  const stop = {
    station_id: 'stop',
    seq: 1,
    name: '정류장',
    lat,
    lng: lng + 0.001,
    turn_point: false,
  };
  const now = new Date().toISOString();
  return {
    route_id: routeId,
    route_no: '120',
    reference_synced_at: now,
    stops: [stop],
    shape: {
      coordinates: [
        [lng, lat],
        [stop.lng, stop.lat],
      ],
      synced_at: now,
    },
  };
}

function stopHint(routeId: string) {
  return new Map<string, VehicleArrivalHint>([
    [routeId, { stationId: 'stop', etaSeconds: 20, fetchedAt: Date.now() }],
  ]);
}

test('changing one route leaves a shared route request in flight and expires detached measurements', async () => {
  let finish!: (response: RouteVehiclePositionsResponse) => void;
  fetch.mockImplementation(async (id) =>
    id === '120'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : current(id),
  );
  const { result, rerender } = await renderHook(useStationRoutes, {
    initialProps: { routes: ['120', '250'], scope: 'jinju' },
  });
  await tick(50);
  expect(result.current.snapshots['250']?.vehicles).toHaveLength(1);
  const firstSignal = fetch.mock.calls[0]?.[1];
  await rerender({ routes: ['120', '290'], scope: 'jinju' });
  expect(firstSignal?.aborted).toBe(false);
  expect(fetch.mock.calls.map(([id]) => id)).toEqual(['120', '250', '290']);
  expect(result.current.snapshots['250']?.vehicles[0]?.estimated).toBe(true);
  await act(() => finish(current('120')));
  await tick(50);
  expect(result.current.snapshots['120']?.vehicles[0]?.id).toBe('120');
  await rerender({ routes: [], scope: 'jinju' });
  expect(result.current.snapshots['120']?.vehicles).toHaveLength(1);
  await tick(5 * 60_000);
  expect(result.current.snapshots).toEqual({});
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('resumes a recent position pending the next reply, but never replays an expired measurement', async () => {
  const props = { routes: ['120'], scope: 'jinju' };
  fetch.mockResolvedValueOnce(current('120')).mockImplementation(() => new Promise(() => {}));
  const { result, rerender } = await renderHook(useStationRoutes, { initialProps: props });
  await tick(50);
  jest.mocked(useAppForeground).mockReturnValue(false);
  await rerender({ ...props });
  expect(result.current.snapshots).toEqual({});
  await tick(15_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  jest.mocked(useAppForeground).mockReturnValue(true);
  await rerender({ ...props });
  expect(result.current.snapshots['120']?.vehicles[0]).toMatchObject({
    id: '120',
    estimated: true,
  });
  jest.mocked(useAppForeground).mockReturnValue(false);
  await rerender({ ...props });
  await tick(5 * 60_000);
  jest.mocked(useAppForeground).mockReturnValue(true);
  await rerender({ ...props });
  expect(result.current.snapshots['120']?.vehicles ?? []).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('starts motion when route geometry arrives after the first GPS reading', async () => {
  const route = path('JJB120-LATE-SHAPE');
  let finish!: (value: RouteStopsResponse) => void;
  jest.mocked(fetchRouteStops).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fetch.mockResolvedValue(current('bus'));
  const arrivalHints = stopHint(route.route_id);
  const { result } = await renderHook(() =>
    useRouteVehiclePositions([{ id: route.route_id, number: route.route_no }], 'late-shape', {
      loadGeometry: true,
      arrivalHints,
    }),
  );
  await tick(50);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]).toMatchObject({
    lng: 128.1,
    estimated: false,
  });
  await act(() => finish(route));
  await tick(2_100);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]?.lng ?? 0).toBeGreaterThan(128.1);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]?.estimated).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('uses a later reported arrival without waiting for another GPS poll', async () => {
  const route = path('JJB120-LATE-ETA');
  fetch.mockResolvedValue(current('bus'));
  const { result, rerender } = await renderHook(
    ({ arrivalHints }: { arrivalHints?: ReadonlyMap<string, VehicleArrivalHint> }) =>
      useRouteVehiclePositions([{ id: route.route_id, number: route.route_no }], 'late-eta', {
        routeStops: route,
        arrivalHints,
      }),
    { initialProps: {} },
  );
  await tick(2_100);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]).toMatchObject({
    lng: 128.1,
    estimated: false,
  });
  await rerender({ arrivalHints: stopHint(route.route_id) });
  await tick(2_100);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]?.lng ?? 0).toBeGreaterThan(128.1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('loads the measured vehicle variant, then replays GPS against its own shape', async () => {
  const route = path('JJB120-VARIANT');
  const live = current('bus');
  fetch.mockResolvedValue(live);
  jest.mocked(routeVehicleHint).mockReturnValue({ variantId: 'JJB-local-120-1', dir: '1' });
  jest.mocked(fetchRouteVehicleShapes).mockResolvedValue([
    {
      variantId: 'JJB-local-120-1',
      dir: '1',
      coordinates: route.shape!.coordinates,
      stops: route.stops.map(({ lat, lng, station_id }) => ({
        id: '2',
        lat,
        lng,
        stationId: station_id,
      })),
    },
  ]);
  const arrivalHints = stopHint(route.route_id);
  const { result } = await renderHook(() =>
    useRouteVehiclePositions([{ id: route.route_id, number: route.route_no }], 'vehicle-variant', {
      arrivalHints,
    }),
  );
  await tick(2_100);
  expect(result.current.snapshots[route.route_id]?.vehicles[0]?.lng ?? 0).toBeGreaterThan(128.1);
  expect(fetchRouteVehicleShapes).toHaveBeenCalledWith(
    route.route_id,
    expect.any(AbortSignal),
    route.route_no,
    live.vehicles,
  );
  expect(jest.mocked(fetchRouteVehicleShapes).mock.calls[0]?.[3]?.[0]).toBe(live.vehicles[0]);
  await tick(30_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetchRouteVehicleShapes).toHaveBeenCalledTimes(1);
});
