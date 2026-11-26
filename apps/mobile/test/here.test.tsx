import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { Location as AndroidLocation, LocationProfile, type Position } from 'expo-location/next';
import { PermissionsAndroid, Platform } from 'react-native';
import {
  getAndroidGpsPosition,
  getAndroidNetworkPosition,
} from '../src/features/map/android-framework-position';
import { locationDiagnosticText } from '../src/features/map/android-location-diagnostics.ts';
import { useLastMapArea } from '../src/features/map/last-map-area.ts';
import {
  locateOnce,
  locationProblemMessageKey,
  locationRequestStatus,
} from '../src/features/map/here.ts';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  PermissionStatus: { GRANTED: 'granted' },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getProviderStatusAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
}));
jest.mock('expo-location/next', () => ({
  Location: { getPosition: jest.fn(), setLocationProvider: jest.fn() },
  LocationProfile: { LOW_POWER: 'lowPower' },
  LocationProvider: { Android: jest.fn(() => 'Android') },
}));
jest.mock('../src/features/map/android-framework-position.ts', () => ({
  ...jest.requireActual('../src/features/map/android-framework-position.android.ts'),
  getAndroidGpsPosition: jest.fn(),
  getAndroidNetworkPosition: jest.fn(),
}));

const mockLocation = jest.mocked(Location);
const mockAndroidLocation = jest.mocked(AndroidLocation);

function androidPosition(latitude: number, accuracy: number, age = 0): Position {
  return {
    coordinates: { latitude, longitude: 127 },
    horizontalAccuracy: accuracy,
    timestamp: Date.now() - age,
    altitude: null,
    mslAltitude: null,
    verticalAccuracy: null,
    mocked: false,
    heading: null,
    headingAccuracy: null,
    speed: null,
    speedAccuracy: null,
  };
}

function position(latitude: number, accuracy: number, age = 0) {
  return {
    coords: {
      latitude,
      longitude: 127,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now() - age,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockLocation.getForegroundPermissionsAsync.mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
  });
  mockLocation.hasServicesEnabledAsync.mockResolvedValue(true);
  mockLocation.getProviderStatusAsync.mockResolvedValue({
    locationServicesEnabled: true,
    backgroundModeEnabled: true,
  });
  mockAndroidLocation.getPosition.mockResolvedValue(null);
  jest.mocked(getAndroidGpsPosition).mockResolvedValue(null);
  jest.mocked(getAndroidNetworkPosition).mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('obeys the Android master location switch when the legacy provider flags disagree', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockLocation.hasServicesEnabledAsync.mockResolvedValue(false);
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37, 16));

  await expect(locateOnce(true)).resolves.toMatchObject({ kind: 'ok', lat: 37 });
  expect(mockLocation.hasServicesEnabledAsync).not.toHaveBeenCalled();

  mockLocation.getProviderStatusAsync.mockResolvedValue({
    locationServicesEnabled: false,
    backgroundModeEnabled: true,
  });
  mockLocation.hasServicesEnabledAsync.mockResolvedValue(true);
  await expect(locateOnce(true)).resolves.toEqual({
    kind: 'unavailable',
    reason: 'services-disabled',
  });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});

test('offers the cache before the fresh request finishes, then returns the fresh fix', async () => {
  const fresh = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(fresh.promise);
  mockLocation.getLastKnownPositionAsync.mockResolvedValueOnce(position(37, 30, 2_000));
  const onCachedFix = jest.fn();
  const result = locateOnce(true, { onCachedFix });

  await waitFor(() =>
    expect(onCachedFix).toHaveBeenCalledWith(expect.objectContaining({ lat: 37, cached: true })),
  );
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  fresh.resolve(position(37.1, 20));
  expect(await result).toMatchObject({ kind: 'ok', lat: 37.1 });
  expect(await result).not.toHaveProperty('cached');
  expect(onCachedFix).toHaveBeenCalledTimes(1);
});

test('reuses the accepted cache if the fresh provider fails', async () => {
  const fresh = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(fresh.promise);
  mockLocation.getLastKnownPositionAsync.mockResolvedValueOnce(position(37, 30));
  const onCachedFix = jest.fn();
  const result = locateOnce(true, { onCachedFix });

  await waitFor(() => expect(onCachedFix).toHaveBeenCalledTimes(1));
  fresh.reject(new Error('No new fix'));
  expect(await result).toEqual(onCachedFix.mock.calls[0]?.[0]);
  expect(mockLocation.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
});

test('ignores a cache that finishes after a fresh fix', async () => {
  const cache = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37.1, 20));
  mockLocation.getLastKnownPositionAsync.mockReturnValueOnce(cache.promise);
  const onCachedFix = jest.fn();

  expect(await locateOnce(true, { onCachedFix })).toMatchObject({ kind: 'ok', lat: 37.1 });
  cache.resolve(position(37, 30));
  await cache.promise;
  await Promise.resolve();
  expect(onCachedFix).not.toHaveBeenCalled();
});

