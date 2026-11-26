import * as Location from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';

const ANDROID_STATUS_TIMEOUT_MS = 4_000;

export async function withFixDeadline<T>(
  request: Promise<T>,
  timeoutMs: number,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function androidPermission(requested?: Location.LocationPermissionResponse) {
  // Always verify the grant held by this application ID. The SDK result also carries canAskAgain.
  async function readDeviceGrants() {
    const permissions = PermissionsAndroid.PERMISSIONS;
    return Promise.all([
      PermissionsAndroid.check(permissions.ACCESS_FINE_LOCATION),
      PermissionsAndroid.check(permissions.ACCESS_COARSE_LOCATION),
    ]);
  }
  const [checked, grants] = await Promise.all([
    requested ??
      withFixDeadline(
        Location.getForegroundPermissionsAsync().catch(() => null),
        ANDROID_STATUS_TIMEOUT_MS,
      ),
    withFixDeadline(
      readDeviceGrants().catch(() => null),
      ANDROID_STATUS_TIMEOUT_MS,
    ),
  ]);
  if (!grants || !grants.every((grant) => typeof grant === 'boolean')) return checked;
  const [fine, coarse] = grants;
  return {
    status: fine || coarse ? 'granted' : 'denied',
    canAskAgain: checked?.canAskAgain ?? true,
    android: { accuracy: fine ? 'fine' : coarse ? 'coarse' : 'none' },
  };
}

export async function getForegroundLocationPermission(
  requestPermission: boolean,
  shouldRequest = () => true,
) {
  const android = Platform.OS === 'android';
  const permission = android
    ? await androidPermission()
    : await Location.getForegroundPermissionsAsync();
  if (
    !permission ||
    permission.status === 'granted' ||
    !permission.canAskAgain ||
    !requestPermission ||
    !shouldRequest()
  )
    return permission;
  const requested = await Location.requestForegroundPermissionsAsync();
  return android ? ((await androidPermission(requested)) ?? requested) : requested;
}
