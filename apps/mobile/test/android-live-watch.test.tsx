import type { LocationObject } from 'expo-location';
import { AppState } from 'react-native';
import { watchPosition } from '../src/platform/geo-watch.android.ts';

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockGoogle = jest.fn();
const mockGoogleStop = jest.fn();
const mockRemove = jest.fn();
let mockSystemFix: (fix: LocationObject) => void;

jest.mock('expo', () => ({
  requireOptionalNativeModule: () => ({
    startForegroundPositionWatch: mockStart,
    stopForegroundPositionWatch: mockStop,
    addListener: (_name: string, receive: typeof mockSystemFix) => {
      mockSystemFix = receive;
      return { remove: mockRemove };
    },
  }),
}));
jest.mock('expo-location', () => ({
  watchPositionAsync: (...args: unknown[]) => mockGoogle(...args),
}));
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));

function position(accuracy: number, ageMs = 0): LocationObject {
  return {
    coords: {
      latitude: 35.18,
      longitude: 128.09,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now() - ageMs,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockStart.mockResolvedValue(undefined);
  mockStop.mockResolvedValue(undefined);
  mockGoogle.mockResolvedValue({ remove: mockGoogleStop });
});
afterEach(() => jest.useRealTimers());

test('uses current system measurements and can follow a cold start after Google starts too', async () => {
  const receive = jest.fn();
  const subscription = await watchPosition({ timeInterval: 1000 }, receive);
  mockSystemFix(position(7, 240_000));
  expect(receive).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(25_000);
  expect(mockGoogle).toHaveBeenCalledTimes(1);
  const incoming = position(4);
  mockSystemFix(incoming);
  mockGoogle.mock.calls[0]![1](incoming);
  expect(receive).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1_000);
  mockSystemFix(position(1_800));
  expect(receive).toHaveBeenCalledTimes(1);
  const next = position(5);
  mockSystemFix(next);
  expect(receive).toHaveBeenNthCalledWith(2, next);
  subscription.remove();
  await Promise.resolve();
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockStop).toHaveBeenCalledWith(mockStart.mock.calls[0]![0]);
  expect(mockGoogleStop).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1_000);
  mockSystemFix(position(3));
  expect(receive).toHaveBeenCalledTimes(2);
});

test('opens Google immediately when the Android system cannot register an enabled provider', async () => {
  mockStart.mockRejectedValueOnce(new Error('unavailable'));
  const receive = jest.fn();
  const sub = await watchPosition({}, receive);
  expect(mockRemove).toHaveBeenCalled();
  expect(mockGoogle).toHaveBeenCalledTimes(1);
  mockGoogle.mock.calls[0]![1](position(10));
  expect(receive).toHaveBeenCalledTimes(1);
  jest.setSystemTime(Date.now() - 1_800_000);
  mockGoogle.mock.calls[0]![1](position(10));
  expect(receive).toHaveBeenCalledTimes(2);
  sub.remove();
  expect(mockGoogleStop).toHaveBeenCalled();
  mockGoogle.mock.calls[0]![1](position(4));
  expect(receive).toHaveBeenCalledTimes(2);
});

test('retries a previously failed Google subscription after returning to the foreground', async () => {
  const state = jest.mocked(AppState.addEventListener);
  const error = jest.fn();
  mockGoogle.mockRejectedValueOnce(new Error('temporarily unavailable'));
  try {
    const sub = await watchPosition({}, jest.fn(), error);
    const onChange = state.mock.calls[0]![1];
    await jest.advanceTimersByTimeAsync(12_000);
    expect(error).toHaveBeenCalledTimes(1);
    onChange('background');
    await jest.advanceTimersByTimeAsync(12_000);
    expect(mockGoogle).toHaveBeenCalledTimes(1);
    onChange('active');
    await jest.advanceTimersByTimeAsync(12_000);
    expect(mockGoogle).toHaveBeenCalledTimes(2);
    sub.remove();
    await Promise.resolve();
    expect(mockGoogleStop).toHaveBeenCalledTimes(1);
  } finally {
    state.mockClear();
  }
});

test('replaces a network area with a slightly earlier GNSS fix and returns to coarse only after signal loss', async () => {
  const receive = jest.fn();
  const sub = await watchPosition({}, receive);
  const coarse = position(2000);
  const gps = position(5, 300);
  mockSystemFix(coarse);
  mockSystemFix(gps);
  expect(receive.mock.calls.map(([fix]) => fix)).toEqual([coarse, gps]);
  mockSystemFix(coarse);
  await jest.advanceTimersByTimeAsync(12_000);
  mockSystemFix(position(2000));
  expect(receive).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(18_000);
  const laterArea = position(2000);
  mockSystemFix(laterArea);
  expect(receive).toHaveBeenNthCalledWith(3, laterArea);
  const laterGps = position(4, 300);
  mockSystemFix(laterGps);
  expect(receive).toHaveBeenNthCalledWith(4, laterGps);
  mockSystemFix(position(2, 4_000));
  expect(receive).toHaveBeenCalledTimes(4);
  sub.remove();
});