test.each([
  { accuracy: 30, age: 31_000 },
  { accuracy: 101, age: 2_000 },
  { accuracy: 30, age: -1_000 },
])('requires valid age and accuracy for a cached fix (%j)', async ({ accuracy, age }) => {
  mockLocation.getCurrentPositionAsync.mockRejectedValueOnce(new Error('No new fix'));
  mockLocation.getLastKnownPositionAsync.mockResolvedValueOnce(position(37, accuracy, age));
  const onCachedFix = jest.fn();

  expect(await locateOnce(true, { onCachedFix })).toEqual({ kind: 'unavailable' });
  expect(onCachedFix).not.toHaveBeenCalled();
});

test('falls back to a balanced fix within the time limit when an accurate fix hangs', async () => {
  jest.useFakeTimers();
  const accurate = deferred<Location.LocationObject>();
  mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
  mockLocation.getCurrentPositionAsync
    .mockReturnValueOnce(accurate.promise)
    .mockResolvedValueOnce(position(37, 250));

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(9_000);

  expect(await result).toMatchObject({ kind: 'ok', lat: 37, accuracyM: 250 });
  expect(
    mockLocation.getCurrentPositionAsync.mock.calls.map(([options]) => options?.accuracy),
  ).toEqual([Location.Accuracy.High, Location.Accuracy.Balanced]);
});

test('keeps the accurate request alive when the balanced fallback fails first', async () => {
  jest.useFakeTimers();
  const accurate = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync
    .mockReturnValueOnce(accurate.promise)
    .mockRejectedValueOnce(new Error('No coarse fix'));

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(10_000);
  accurate.resolve(position(37, 15));

  expect(await result).toMatchObject({ kind: 'ok', lat: 37, accuracyM: 15 });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
});

test('tries the Android framework promptly when the Google provider hangs', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:00:00Z'));
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(
    deferred<Location.LocationObject>().promise,
  );
  mockAndroidLocation.getPosition.mockImplementationOnce(async () => androidPosition(37, 120));

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(2_001);
  expect(mockAndroidLocation.getPosition).toHaveBeenCalledWith({ maxCachedAge: 10, timeout: 12 });
  expect(await result).toMatchObject({ kind: 'ok', accuracyM: 120 });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith(
    expect.objectContaining({ accuracy: Location.Accuracy.High, timeInterval: 0 }),
  );
});

test('uses the Android network fix when Google and the default system provider both hang', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:00:30Z'));
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(
    deferred<Location.LocationObject>().promise,
  );
  mockAndroidLocation.getPosition.mockImplementation(async ({ profile } = {}) =>
    profile === LocationProfile.LOW_POWER
      ? androidPosition(35.18, 240)
      : deferred<Position>().promise,
  );

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(2_001);
  expect(mockAndroidLocation.getPosition).toHaveBeenCalledWith({
    maxCachedAge: 10,
    timeout: 12,
    profile: LocationProfile.LOW_POWER,
  });
  await expect(result).resolves.toMatchObject({ kind: 'ok', lat: 35.18, accuracyM: 240 });
});

test('uses a balanced fix and can show a recent approximate location on Android', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockLocation.getForegroundPermissionsAsync.mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'coarse' },
  });
  mockLocation.getCurrentPositionAsync.mockRejectedValueOnce(new Error('No new fix'));
  mockLocation.getLastKnownPositionAsync.mockResolvedValueOnce(position(37, 2_000, 4_000));

  expect(await locateOnce(true)).toMatchObject({ kind: 'ok', accuracyM: 2_000, cached: true });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith(
    expect.objectContaining({ accuracy: Location.Accuracy.Balanced }),
  );
  expect(mockLocation.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: 30_000 });
  expect(getAndroidGpsPosition).not.toHaveBeenCalled();
});

