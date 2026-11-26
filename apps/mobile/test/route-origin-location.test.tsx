import * as Location from 'expo-location';
import { locateOnce } from '../src/features/map/here.ts';
import {
  rememberRouteOrigin,
  resolveOrigin,
  startOriginWarmup,
} from '../src/features/routes/request.ts';

jest.mock('expo-location', () => ({
  PermissionStatus: { GRANTED: 'granted' },
  getForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
}));
jest.mock('../src/api/client.ts', () => ({ api: {} }));
jest.mock('../src/features/settings/index.ts', () => ({}));
jest.mock('../src/features/map/here.ts', () => ({ locateOnce: jest.fn() }));
jest.mock('../src/features/offline/walking-source.ts', () => ({
  loadOfflineWalkingGraph: jest.fn(),
}));

const locate = jest.mocked(locateOnce);
const location = jest.mocked(Location);
const coord = { lat: 37.267, lng: 127.003 };

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:00:00Z'));
  location.getForegroundPermissionsAsync.mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
  });
  location.hasServicesEnabledAsync.mockResolvedValue(true);
});

afterEach(() => {
  jest.useRealTimers();
});

test('uses the recent location from the map while keeping its accuracy', async () => {
  rememberRouteOrigin({ kind: 'ok', ...coord, accuracyM: 180, at: Date.now() - 20_000 });

  await expect(resolveOrigin(null)).resolves.toEqual({
    status: 'ok',
    origin: { ...coord, accuracy_m: 180 },
  });
  expect(locate).not.toHaveBeenCalled();
});

test('a retry asks for a fresh fix and returns the provider failure reason', async () => {
  locate.mockResolvedValue({ kind: 'unavailable', reason: 'services-disabled' });

  await expect(resolveOrigin(null, { refresh: true })).resolves.toEqual({
    status: 'unavailable',
    reason: 'services-disabled',
  });
  expect(locate).toHaveBeenCalledWith(true, {
    requestPermission: true,
    maxCachedAgeMs: 30_000,
    maxAccuracyM: 500,
    signal: expect.anything(),
  });
});

test('an interactive lookup immediately cancels passive acquisition and ignores its late completion', async () => {
  jest.setSystemTime(Date.now() + 720_000);
  let finishPassive!: (value: Awaited<ReturnType<typeof locateOnce>>) => void;
  locate.mockReturnValueOnce(
    new Promise((r) => {
      finishPassive = r;
    }),
  );
  const stop = startOriginWarmup();
  jest.advanceTimersByTime(5_000);
  const passive = locate.mock.calls[0]![1]!.signal!;
  locate.mockResolvedValueOnce({ kind: 'ok', ...coord, accuracyM: 8, at: Date.now() });
  const active = resolveOrigin(null, { refresh: true });
  expect(passive.aborted).toBe(true);
  await expect(active).resolves.toEqual({ status: 'ok', origin: { ...coord, accuracy_m: 8 } });
  finishPassive({ kind: 'ok', lat: 0, lng: 0, accuracyM: 10, at: Date.now() + 1 });
  stop();
  await expect(resolveOrigin(null)).resolves.toEqual({
    status: 'ok',
    origin: { ...coord, accuracy_m: 8 },
  });
});

test('only the last caller leaving cancels a shared active origin and the next screen starts immediately', async () => {
  locate.mockReturnValueOnce(new Promise(() => {}));
  const first = new AbortController();
  const second = new AbortController();
  const r1 = resolveOrigin(null, { refresh: true, signal: first.signal });
  const r2 = resolveOrigin(null, { refresh: true, signal: second.signal });
  expect(locate).toHaveBeenCalledTimes(1);
  const native = locate.mock.calls[0]![1]!.signal!;
  first.abort();
  await expect(r1).resolves.toMatchObject({ status: 'unavailable' });
  expect(native.aborted).toBe(false);
  second.abort();
  await expect(r2).resolves.toMatchObject({ status: 'unavailable' });
  expect(native.aborted).toBe(true);
  locate.mockResolvedValueOnce({ kind: 'ok', ...coord, accuracyM: 12, at: Date.now() });
  await expect(resolveOrigin(null, { refresh: true })).resolves.toEqual({
    status: 'ok',
    origin: { ...coord, accuracy_m: 12 },
  });
});

