import type { Position } from 'expo-location/next';

export type AndroidGpsPosition = Pick<Position, 'coordinates' | 'horizontalAccuracy' | 'timestamp'>;
export type LocationAccuracyResolution = 'ready' | 'cancelled' | 'unavailable';
export function resolveAndroidLocationAccuracy(): Promise<LocationAccuracyResolution> {
  return Promise.resolve('unavailable');
}
export interface AndroidProviderStatus {
  state: 'listening' | 'disabled' | 'denied' | 'missing' | 'rejected' | 'paused' | 'stopped';
  registered: boolean;
  enabled?: boolean | null;
  attempts?: number;
  rejections?: number;
  callbacks: number;
  stale: number;
  invalid: number;
  emitted: number;
  lastAgeMs: number | null;
}
export interface AndroidForegroundPositionStatus {
  foreground: boolean;
  watches: number;
  providers: Partial<Record<'gps' | 'network' | 'fused', AndroidProviderStatus>>;
}
export function getAndroidForegroundPositionStatus(): Promise<AndroidForegroundPositionStatus | null> {
  return Promise.resolve(null);
}

export function getAndroidGpsPosition(
  _timeoutMs: number,
  _signal?: AbortSignal,
): Promise<AndroidGpsPosition | null> {
  return Promise.resolve(null);
}

export const getAndroidNetworkPosition = getAndroidGpsPosition;

export function getAndroidFrameworkPosition(
  _timeoutMs: number,
  _maxCachedAgeMs: number,
  _preferNetwork?: boolean,
): Promise<Position | null> {
  return Promise.resolve(null);
}