test('on Android a cold GPS fix at 35 seconds can still center the map after both fused paths and network expire', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2091-01-01T00:00:00Z'));
  const receiver = deferred<Position>();
  jest.mocked(getAndroidGpsPosition).mockReturnValue(receiver.promise);
  mockLocation.getCurrentPositionAsync.mockReturnValue(deferred<Location.LocationObject>().promise);
  mockAndroidLocation.getPosition.mockReturnValue(deferred<Position>().promise);
  const result = locateOnce(true);
  const finished = jest.fn();
  void result.then(finished);
  await jest.advanceTimersByTimeAsync(35_000);
  expect(finished).not.toHaveBeenCalled();
  expect(getAndroidGpsPosition).toHaveBeenCalledWith(60_000, expect.anything());
  receiver.resolve(androidPosition(35.19, 9));
  await expect(result).resolves.toMatchObject({ kind: 'ok', lat: 35.19, accuracyM: 9 });
});

test('stops the Android GPS receiver when another provider returns a fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const stopped = jest.fn();
  jest.mocked(getAndroidGpsPosition).mockImplementation(
    (_timeout, signal) =>
      new Promise((resolve) =>
        signal?.addEventListener('abort', () => {
          stopped();
          resolve(null);
        }),
      ),
  );
  mockLocation.getCurrentPositionAsync.mockResolvedValue(position(36, 22));
  await expect(locateOnce(true)).resolves.toMatchObject({ kind: 'ok', lat: 36 });
  expect(stopped).toHaveBeenCalledTimes(1);
});

test('a failed Android request reports the individual providers without including coordinates or raw error messages', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2092-01-01T00:00:00Z'));
  mockLocation.getCurrentPositionAsync.mockRejectedValue({
    code: 'ERR_LOCATION_UNAVAILABLE',
    message: 'private test string',
  });
  jest.mocked(getAndroidGpsPosition).mockRejectedValue({ code: 'E_GPS_TIMEOUT' });
  const result = await locateOnce(true);
  expect(result).toMatchObject({
    kind: 'unavailable',
    reason: 'android-gps-timeout',
    diagnostics: {
      permission: 'granted',
      services: 'on',
      providers: {
        gps: { outcome: 'timeout' },
        network: { outcome: 'empty' },
        googleHigh: { code: 'ERR_LOCATION_UNAVAILABLE' },
        system: { outcome: 'empty' },
      },
    },
  });
  if (result.kind !== 'unavailable' || !result.diagnostics)
    throw new Error('Missing Android diagnostics');
  expect(locationDiagnosticText(result.diagnostics)).toContain(
    '위성 GPS · 응답 시간 초과 (E_GPS_TIMEOUT)',
  );
  expect(locationDiagnosticText(result.diagnostics)).not.toContain('private test string');
});

test('a stuck Android service status query still allows a permitted GPS fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  mockLocation.getProviderStatusAsync.mockReturnValue(
    deferred<Location.LocationProviderStatus>().promise,
  );
  jest.mocked(getAndroidGpsPosition).mockImplementation(async () => androidPosition(36.1, 8));
  mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error('No Google fix'));
  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(4_001);
  await expect(result).resolves.toMatchObject({ kind: 'ok', lat: 36.1 });
});

test('checks the Android OS grant when Expo cannot report the permission', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockLocation.getForegroundPermissionsAsync.mockRejectedValue(
    new Error('Permission module unavailable'),
  );
  const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  mockLocation.getCurrentPositionAsync.mockResolvedValue(position(35.2, 12));
  await expect(locateOnce(true)).resolves.toMatchObject({ kind: 'ok', lat: 35.2 });
  expect(check).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test.each([
  { expo: 'coarse' as const, fine: true, expected: Location.Accuracy.High },
  { expo: 'fine' as const, fine: false, expected: Location.Accuracy.Balanced },
])(
  'uses Android grants even when Expo reports a different precision ($expo)',
  async ({ expo, fine, expected }) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({
      status: Location.PermissionStatus.GRANTED,
      granted: true,
      canAskAgain: true,
      expires: 'never',
      android: { accuracy: expo },
    });
    jest
      .spyOn(PermissionsAndroid, 'check')
      .mockImplementation(async (name) =>
        name === PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION ? fine : true,
      );
    mockLocation.getCurrentPositionAsync.mockResolvedValue(position(35, 20));
    await expect(locateOnce(true)).resolves.toMatchObject({ kind: 'ok' });
    expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ accuracy: expected }),
    );
    expect(getAndroidGpsPosition).toHaveBeenCalledTimes(fine ? 1 : 0);
  },
);

