import * as Location from 'expo-location';
import { useEffect, useState } from 'react';

const FIX_TIMEOUT_MS = 15_000;
const CURRENT_MAX_AGE_MS = 10_000;
const CACHED_MAX_AGE_MS = 30_000;
const CACHED_MAX_ACCURACY_M = 100;

export type HereFix = {
  kind: 'ok';
  lat: number;
  lng: number;
  accuracyM: number | null;
  at: number;
  cached?: true;
};

export type Here =
  | { kind: 'locating'; previous?: HereFix; previousAttempt?: number }
  | HereFix
  | { kind: 'denied' }
  | { kind: 'unavailable'; reason?: 'services-disabled' };

type Located = Exclude<Here, { kind: 'locating' }>;

function positionFix(position: Location.LocationObject): HereFix | null {
  const { latitude, longitude, accuracy } = position.coords;
  const at = position.timestamp;
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    !Number.isFinite(at) ||
    at <= 0
  ) {
    return null;
  }
  return {
    kind: 'ok',
    lat: latitude,
    lng: longitude,
    accuracyM:
      typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
        ? Math.round(accuracy)
        : null,
    at,
  };
}

async function currentFix(fresh: boolean): Promise<HereFix | null> {
  const maxAge = fresh ? 0 : CURRENT_MAX_AGE_MS;
  const options: Location.LocationOptions & Pick<PositionOptions, 'maximumAge' | 'timeout'> = {
    accuracy: Location.Accuracy.High,
    // Expo uses timeInterval as its maximum fix age on Android and maximumAge on web.
    timeInterval: maxAge,
    maximumAge: maxAge,
    mayShowUserSettingsDialog: false,
    timeout: FIX_TIMEOUT_MS,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), FIX_TIMEOUT_MS);
    });
    const position = await Promise.race([Location.getCurrentPositionAsync(options), timeout]);
    return position ? positionFix(position) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function locateOnce(
  fresh = false,
  { requestPermission = true, maxCachedAgeMs = CACHED_MAX_AGE_MS } = {},
): Promise<Located> {
  try {
    let perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted' && perm.canAskAgain && requestPermission)
      perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { kind: 'denied' };
    if (!(await Location.hasServicesEnabledAsync())) {
      return { kind: 'unavailable', reason: 'services-disabled' };
    }
    const fix = await currentFix(fresh);
    if (fix) return fix;
    const last = await Location.getLastKnownPositionAsync({
      maxAge: maxCachedAgeMs,
      requiredAccuracy: CACHED_MAX_ACCURACY_M,
    });
    const cached = last ? positionFix(last) : null;
    return cached ? { ...cached, cached: true } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function useHere(attempt = 0, enabled = true): Here {
  const [result, setResult] = useState<{ attempt: number; here: Located } | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    void locateOnce(attempt > 0).then((here) => {
      if (alive) setResult({ attempt, here });
    });
    return () => {
      alive = false;
    };
  }, [attempt, enabled]);
  if (result?.attempt === attempt) return result.here;
  return result?.here.kind === 'ok'
    ? { kind: 'locating', previous: result.here, previousAttempt: result.attempt }
    : { kind: 'locating' };
}