test('stopping search releases its native warmup even when the provider is silent', () => {
  locate.mockReturnValueOnce(new Promise(() => {}));
  const stop = startOriginWarmup();
  jest.advanceTimersByTime(5_000);
  const native = locate.mock.calls[0]![1]!.signal!;
  stop();
  expect(native.aborted).toBe(true);
});

test('prefers a materially more accurate map measurement even if its timestamp is slightly older', async () => {
  jest.setSystemTime(Date.now() + 180_000);
  rememberRouteOrigin({ kind: 'ok', ...coord, accuracyM: 400, at: Date.now() });
  rememberRouteOrigin({
    kind: 'ok',
    lat: coord.lat + 0.001,
    lng: coord.lng,
    accuracyM: 8,
    at: Date.now() - 400,
  });
  await expect(resolveOrigin(null)).resolves.toMatchObject({
    status: 'ok',
    origin: { lat: coord.lat + 0.001, accuracy_m: 8 },
  });
});

test('does not reuse a precise map fix after the permission changes to approximate', async () => {
  jest.setSystemTime(Date.now() + 420_000);
  rememberRouteOrigin({ kind: 'ok', ...coord, accuracyM: 8, at: Date.now() });
  location.getForegroundPermissionsAsync.mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'coarse' },
  });
  locate.mockResolvedValue({
    kind: 'ok',
    ...coord,
    accuracyM: 2000,
    approximatePermission: true,
    at: Date.now(),
  });
  await expect(resolveOrigin(null)).resolves.toEqual({
    status: 'unavailable',
    reason: 'location-too-imprecise',
  });
});

test('a passive warm-up cannot prevent the planner from asking for permission', async () => {
  jest.setSystemTime(Date.now() + 60_000);
  locate.mockResolvedValueOnce({ kind: 'denied' });
  locate.mockResolvedValueOnce({ kind: 'ok', ...coord, accuracyM: 14, at: Date.now() });

  const stop = startOriginWarmup();
  try {
    jest.advanceTimersByTime(5_000);
    await expect(resolveOrigin(null)).resolves.toEqual({
      status: 'ok',
      origin: { ...coord, accuracy_m: 14 },
    });
    expect(locate.mock.calls.map(([, options]) => options?.requestPermission)).toEqual([
      false,
      true,
    ]);
  } finally {
    stop();
  }
});

test('retries an unavailable passive lookup using the active request budget', async () => {
  jest.setSystemTime(Date.now() + 120_000);
  locate.mockResolvedValueOnce({ kind: 'unavailable', reason: 'android-no-fix' });
  locate.mockResolvedValueOnce({ kind: 'ok', ...coord, accuracyM: 12, at: Date.now() });
  const stop = startOriginWarmup();
  try {
    jest.advanceTimersByTime(5_000);
    await expect(resolveOrigin(null)).resolves.toMatchObject({ status: 'ok', origin: coord });
    expect(locate.mock.calls.map(([, options]) => options?.requestPermission)).toEqual([
      false,
      true,
    ]);
  } finally {
    stop();
  }
});

test('does not turn a 1.8 km uncertainty into a 500 m walking origin', async () => {
  jest.setSystemTime(Date.now() + 240_000);
  const fix = { kind: 'ok' as const, ...coord, at: Date.now(), accuracyM: 1800 };
  rememberRouteOrigin(fix);
  locate.mockResolvedValue(fix);
  await expect(resolveOrigin(null)).resolves.toEqual({
    status: 'unavailable',
    reason: 'location-too-imprecise',
  });
  expect(locate).toHaveBeenCalled();
});