function coarseDevice(at: string) {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date(at));
  jest
    .spyOn(PermissionsAndroid, 'check')
    .mockImplementation(
      async (name) => name === PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    );
  mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error('No current position'));
  mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
}

test('a fresh coarse network update after 25 seconds replaces the provisional map cache when both one-shot providers return stale fixes', async () => {
  coarseDevice('2098-01-01T00:00:00Z');
  const stale = androidPosition(35.18, 1200, 240_000);
  mockAndroidLocation.getPosition.mockImplementation(async (options) =>
    options?.timeout === 0 ? null : stale,
  );
  const update = deferred<Position>();
  jest.mocked(getAndroidNetworkPosition).mockReturnValue(update.promise);
  const onCachedFix = jest.fn();
  const result = locateOnce(true, { mapDisplay: true, onCachedFix });
  const finished = jest.fn();
  void result.then(finished);
  await jest.advanceTimersByTimeAsync(25_000);
  expect(onCachedFix).toHaveBeenCalledWith(
    expect.objectContaining({ lat: 35.18, mapDisplayOnly: true }),
  );
  expect(finished).not.toHaveBeenCalled();
  expect(getAndroidNetworkPosition).toHaveBeenCalledWith(60_000, expect.anything());
  expect(getAndroidGpsPosition).not.toHaveBeenCalled();
  update.resolve(androidPosition(35.19, 1200));
  await expect(result).resolves.toMatchObject({ lat: 35.19, kind: 'ok' });
  expect(await result).not.toHaveProperty('mapDisplayOnly');
});

test('also listens for a fresh coarse position during route acquisition and cancels after a faster source returns', async () => {
  coarseDevice('2098-01-02T00:00:00Z');
  const stopped = jest.fn();
  jest.mocked(getAndroidNetworkPosition).mockImplementation(
    (_timeout, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => {
          stopped();
          resolve(null);
        });
      }),
  );
  mockLocation.getCurrentPositionAsync.mockImplementation(async () => position(35.19, 1000));
  await expect(locateOnce(true, { mapDisplay: true })).resolves.toMatchObject({
    kind: 'ok',
    lat: 35.19,
  });
  expect(stopped).toHaveBeenCalledTimes(1);
  await locateOnce(true, { maxCachedAgeMs: 30_000 });
  expect(getAndroidNetworkPosition).toHaveBeenCalledTimes(2);
});

test('ends a coarse network subscription when the screen cancels, and reports its timeout separately from the framework query', async () => {
  coarseDevice('2098-01-03T00:00:00Z');
  const stopped = jest.fn();
  jest.mocked(getAndroidNetworkPosition).mockImplementationOnce(
    (_timeout, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => {
          stopped();
          resolve(null);
        });
      }),
  );
  const screen = new AbortController();
  const pending = locateOnce(true, { mapDisplay: true, signal: screen.signal });
  await jest.advanceTimersByTimeAsync(1);
  screen.abort();
  await pending;
  expect(stopped).toHaveBeenCalledTimes(1);
  jest.mocked(getAndroidNetworkPosition).mockRejectedValue({ code: 'E_NETWORK_TIMEOUT' });
  const result = await locateOnce(true, { mapDisplay: true });
  expect(result).toMatchObject({
    kind: 'unavailable',
    reason: 'android-network-timeout',
    diagnostics: {
      providers: {
        networkUpdates: { outcome: 'timeout', code: 'E_NETWORK_TIMEOUT' },
        network: { outcome: 'empty' },
      },
    },
  });
  expect(locationProblemMessageKey(locationRequestStatus(result))).toBe(
    'map.location.android_network_timeout',
  );
});

test('the last-area display expires while the map remains open and accepts the next measurement', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2093-01-01T00:00:00Z'));
  const shown = await renderHook(({ at }: { at: number }) => useLastMapArea(at), {
    initialProps: { at: Date.now() - 599_000 },
  });
  expect(shown.result.current).toEqual({
    expired: false,
    text: '9분 전 확인한 대략적인 위치예요.',
  });
  await act(() => jest.advanceTimersByTimeAsync(1_001));
  expect(shown.result.current.expired).toBe(true);
  await shown.rerender({ at: Date.now() - 240_000 });
  await act(() => jest.advanceTimersByTimeAsync(1));
  expect(shown.result.current).toEqual({
    expired: false,
    text: '4분 전 확인한 대략적인 위치예요.',
  });
});

