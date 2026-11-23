import * as Location from 'expo-location';
import type { ReportLocation } from './draft.ts';
import { watchPosition } from '../../platform/geo-watch.ts';

export const LOCATION_CONFIRM_ACCURACY_M = 20;
const BUFFER = 20;
const WINDOW_MS = 10_000;

interface Sample {
  t: number;
  lat: number;
  lng: number;
  accuracy_m: number;
}

export function createLocationBuffer() {
  const samples: Sample[] = [];
  return {
    push(s: Sample) {
      samples.push(s);
      if (samples.length > BUFFER) samples.shift();
    },
    best(shotAt: number): ReportLocation | null {
      const near = samples.filter((s) => Math.abs(s.t - shotAt) <= WINDOW_MS);
      if (near.length === 0) return null;
      const b = near.reduce((a, s) => (s.accuracy_m < a.accuracy_m ? s : a));
      return { lat: b.lat, lng: b.lng, accuracy_m: Math.round(b.accuracy_m), source: 'GNSS' };
    },
  };
}

export type LocationBuffer = ReturnType<typeof createLocationBuffer>;

export async function watchReportLocation(
  buffer: LocationBuffer,
  signal: AbortSignal,
): Promise<void> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (signal.aborted || perm.status !== 'granted') return;
    const sub = await watchPosition(
      { accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 },
      (p) => {
        if (signal.aborted || typeof p.coords.accuracy !== 'number') return;
        buffer.push({
          t: p.timestamp,
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy_m: p.coords.accuracy,
        });
      },
    );
    if (signal.aborted) sub.remove();
    else signal.addEventListener('abort', () => sub.remove(), { once: true });
  } catch {
    // The captured photo can still use a location picked by the user.
  }
}

export async function freshFix(
  buffer: LocationBuffer,
  shotAt: number,
  signal: AbortSignal,
  timeoutMs = 5_000,
): Promise<ReportLocation | null> {
  const have = buffer.best(shotAt);
  if (have) return have;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (signal.aborted || perm.status !== 'granted') return null;
    const p = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        maximumAge: 2_000,
        timeout: timeoutMs,
      } as Location.LocationOptions),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), timeoutMs);
      }),
    ]);
    if (signal.aborted || !p || typeof p.coords.accuracy !== 'number') return null;
    buffer.push({
      t: p.timestamp,
      lat: p.coords.latitude,
      lng: p.coords.longitude,
      accuracy_m: p.coords.accuracy,
    });
    return buffer.best(shotAt);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function relocate(): Promise<ReportLocation | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const p = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Highest,
        maximumAge: 0,
      } as Location.LocationOptions),
      new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
    ]);
    if (!p || typeof p.coords.accuracy !== 'number') return null;
    return {
      lat: p.coords.latitude,
      lng: p.coords.longitude,
      accuracy_m: Math.round(p.coords.accuracy),
      source: 'GNSS',
    };
  } catch {
    return null;
  }
}

export const needsLocationCheck = (loc: ReportLocation | null): boolean =>
  !loc || (loc.source === 'GNSS' && loc.accuracy_m > LOCATION_CONFIRM_ACCURACY_M);
