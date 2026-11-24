import { requireOptionalNativeModule } from 'expo';
import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

export const MIN_STEP_DEG = 3;
export const MIN_INTERVAL_MS = 80;
const HEADING_EXPIRES_MS = 2_500;

type HeadingReference = { lat: number; lng: number };
type AndroidHeadingModule = {
  addListener(
    event: 'onDeviceHeading',
    listener: (sample: { heading: number | null }) => void,
  ): { remove(): void };
  setHeadingReference(lat: number | null, lng: number | null): void;
};

const androidHeading =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<AndroidHeadingModule>('OurRoadKakaoMap')
    : null;

export const normalizeDeg = (d: number): number => ((d % 360) + 360) % 360;

export function angleDiff(a: number, b: number): number {
  const d = Math.abs(normalizeDeg(a) - normalizeDeg(b));
  return d > 180 ? 360 - d : d;
}

export interface OrientationLike {
  alpha: number | null;
  absolute?: boolean;
  webkitCompassHeading?: number;
}

export function webEventHeading(e: OrientationLike, screenAngle = 0): number | null {
  if (
    typeof e.webkitCompassHeading === 'number' &&
    Number.isFinite(e.webkitCompassHeading) &&
    e.webkitCompassHeading >= 0
  )
    return normalizeDeg(e.webkitCompassHeading + screenAngle);
  if (e.absolute === true && typeof e.alpha === 'number' && Number.isFinite(e.alpha))
    return normalizeDeg(360 - e.alpha + screenAngle);
  return null;
}

export function nativeHeading(h: Location.LocationHeadingObject): number | null {
  if (!Number.isFinite(h.accuracy) || h.accuracy <= 0) return null;
  if (Number.isFinite(h.trueHeading) && h.trueHeading >= 0) return normalizeDeg(h.trueHeading);
  if (Number.isFinite(h.magHeading) && h.magHeading >= 0) return normalizeDeg(h.magHeading);
  return null;
}

type DeviceOrientationCtor = { requestPermission?: () => Promise<string> };

export function requestHeadingPermission(): void {
  if (Platform.OS !== 'web') return;
  const D = (globalThis as { DeviceOrientationEvent?: DeviceOrientationCtor })
    .DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') {
    try {
      void D.requestPermission().catch(() => undefined);
    } catch {
      /* 무시 */
    }
  }
}

type Listener = (e: OrientationLike) => void;
interface WebWindow {
  addEventListener(type: string, fn: Listener): void;
  removeEventListener(type: string, fn: Listener): void;
  screen?: { orientation?: { angle?: number } };
}

export function useHeading(enabled: boolean, reference?: HeadingReference): number | null {
  const [heading, setHeading] = useState<number | null>(null);
  const [foreground, setForeground] = useState(
    () => AppState.currentState === null || AppState.currentState === 'active',
  );
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setHeading(null);
      setForeground(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  const running = enabled && (Platform.OS === 'web' || foreground);
  const [wasRunning, setWasRunning] = useState(running);
  if (wasRunning !== running) {
    setWasRunning(running);
    setHeading(null);
  }
  useEffect(() => {
    if (!running) return undefined;
    let last: number | null = null;
    let lastAt = 0;
    let stopped = false;
    const push = (next: number | null) => {
      if (stopped) return;
      if (next === null) {
        last = null;
        lastAt = 0;
        setHeading(null);
        return;
      }
      const now = Date.now();
      if (last !== null && (angleDiff(last, next) < MIN_STEP_DEG || now - lastAt < MIN_INTERVAL_MS))
        return;
      last = next;
      lastAt = now;
      setHeading(normalizeDeg(Math.round(next)));
    };

    if (Platform.OS === 'android') {
      if (!androidHeading?.setHeadingReference) return undefined;
      let lastSampleAt = 0;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const expire = () => {
        const remaining = lastSampleAt + HEADING_EXPIRES_MS - Date.now();
        expiry = remaining > 0 ? setTimeout(expire, remaining) : undefined;
        if (expiry === undefined) push(null);
      };
      const subscription = androidHeading.addListener('onDeviceHeading', ({ heading: sample }) => {
        if (typeof sample !== 'number' || !Number.isFinite(sample)) {
          clearTimeout(expiry);
          expiry = undefined;
          push(null);
          return;
        }
        lastSampleAt = Date.now();
        expiry ??= setTimeout(expire, HEADING_EXPIRES_MS);
        push(sample);
      });
      return () => {
        stopped = true;
        clearTimeout(expiry);
        subscription.remove();
      };
    }

    if (Platform.OS === 'web') {
      const w = globalThis as unknown as WebWindow;
      if (typeof w.addEventListener !== 'function') return undefined;
      const onEvent: Listener = (e) => {
        const h = webEventHeading(e, w.screen?.orientation?.angle ?? 0);
        if (h !== null) push(h);
      };
      w.addEventListener('deviceorientationabsolute', onEvent);
      w.addEventListener('deviceorientation', onEvent);
      return () => {
        stopped = true;
        w.removeEventListener('deviceorientationabsolute', onEvent);
        w.removeEventListener('deviceorientation', onEvent);
      };
    }

    let sub: { remove(): void } | null = null;
    void Location.watchHeadingAsync(
      (h) => push(nativeHeading(h)),
      () => push(null),
    ).then(
      (s) => {
        if (stopped) s.remove();
        else sub = s;
      },
      () => undefined,
    );
    return () => {
      stopped = true;
      sub?.remove();
    };
  }, [running]);

  // Declination changes slowly enough to share a reference within each kilometre.
  const lat = reference ? Math.round(reference.lat * 100) / 100 : null;
  const lng = reference ? Math.round(reference.lng * 100) / 100 : null;
  useEffect(() => {
    if (running) androidHeading?.setHeadingReference?.(lat, lng);
  }, [running, lat, lng]);

  return running ? heading : null;
}