test('only the map can show a four-minute-old coarse observation, and it replaces it with the fresh fix when it arrives', async () => {
  coarseDevice('2096-01-01T00:00:00Z');
  const fresh = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(fresh.promise);
  mockAndroidLocation.getPosition.mockImplementation(async () =>
    androidPosition(35.18, 2500, 240_000),
  );
  const onCachedFix = jest.fn();
  const pending = locateOnce(true, { mapDisplay: true, onCachedFix });
  await jest.advanceTimersByTimeAsync(1);
  expect(onCachedFix).toHaveBeenCalledWith(
    expect.objectContaining({ lat: 35.18, cached: true, mapDisplayOnly: true }),
  );
  fresh.resolve(position(35.19, 1400));
  await expect(pending).resolves.toMatchObject({ kind: 'ok', lat: 35.19 });
  expect(await pending).not.toHaveProperty('mapDisplayOnly');

  await jest.advanceTimersByTimeAsync(31_000);
  const route = await locateOnce(true);
  expect(route).toMatchObject({
    kind: 'unavailable',
    diagnostics: { providers: { system: { outcome: 'stale', ageSeconds: 240 } } },
  });
  expect(locationRequestStatus(route)).toBe('android-coarse-no-fix');
});

test.each([
  { age: 600_000, accepted: true, at: '2097-01-01T00:00:00Z' },
  { age: 601_000, accepted: false, at: '2097-01-02T00:00:00Z' },
  { age: -120_000, accepted: false, at: '2097-01-03T00:00:00Z' },
])(
  'bounds the last known Android map area by the original sample time ($age ms)',
  async ({ age, accepted, at }) => {
    coarseDevice(at);
    mockAndroidLocation.getPosition.mockImplementation(async () =>
      androidPosition(35.18, 2400, age),
    );
    const result = await locateOnce(true, { mapDisplay: true });
    if (accepted) {
      expect(result).toMatchObject({ kind: 'ok', mapDisplayOnly: true, cached: true });
    } else {
      expect(result).toMatchObject({
        kind: 'unavailable',
        diagnostics: {
          providers: { network: { outcome: 'stale', ageSeconds: Math.floor(age / 1000) } },
        },
      });
      if (result.kind !== 'unavailable' || !result.diagnostics)
        throw new Error('Expected stale position details');
      expect(locationDiagnosticText(result.diagnostics)).toContain(
        age > 0 ? '601초 전 좌표' : '기기 시각보다 120초',
      );
    }
  },
);

test('keeps the Google balanced fallback after the high-accuracy fix is too old', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockLocation.getCurrentPositionAsync
    .mockResolvedValueOnce(position(36.9, 10, 11_000))
    .mockResolvedValueOnce(position(37, 150));

  expect(await locateOnce(true)).toMatchObject({ kind: 'ok', lat: 37, accuracyM: 150 });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ accuracy: Location.Accuracy.Balanced, timeInterval: 10_000 }),
  );
});

test('reuses another screen’s recent Android fix while a fresh one loads', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:01:00Z'));
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37, 180));
  await expect(locateOnce()).resolves.toMatchObject({ kind: 'ok', accuracyM: 180 });

  const fresh = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(fresh.promise);
  const onCachedFix = jest.fn();
  const result = locateOnce(true, { onCachedFix });
  await jest.advanceTimersByTimeAsync(1);
  expect(onCachedFix).toHaveBeenCalledWith(
    expect.objectContaining({ lat: 37, accuracyM: 180, cached: true }),
  );
  fresh.resolve(position(37.1, 20));
  await expect(result).resolves.toMatchObject({ kind: 'ok', lat: 37.1 });
  expect(mockLocation.getLastKnownPositionAsync).not.toHaveBeenCalled();
});

test('does not reuse an old framework location or a cache from a different permission level', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:02:00Z'));
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37, 18));
  await expect(locateOnce()).resolves.toMatchObject({ kind: 'ok' });

  mockLocation.getForegroundPermissionsAsync.mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'coarse' },
  });
  mockLocation.getCurrentPositionAsync.mockRejectedValueOnce(new Error('No Google fix'));
  mockAndroidLocation.getPosition.mockResolvedValueOnce(androidPosition(36, 2_000, 31_000));
  mockLocation.getLastKnownPositionAsync.mockResolvedValueOnce(null);
  const onCachedFix = jest.fn();

  await expect(locateOnce(true, { onCachedFix })).resolves.toMatchObject({
    kind: 'unavailable',
    reason: 'android-no-fix',
  });
  expect(onCachedFix).not.toHaveBeenCalled();
});

