import * as Location from 'expo-location';
import type { WatchOptions } from './geo-watch.ts';

const toObject = (p: GeolocationPosition): Location.LocationObject => ({
  coords: {
    latitude: p.coords.latitude,
    longitude: p.coords.longitude,
    altitude: p.coords.altitude,
    accuracy: p.coords.accuracy,
    altitudeAccuracy: p.coords.altitudeAccuracy,
    heading: p.coords.heading,
    speed: p.coords.speed,
  },
  timestamp: p.timestamp,
});

export async function watchPosition(
  options: WatchOptions,
  callback: (loc: Location.LocationObject) => void,
  onError?: (reason: string) => void,
): Promise<Location.LocationSubscription> {
  const geo = (globalThis as { navigator?: Navigator }).navigator?.geolocation;
  if (!geo) throw new Error('Browser geolocation is unavailable');
  const high = (options.accuracy ?? Location.Accuracy.Balanced) > Location.Accuracy.Balanced;
  const opts: PositionOptions = { enableHighAccuracy: high, maximumAge: 0, timeout: 20_000 };
  const every = Math.max(2_000, options.timeInterval ?? 2_000);
  let last = 0;
  let stopped = false;
  let pollPending = false;
  const emit = (p: GeolocationPosition) => {
    if (stopped || p.timestamp <= last) return;
    last = p.timestamp;
    callback(toObject(p));
  };
  const id = geo.watchPosition(emit, (error) => onError?.(error.message), opts);
  const poll = setInterval(() => {
    if (pollPending || Date.now() - last < every) return;
    pollPending = true;
    geo.getCurrentPosition(
      (position) => {
        pollPending = false;
        emit(position);
      },
      () => {
        pollPending = false;
      },
      opts,
    );
  }, every);
  return {
    remove() {
      stopped = true;
      clearInterval(poll);
      geo.clearWatch(id);
    },
  };
}
