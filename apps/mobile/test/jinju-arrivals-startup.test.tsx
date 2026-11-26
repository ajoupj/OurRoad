import { nearbyJinjuStops } from '@modu/nav-core/transit';
import { act, renderHook } from '@testing-library/react-native';
import { NetworkStateType, useNetworkState } from 'expo-network';
import { fetchStationArrivals } from '../src/features/bus/api.ts';
import { fetchNearbyBusBoard } from '../src/features/bus/nearby-stops.ts';
import { useNearbyArrivals } from '../src/features/bus/useNearbyArrivals.ts';

jest.mock('expo-network', () => ({
  NetworkStateType: { NONE: 'NONE', UNKNOWN: 'UNKNOWN' },
  useNetworkState: jest.fn(),
}));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(), set: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));
jest.mock('../src/platform/useAppForeground.ts', () => ({ useAppForeground: () => true }));
jest.mock('../src/features/bus/api.ts', () => ({ fetchStationArrivals: jest.fn() }));
jest.mock('../src/features/bus/nearby-stops.ts', () => ({ fetchNearbyBusBoard: jest.fn() }));

const jinju = { lat: 35.16421, lng: 128.16031 };
const suwon = { lat: 37.3176, lng: 127.0169 };
const bundled = nearbyJinjuStops(jinju.lat, jinju.lng, 300);
const firstStop = bundled[0]!;
const nextStop = bundled[1]!;
const loadStops = jest.mocked(fetchNearbyBusBoard);
const loadArrivals = jest.mocked(fetchStationArrivals);
const network = jest.mocked(useNetworkState);
const options: Parameters<typeof useNearbyArrivals>[0] = {
  active: true,
  center: jinju,
  stationId: undefined,
};

function pendingStops() {
  let finish!: (value: Awaited<ReturnType<typeof fetchNearbyBusBoard>>) => void;
  const result = new Promise<Awaited<ReturnType<typeof fetchNearbyBusBoard>>>((resolve) => {
    finish = resolve;
  });
  loadStops.mockReturnValueOnce(result);
  return finish;
}

beforeEach(() => {
  jest.resetAllMocks();
  network.mockReturnValue({ isConnected: true, isInternetReachable: true });
  loadStops.mockReturnValue(new Promise(() => undefined));
  loadArrivals.mockReturnValue(new Promise(() => undefined));
});

test('starts Jinju arrivals before the online stop lookup and keeps the stop when results reorder', async () => {
  const finish = pendingStops();
  const { result } = await renderHook(useNearbyArrivals, { initialProps: options });
  expect(result.current.station?.id).toBe(firstStop.station_id);
  expect(result.current.stopsStatus).toBe('ready');
  expect(result.current.localStops).toBe(true);
  expect(loadStops).toHaveBeenCalledTimes(1);
  expect(loadArrivals).toHaveBeenCalledTimes(1);
  const [stationId, signal] = loadArrivals.mock.calls[0]!;
  expect(stationId).toBe(firstStop.station_id);

  await act(async () => finish({ items: [nextStop, firstStop], offline: false }));
  expect(result.current.stops[0]?.id).toBe(nextStop.station_id);
  expect(result.current.station?.id).toBe(firstStop.station_id);
  expect(result.current.localStops).toBe(false);
  expect(loadArrivals).toHaveBeenCalledTimes(1);
  expect(signal?.aborted).toBe(false);
});

test('keeps the same seeded stop and arrivals across blur and focus after online reordering', async () => {
  const finish = pendingStops();
  loadArrivals.mockImplementationOnce(async (stationId) => ({
    status: 'live',
    station_id: stationId,
    fetched_at: new Date().toISOString(),
    poll_after_s: 30,
    items: [{ route_id: 'JJB120', route_no: '120', direction: null, eta_seconds: 90 }],
  }));
  const { result, rerender } = await renderHook(useNearbyArrivals, { initialProps: options });
  await act(async () => finish({ items: [nextStop, firstStop], offline: false }));
  expect(result.current.arrivalsStatus).toBe('live');

  await rerender({ ...options, active: false });
  expect(result.current.station?.id).toBe(firstStop.station_id);
  expect(result.current.arrivalsStatus).toBe('live');
  await rerender(options);
  expect(result.current.station?.id).toBe(firstStop.station_id);
  expect(result.current.arrivalsStatus).toBe('live');
  expect(loadArrivals).toHaveBeenCalledTimes(1);
});

test('honors an explicitly picked stop in the bundled Jinju list immediately', async () => {
  const { result } = await renderHook(useNearbyArrivals, {
    initialProps: { ...options, stationId: nextStop.station_id },
  });
  expect(result.current.station?.id).toBe(nextStop.station_id);
  expect(loadArrivals).toHaveBeenCalledTimes(1);
  expect(loadArrivals).toHaveBeenCalledWith(nextStop.station_id, expect.anything());
});

test('waits on the explicit stop if it only exists in the online list', async () => {
  const finish = pendingStops();
  const onlineStop = { ...nextStop, station_id: 'TAGO-38030-JJBNEWSTOP' };
  const { result } = await renderHook(useNearbyArrivals, {
    initialProps: { ...options, stationId: onlineStop.station_id },
  });
  expect(result.current.station).toBeNull();
  expect(result.current.stopsStatus).toBe('loading');
  expect(loadArrivals).not.toHaveBeenCalled();

  await act(async () => finish({ items: [firstStop, onlineStop], offline: false }));
  expect(result.current.station?.id).toBe(onlineStop.station_id);
  expect(loadArrivals).toHaveBeenCalledWith(onlineStop.station_id, expect.anything());
});

test('discards the provisional stops and request when the lookup center changes', async () => {
  const { result, rerender } = await renderHook(useNearbyArrivals, { initialProps: options });
  const signal = loadArrivals.mock.calls[0]?.[1];
  await rerender({ ...options, center: suwon });
  expect(signal?.aborted).toBe(true);
  expect(result.current.stops).toEqual([]);
  expect(result.current.station).toBeNull();
  expect(loadArrivals).toHaveBeenCalledTimes(1);
});

test('retains the existing offline flow without an arrival request', async () => {
  network.mockReturnValue({
    type: NetworkStateType.NONE,
    isConnected: false,
    isInternetReachable: false,
  });
  const finish = pendingStops();
  const { result } = await renderHook(useNearbyArrivals, { initialProps: options });
  expect(result.current.station).toBeNull();
  await act(async () => finish({ items: [firstStop], offline: true }));
  expect(result.current.arrivalsStatus).toBe('offline');
  expect(result.current.station?.id).toBe(firstStop.station_id);
  expect(loadArrivals).not.toHaveBeenCalled();
});
