import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export const MIN_STEP_DEG = 3;
export const MIN_INTERVAL_MS = 80;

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
  if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0)
    return normalizeDeg(e.webkitCompassHeading + screenAngle);
  if (e.absolute === true && typeof e.alpha === 'number')
    return normalizeDeg(360 - e.alpha + screenAngle);
  return null;
}

export function nativeHeading(h: { trueHeading: number; magHeading: number }): number | null {
  if (typeof h.trueHeading === 'number' && h.trueHeading >= 0) return normalizeDeg(h.trueHeading);
  if (typeof h.magHeading === 'number' && h.magHeading >= 0) return normalizeDeg(h.magHeading);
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

export function useHeading(enabled: boolean): number | null {
  const [heading, setHeading] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let last: number | null = null;
    let lastAt = 0;
    let stopped = false;
    const push = (next: number | null) => {
      if (stopped) return;
      const now = Date.now();
      if (next === null) {
        if (last !== null) {
          last = null;
          setHeading(null);
        }
        return;
      }
      if (last !== null && (angleDiff(last, next) < MIN_STEP_DEG || now - lastAt < MIN_INTERVAL_MS))
        return;
      last = next;
      lastAt = now;
      setHeading(Math.round(next));
    };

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
    void Location.watchHeadingAsync((h) => push(nativeHeading(h))).then(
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
  }, [enabled]);
  return enabled ? heading : null;
}
