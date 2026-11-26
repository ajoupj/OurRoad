import type { LocationObject } from 'expo-location';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startNavTracking, stopNavTracking } from '../src/platform/location.ts';

type TaskHandler = (task: { data: { locations: LocationObject[] } }) => Promise<void>;
const mocks = vi.hoisted(() => ({
  task: undefined as TaskHandler | undefined,
  permission: vi.fn(),
  background: vi.fn(),
  requestBackground: vi.fn(),
  startTask: vi.fn(),
  stopTask: vi.fn(),
  watch: vi.fn(),
  removeWatch: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-task-manager', () => ({
  defineTask: (_name: string, handler: TaskHandler) => {
    mocks.task = handler;
  },
}));
vi.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  getBackgroundPermissionsAsync: mocks.background,
  requestBackgroundPermissionsAsync: mocks.requestBackground,
  hasStartedLocationUpdatesAsync: async () => true,
  startLocationUpdatesAsync: mocks.startTask,
  stopLocationUpdatesAsync: mocks.stopTask,
}));
vi.mock('../src/platform/foreground-location-permission.ts', () => ({
  getForegroundLocationPermission: mocks.permission,
}));
vi.mock('../src/platform/location-services.ts', () => ({
  locationServicesEnabled: async () => true,
}));
vi.mock('../src/platform/geo-watch', () => ({ watchPosition: mocks.watch }));

const granted = { status: 'granted' };
function measurement(timestamp: number, accuracy = 5): LocationObject {
  return {
    timestamp,
    coords: {
      latitude: 35.18,
      longitude: 128.08,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: 51,
      speed: 1.3,
    },
  };
}

beforeEach(() => {
  mocks.permission.mockReset().mockResolvedValue(granted);
  mocks.background.mockReset().mockResolvedValue(granted);
  mocks.requestBackground.mockReset();
  mocks.startTask.mockReset().mockResolvedValue(undefined);
  mocks.watch.mockReset().mockResolvedValue({ remove: mocks.removeWatch });
  mocks.removeWatch.mockClear();
});
afterEach(stopNavTracking);

it('keeps foreground updates flowing while checking the existing background grant and after registration', async () => {
  let decide!: (permission: typeof granted) => void;
  mocks.background.mockReturnValue(
    new Promise((resolve) => {
      decide = resolve;
    }),
  );
  const sink = vi.fn();
  const tracking = await startNavTracking(sink);
  if (tracking.status !== 'ok') throw new Error('Expected a foreground subscription');
  expect(tracking.mode).toBe('foreground');
  expect(mocks.permission).toHaveBeenCalledWith(true, expect.any(Function));
  const tick = mocks.watch.mock.calls[0]![1] as (value: LocationObject) => void;
  const first = Date.now() - 3_000;
  tick(measurement(first));
  expect(sink).toHaveBeenLastCalledWith(
    expect.objectContaining({ t: first, heading: 51, speed: 1.3 }),
  );
  decide(granted);
  expect(await tracking.backgroundReady).toBe(true);
  expect(mocks.startTask).toHaveBeenCalledTimes(1);
  tick(measurement(first + 1_000));

  await mocks.task!({
    data: {
      locations: [measurement(first), measurement(first + 1_000), measurement(first + 1_500, 500)],
    },
  });
  expect(sink).toHaveBeenCalledTimes(2);
  await tracking.stop();
  tick(measurement(Date.now()));
  expect(sink).toHaveBeenCalledTimes(2);
  expect(mocks.removeWatch).toHaveBeenCalledTimes(1);
});

it('stays in the foreground without a settings prompt and enables screen-off tracking after an explicit settings change', async () => {
  mocks.background.mockResolvedValue({ status: 'denied', canAskAgain: true });
  const sink = vi.fn();
  const tracking = await startNavTracking(sink);
  if (tracking.status !== 'ok' || !tracking.refreshBackground)
    throw new Error('Expected a walking watch');
  expect(await tracking.backgroundReady).toBe(false);
  expect(mocks.requestBackground).not.toHaveBeenCalled();
  const tick = mocks.watch.mock.calls[0]![1];
  const now = Date.now();
  tick(measurement(now, 1_500));
  tick(measurement(now, 5));
  tick(measurement(now, 10));
  expect(sink.mock.calls.map(([fix]) => fix.accuracy_m)).toEqual([1_500, 5]);
  mocks.background.mockResolvedValue(granted);
  expect(await Promise.all([tracking.refreshBackground(), tracking.refreshBackground()])).toEqual([
    true,
    true,
  ]);
  expect(mocks.startTask).toHaveBeenCalledTimes(1);
  expect(mocks.watch).toHaveBeenCalledTimes(1);
});

it('cancels pending background setup when the navigation session is aborted', async () => {
  let decide!: (permission: typeof granted) => void;
  mocks.background.mockReturnValue(
    new Promise((resolve) => {
      decide = resolve;
    }),
  );
  const controller = new AbortController();
  const result = await startNavTracking(vi.fn(), { signal: controller.signal });
  if (result.status !== 'ok') throw new Error('Expected a foreground subscription');
  controller.abort();
  decide(granted);
  expect(await result.backgroundReady).toBe(false);
  expect(mocks.startTask).not.toHaveBeenCalled();
  expect(mocks.removeWatch).toHaveBeenCalledTimes(1);
});

it('keeps background delivery usable when foreground registration fails', async () => {
  mocks.watch.mockRejectedValue(new Error('Foreground provider unavailable'));
  const sink = vi.fn();
  const tracking = await startNavTracking(sink);
  expect(tracking).toMatchObject({ status: 'ok', mode: 'background' });
  await mocks.task!({ data: { locations: [measurement(Date.now())] } });
  expect(sink).toHaveBeenCalledTimes(1);
});

it('rejects a stale stop position delivered by the background task during a ride', async () => {
  const sink = vi.fn();
  const r = await startNavTracking(sink, { activity: 'vehicle' });
  if (r.status !== 'ok') throw new Error('Expected a registered ride subscription');
  await r.backgroundReady;
  const now = Date.now();
  await mocks.task!({ data: { locations: [measurement(now - 65_000)] } });
  expect(sink).not.toHaveBeenCalled();
  await mocks.task!({ data: { locations: [measurement(now)] } });
  expect(sink).toHaveBeenCalledTimes(1);
});
