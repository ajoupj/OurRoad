import { afterEach, expect, it, vi } from 'vitest';
import { watchPosition } from '../src/platform/geo-watch.web.ts';

vi.mock('expo-location', () => ({ Accuracy: { Balanced: 3 } }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('serializes fallback requests and ignores results after stopping the watch', async () => {
  vi.useFakeTimers();
  const geolocation = {
    watchPosition: vi.fn(() => 7),
    getCurrentPosition: vi.fn<Geolocation['getCurrentPosition']>(),
    clearWatch: vi.fn(),
  };
  vi.stubGlobal('navigator', { geolocation });
  const receive = vi.fn();
  const watch = await watchPosition({ timeInterval: 1_000 }, receive);

  vi.advanceTimersByTime(10_000);
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
  expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);

  const failure = { code: 3, message: 'Timed out' } as GeolocationPositionError;
  geolocation.getCurrentPosition.mock.calls[0]?.[1]?.(failure);
  vi.advanceTimersByTime(2_000);
  expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(2);

  const position = {
    coords: {
      latitude: 37.25,
      longitude: 127,
      accuracy: 10,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  } as GeolocationPosition;
  geolocation.getCurrentPosition.mock.calls[1]?.[0](position);
  expect(receive).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(2_000);
  expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(3);
  watch.remove();
  geolocation.getCurrentPosition.mock.calls[2]?.[0]({ ...position, timestamp: Date.now() });
  vi.advanceTimersByTime(10_000);
  expect(receive).toHaveBeenCalledTimes(1);
  expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(3);
  expect(geolocation.clearWatch).toHaveBeenCalledWith(7);
});

it('reports unavailable geolocation instead of starting an empty watch', async () => {
  vi.stubGlobal('navigator', {});
  await expect(watchPosition({}, vi.fn())).rejects.toThrow('Browser geolocation is unavailable');
});
