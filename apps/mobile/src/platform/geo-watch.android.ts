import { requireOptionalNativeModule } from 'expo';
import * as Location from 'expo-location';
import { AppState } from 'react-native';
import type { WatchOptions } from './geo-watch.ts';
import { preferLocationFix } from './location-quality.ts';

interface AndroidLocationModule {
  addListener(
    name: 'onForegroundPosition',
    callback: (loc: Location.LocationObject) => void,
  ): Location.LocationSubscription;
  startForegroundPositionWatch(id: number, intervalMs: number, distanceM: number): Promise<void>;
  stopForegroundPositionWatch(id: number): Promise<void>;
}

let nextId = 0;
const LIVE_MAX_AGE_MS = 10_000;
const GOOGLE_FALLBACK_MS = 12_000;

export async function watchPosition(
  options: WatchOptions,
  callback: (loc: Location.LocationObject) => void,
  onError?: (reason: string) => void,
): Promise<Location.LocationSubscription> {
  const native = requireOptionalNativeModule<AndroidLocationModule>('OurRoadKakaoMap');
  const id = ++nextId;
  let stopped = false;
  let lastFix: { at: number; accuracyM: number | null } | undefined;
  const deliver = (loc: Location.LocationObject) => {
    const { latitude, longitude, accuracy } = loc.coords;
    const now = Date.now();
    const age = now - loc.timestamp;
    const fix = { at: loc.timestamp, accuracyM: accuracy };
    if (
      stopped ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > LIVE_MAX_AGE_MS ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      !preferLocationFix(lastFix, fix, now)
    )
      return false;
    lastFix = fix;
    callback(loc);
    return true;
  };
  const reportError = (reason: string) => {
    if (!stopped) onError?.(reason);
  };
  const watchGoogle = () => Location.watchPositionAsync(options, deliver, reportError);
  const googleOnly = async () => {
    const subscription = await watchGoogle();
    return {
      remove() {
        stopped = true;
        subscription.remove();
      },
    };
  };
  if (!native?.startForegroundPositionWatch) return googleOnly();

  let google: Promise<Location.LocationSubscription | undefined> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const waitForSystem = () => {
    clearTimeout(deadline);
    if (
      google ||
      stopped ||
      AppState.currentState === 'background' ||
      AppState.currentState === 'inactive'
    )
      return;
    deadline = setTimeout(() => {
      google = watchGoogle().catch((error: unknown) => {
        reportError(String(error));
        return undefined;
      });
    }, GOOGLE_FALLBACK_MS);
  };
  const system = native.addListener('onForegroundPosition', (loc) => {
    const accepted = deliver(loc);
    // Keep the platform providers active while Google also searches after a cold start.
    // A stream of imprecise measurements alone should not suppress a better provider.
    if (accepted && loc.coords.accuracy !== null && loc.coords.accuracy <= 50) waitForSystem();
  });
  try {
    await native.startForegroundPositionWatch(
      id,
      options.timeInterval ?? 1_000,
      options.distanceInterval ?? 0,
    );
  } catch {
    system.remove();
    clearTimeout(deadline);
    return googleOnly();
  }

  const removeGoogle = () => {
    const pending = google;
    google = undefined;
    void pending?.then((subscription) => subscription?.remove());
  };
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') waitForSystem();
    else {
      clearTimeout(deadline);
      removeGoogle();
    }
  });
  waitForSystem();
  return {
    remove() {
      if (stopped) return;
      stopped = true;
      clearTimeout(deadline);
      appState.remove();
      system.remove();
      void native.stopForegroundPositionWatch(id).catch(() => undefined);
      removeGoogle();
    },
  };
}
