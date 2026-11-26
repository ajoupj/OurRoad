import { requireOptionalNativeModule } from 'expo';
import { Location, LocationProfile, LocationProvider } from 'expo-location/next';
import type {
  AndroidForegroundPositionStatus,
  AndroidGpsPosition,
  LocationAccuracyResolution,
} from './android-framework-position.ts';

type NativeLocation = {
  getGpsPosition(id: number, timeoutMs: number): Promise<AndroidGpsPosition>;
  getNetworkPosition(id: number, timeoutMs: number): Promise<AndroidGpsPosition>;
  cancelGpsPosition(id: number): Promise<void>;
  getForegroundPositionStatus?(): Promise<AndroidForegroundPositionStatus>;
  resolveLocationAccuracy?(): Promise<LocationAccuracyResolution>;
};

export async function resolveAndroidLocationAccuracy(): Promise<LocationAccuracyResolution> {
  const native = requireOptionalNativeModule<NativeLocation>('OurRoadKakaoMap');
  return (
    (await native?.resolveLocationAccuracy?.().catch(() => 'unavailable' as const)) ?? 'unavailable'
  );
}

export async function getAndroidForegroundPositionStatus(): Promise<AndroidForegroundPositionStatus | null> {
  const native = requireOptionalNativeModule<NativeLocation>('OurRoadKakaoMap');
  return (await native?.getForegroundPositionStatus?.().catch(() => null)) ?? null;
}

let locationRequestId = 0;

async function getNativePosition(
  provider: 'GPS' | 'NETWORK',
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<AndroidGpsPosition | null> {
  if (signal?.aborted) {
    throw Object.assign(new Error('Location request cancelled'), {
      code: `E_${provider}_CANCELLED`,
    });
  }
  const native = requireOptionalNativeModule<NativeLocation>('OurRoadKakaoMap');
  const method = provider === 'GPS' ? 'getGpsPosition' : 'getNetworkPosition';
  if (!native?.[method]) {
    throw Object.assign(new Error('Native location provider is unavailable'), {
      code: `E_${provider}_UNAVAILABLE`,
    });
  }
  const id = ++locationRequestId;
  const cancel = () => void native.cancelGpsPosition(id).catch(() => {});
  signal?.addEventListener('abort', cancel);
  try {
    return await native[method](id, timeoutMs);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export const getAndroidGpsPosition = (timeoutMs: number, signal?: AbortSignal) =>
  getNativePosition('GPS', timeoutMs, signal);

export const getAndroidNetworkPosition = (timeoutMs: number, signal?: AbortSignal) =>
  getNativePosition('NETWORK', timeoutMs, signal);

let providerSelected = false;

export async function getAndroidFrameworkPosition(
  timeoutMs: number,
  maxCachedAgeMs: number,
  preferNetwork = false,
) {
  // The default chain can stop at an old Google fix. Use the Android provider directly here.
  if (!providerSelected) {
    Location.setLocationProvider(LocationProvider.Android());
    providerSelected = true;
  }
  return Location.getPosition({
    timeout: timeoutMs / 1000,
    maxCachedAge: maxCachedAgeMs / 1000,
    ...(preferNetwork ? { profile: LocationProfile.LOW_POWER } : {}),
  });
}