test('shows the recent Android framework cache while Google waits for a new fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2090-01-01T00:03:00Z'));
  const fresh = deferred<Location.LocationObject>();
  mockLocation.getCurrentPositionAsync.mockReturnValueOnce(fresh.promise);
  mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
  mockAndroidLocation.getPosition.mockImplementation(async ({ timeout } = {}) =>
    timeout === 0 ? androidPosition(35.17, 30, 8_000) : null,
  );
  const onCachedFix = jest.fn();

  const pending = locateOnce(true, { onCachedFix });
  await jest.advanceTimersByTimeAsync(1);
  expect(onCachedFix).toHaveBeenCalledWith(expect.objectContaining({ lat: 35.17, cached: true }));
  expect(mockAndroidLocation.getPosition).toHaveBeenCalledWith({ timeout: 0, maxCachedAge: 10 });

  fresh.resolve(position(35.171, 15));
  await expect(pending).resolves.toMatchObject({ kind: 'ok', lat: 35.171 });
});

test('gets a web fix when the browser cannot query permission status', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockLocation.getForegroundPermissionsAsync.mockRejectedValue(
    new Error('Permissions API unavailable'),
  );
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37, 25));

  expect(await locateOnce(true)).toMatchObject({ kind: 'ok', lat: 37 });
  expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith(
    expect.objectContaining({ accuracy: Location.Accuracy.Balanced, timeout: 15_000 }),
  );
});

test('a passive web location request does not open a permission prompt', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockLocation.getForegroundPermissionsAsync.mockRejectedValue(
    new Error('Permissions API unavailable'),
  );

  expect(await locateOnce(false, { requestPermission: false })).toEqual({ kind: 'denied' });
  expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test('starts browser positioning when the permission query never settles', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  jest.useFakeTimers();
  mockLocation.getForegroundPermissionsAsync.mockReturnValueOnce(
    deferred<Location.PermissionResponse>().promise,
  );
  mockLocation.getCurrentPositionAsync.mockResolvedValueOnce(position(37, 25));

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(1_001);

  await expect(result).resolves.toMatchObject({ kind: 'ok', lat: 37 });
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});

test.each([
  [2, 'web-position-unavailable', 'map.location.web_position_unavailable'],
  [3, 'web-position-timeout', 'map.location.web_position_timeout'],
] as const)('reports browser geolocation failure %i', async (code, reason, message) => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockLocation.getCurrentPositionAsync.mockRejectedValue({ code });

  const status = locationRequestStatus(await locateOnce(true));

  expect(status).toBe(reason);
  expect(locationProblemMessageKey(status)).toBe(message);
});

test('reports a browser timeout even when the position provider never completes', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  jest.useFakeTimers();
  mockLocation.getCurrentPositionAsync.mockReturnValue(deferred<Location.LocationObject>().promise);

  const result = locateOnce(true);
  await jest.advanceTimersByTimeAsync(15_001);

  await expect(result).resolves.toEqual({ kind: 'unavailable', reason: 'web-position-timeout' });
});

test('distinguishes web location permission denial from a missing fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  mockLocation.getCurrentPositionAsync.mockRejectedValueOnce({ code: 1 });

  const status = locationRequestStatus(await locateOnce(true));
  expect(status).toBe('denied');
  expect(locationProblemMessageKey(status)).toBe('map.location.web_denied');
  expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});

test('reports an insecure web origin before trying geolocation', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
  Object.defineProperty(globalThis, 'isSecureContext', { value: false, configurable: true });
  try {
    const status = locationRequestStatus(await locateOnce(true));
    expect(status).toBe('insecure-context');
    expect(locationProblemMessageKey(status)).toBe('map.location.insecure_context');
    expect(mockLocation.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'isSecureContext', previous);
    else Reflect.deleteProperty(globalThis, 'isSecureContext');
  }
});

test('a 2 km Android observation does not finish origin lookup before a precise GPS fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2098-01-21T00:00:00Z'));
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  const gps = deferred<Position>();
  jest.mocked(getAndroidGpsPosition).mockReturnValue(gps.promise);
  mockLocation.getCurrentPositionAsync.mockResolvedValue(position(35.18, 2000));
  const request = locateOnce(true, { maxAccuracyM: 500 });
  await jest.advanceTimersByTimeAsync(2_000);
  gps.resolve(androidPosition(35.2, 10));
  await expect(request).resolves.toMatchObject({ lat: 35.2, accuracyM: 10 });
});
