import * as Location from 'expo-location';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import {
  getForegroundLocationPermission,
  withFixDeadline,
} from '../../platform/foreground-location-permission.ts';
import { useAppForeground } from '../../platform/useAppForeground.ts';
import { watchPosition } from '../../platform/geo-watch';
import { preferLocationFix } from '../../platform/location-quality.ts';
import { locationServicesEnabled } from '../../platform/location-services.ts';
import { COARSE_MAP_CACHE_MS } from './last-map-area.ts';
import {
  getAndroidFrameworkPosition,
  getAndroidGpsPosition,
  getAndroidNetworkPosition,
  resolveAndroidLocationAccuracy,
} from './android-framework-position';
import {
  recordLocationOutcome,
  type AndroidLocationDiagnostics,
} from './android-location-diagnostics.ts';

const FIX_TIMEOUT_MS = 15_000;
const ANDROID_LISTENER_TIMEOUT_MS = 60_000;
const ANDROID_STATUS_TIMEOUT_MS = 4_000;
const HIGH_FIX_TIMEOUT_MS = 9_000;
const WEB_PERMISSION_TIMEOUT_MS = 1_000;
const ANDROID_FALLBACK_DELAY_MS = 2_000;
const ANDROID_CACHE_TIMEOUT_MS = 1_500;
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
  mapDisplayOnly?: true;
  approximatePermission?: true;
};

type WebPositionFailure = 'web-position-unavailable' | 'web-position-timeout';
type HereUnavailableReason =
  | 'services-disabled'
  | 'insecure-context'
  | WebPositionFailure
  | 'android-permission-check'
  | 'android-no-fix'
  | 'android-live-waiting'
  | 'android-network-timeout'
  | 'android-gps-timeout';

export type Here =
  | { kind: 'locating'; previous?: HereFix; previousAttempt?: number }
  | HereFix
  | { kind: 'denied' }
  | {
      kind: 'unavailable';
      reason?: HereUnavailableReason;
      diagnostics?: AndroidLocationDiagnostics;
    };

type Located = Exclude<Here, { kind: 'locating' }>;
let lastAndroidFix: { fix: HereFix; approximate: boolean } | undefined;

export type LocationRequestStatus =
  | 'idle'
  | 'locating'
  | 'denied'
  | 'failed'
  | 'android-coarse-no-fix'
  | 'location-too-imprecise'
  | HereUnavailableReason;

export function offersPreciseLocationSettings(status: LocationRequestStatus) {
  return (
    status === 'android-coarse-no-fix' ||
    status === 'android-network-timeout' ||
    status === 'location-too-imprecise'
  );
}

export function locationRequestStatus(here: Here): LocationRequestStatus {
  if (here.kind === 'ok') return 'idle';
  if (
    here.kind === 'unavailable' &&
    (here.reason === 'android-no-fix' || here.reason === 'android-live-waiting') &&
    here.diagnostics?.permission === 'coarse'
  ) {
    return 'android-coarse-no-fix';
  }
  return here.kind === 'unavailable' ? (here.reason ?? 'failed') : here.kind;
}

export function locationProblemMessageKey(status: LocationRequestStatus) {
  switch (status) {
    case 'denied':
      return Platform.OS === 'web' ? 'map.location.web_denied' : 'map.location.denied';
    case 'services-disabled':
      return 'map.location.services_disabled';
    case 'insecure-context':
      return 'map.location.insecure_context';
    case 'web-position-unavailable':
      return 'map.location.web_position_unavailable';
    case 'web-position-timeout':
      return 'map.location.web_position_timeout';
    case 'android-permission-check':
      return 'map.location.android_permission_check';
    case 'android-live-waiting':
      return 'map.location.live_waiting';
    case 'android-gps-timeout':
      return 'map.location.android_gps_timeout';
    case 'android-network-timeout':
      return 'map.location.android_network_timeout';
    case 'android-no-fix':
      return 'map.location.android_no_fix';
    case 'location-too-imprecise':
      return 'map.location.origin_imprecise';
    case 'android-coarse-no-fix':
      return 'map.location.android_coarse_no_fix';
    case 'failed':
      return 'map.location.unavailable';
    default:
      return undefined;
  }
}

function canCheckDeviceAccuracy(status: LocationRequestStatus) {
  return (
    Platform.OS === 'android' &&
    (status === 'android-live-waiting' || status === 'android-gps-timeout')
  );
}

export function locationSettingsLabelKey(status: LocationRequestStatus, approximateGrant = false) {
  if (approximateGrant || offersPreciseLocationSettings(status))
    return 'map.location.precise_settings';
  return canCheckDeviceAccuracy(status)
    ? 'map.location.accuracy_settings'
    : 'map.location.open_settings';
}

export function useLocationSettingsRetry(
  status: LocationRequestStatus,
  retry: () => void,
  approximateGrant = false,
) {
  const returningFromSettings = useRef(false);
  const checkingAccuracy = useRef(false);
  const retryAfterReturn = useEffectEvent(retry);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !returningFromSettings.current) return;
      returningFromSettings.current = false;
      retryAfterReturn();
    });
    return () => subscription.remove();
  }, []);

  if (
    Platform.OS === 'web' ||
    (status !== 'denied' &&
      !(
        Platform.OS === 'android' &&
        (approximateGrant ||
          status === 'services-disabled' ||
          status === 'failed' ||
          canCheckDeviceAccuracy(status) ||
          offersPreciseLocationSettings(status))
      ))
  ) {
    return undefined;
  }

  return async () => {
    if (returningFromSettings.current || checkingAccuracy.current) return;
    if (!approximateGrant && canCheckDeviceAccuracy(status)) {
      checkingAccuracy.current = true;
      try {
        const result = await resolveAndroidLocationAccuracy();
        if (result === 'ready') {
          retry();
          return;
        }
        if (result === 'cancelled') return;
      } finally {
        checkingAccuracy.current = false;
      }
    }
    returningFromSettings.current = true;
    try {
      if (!approximateGrant && status !== 'denied' && !offersPreciseLocationSettings(status)) {
        await Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');
      } else {
        await Linking.openSettings();
      }
    } catch (error) {
      returningFromSettings.current = false;
      throw error;
    }
  };
}

function positionFix(
  { latitude, longitude }: { latitude: number; longitude: number },
  accuracy: number | null,
  at: number,
): HereFix | null {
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

function recentFix(fix: HereFix | null | undefined, maxAgeMs: number): HereFix | null {
  const age = fix ? Date.now() - fix.at : Infinity;
  return fix && age >= 0 && age <= maxAgeMs ? fix : null;
}

async function requestFix(
  fresh: boolean,
  accuracy: Location.LocationAccuracy,
  timeoutMs: number,
  reportWebFailure?: (reason: WebPositionFailure) => void,
  diagnostics?: AndroidLocationDiagnostics,
): Promise<Located | null> {
  const androidBalanced = Platform.OS === 'android' && accuracy === Location.Accuracy.Balanced;
  const provider = androidBalanced ? 'googleBalanced' : 'googleHigh';
  const maxAge = fresh && !androidBalanced ? 0 : CURRENT_MAX_AGE_MS;
  const options: Location.LocationOptions & Pick<PositionOptions, 'maximumAge' | 'timeout'> = {
    accuracy,
    // Expo uses timeInterval as its maximum fix age on Android and maximumAge on web.
    timeInterval: maxAge,
    maximumAge: maxAge,
    mayShowUserSettingsDialog: false,
    timeout: timeoutMs,
  };
  try {
    const position = await withFixDeadline(Location.getCurrentPositionAsync(options), timeoutMs);
    if (position === null) reportWebFailure?.('web-position-timeout');
    const fix = position
      ? positionFix(position.coords, position.coords.accuracy, position.timestamp)
      : null;
    if (Platform.OS !== 'android') return fix;
    const current = recentFix(fix, CURRENT_MAX_AGE_MS);
    if (!current)
      recordLocationOutcome(
        diagnostics,
        provider,
        position === null ? 'timeout' : fix ? 'stale' : 'invalid',
        undefined,
        position?.timestamp,
      );
    return current;
  } catch (error) {
    recordLocationOutcome(diagnostics, provider, 'error', error);
    // Browsers report a permission block through GeolocationPositionError.code.
    if (Platform.OS === 'web' && typeof error === 'object' && error && 'code' in error) {
      if (error.code === 1) return { kind: 'denied' };
      if (error.code === 2) reportWebFailure?.('web-position-unavailable');
      if (error.code === 3) reportWebFailure?.('web-position-timeout');
    }
    return null;
  }
}

async function androidFrameworkFix(
  timeoutMs: number,
  nativeTimeoutMs: number,
  preferNetwork = false,
  diagnostics?: AndroidLocationDiagnostics,
): Promise<HereFix | null> {
  const provider = preferNetwork ? 'network' : 'system';
  try {
    const response = await withFixDeadline(
      getAndroidFrameworkPosition(nativeTimeoutMs, CURRENT_MAX_AGE_MS, preferNetwork).then(
        (position) => ({ position }),
      ),
      timeoutMs,
    );
    const position = response?.position;
    const fix = position
      ? positionFix(position.coordinates, position.horizontalAccuracy, position.timestamp)
      : null;
    if (!fix)
      recordLocationOutcome(
        diagnostics,
        provider,
        !response ? 'timeout' : position ? 'invalid' : 'empty',
      );
    return fix;
  } catch (error) {
    recordLocationOutcome(diagnostics, provider, 'error', error);
    return null;
  }
}

async function androidFrameworkCurrentFix(
  timeoutMs: number,
  maxCachedAgeMs: number,
  diagnostics: AndroidLocationDiagnostics,
  offerMeasurement?: (fix: HereFix) => void,
) {
  const request = async (preferNetwork: boolean) => {
    // Allow time for the native provider to return its cache over the bridge at its deadline.
    const fix = await androidFrameworkFix(timeoutMs, timeoutMs - 1_000, preferNetwork, diagnostics);
    const recent = recentFix(fix, maxCachedAgeMs);
    if (fix && !recent)
      recordLocationOutcome(
        diagnostics,
        preferNetwork ? 'network' : 'system',
        'stale',
        undefined,
        fix.at,
      );
    if (recent && !recentFix(recent, CURRENT_MAX_AGE_MS))
      return { ...recent, cached: true as const };
    if (recent) offerMeasurement?.(recent);
    return recent;
  };
  // Expo's default Android profile chooses one enabled provider. A timeout does not try the next one.
  const requests = [request(false), request(true)] as const;
  const first = await Promise.race(requests);
  if (first && !first.cached) return first;
  const [system, network] = await Promise.all(requests);
  return !system || (network && network.at > system.at) ? network : system;
}

async function androidFastFix(
  fresh: boolean,
  approximate: boolean,
  maxCachedAgeMs: number,
  diagnostics: AndroidLocationDiagnostics,
  offerMeasurement?: (fix: HereFix) => void,
) {
  let startFramework = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frameworkResult = new Promise<HereFix | null>((resolve) => {
    startFramework = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      const timeoutMs = FIX_TIMEOUT_MS - ANDROID_FALLBACK_DELAY_MS;
      void androidFrameworkCurrentFix(
        timeoutMs,
        maxCachedAgeMs,
        diagnostics,
        offerMeasurement,
      ).then(resolve);
    };
    timer = setTimeout(startFramework, ANDROID_FALLBACK_DELAY_MS);
  });
  const google = currentFix(fresh, approximate, undefined, diagnostics, offerMeasurement).then(
    (result) => {
      const fix = result?.kind === 'ok' ? result : null;
      if (!fix) startFramework();
      return fix;
    },
  );
  const framework = frameworkResult.then(async (fix) =>
    fix?.cached ? ((await google) ?? fix) : fix,
  );
  try {
    return (await Promise.race([google, framework])) ?? (await google) ?? (await framework);
  } finally {
    clearTimeout(timer);
  }
}

async function androidCurrentFix(
  fresh: boolean,
  approximate: boolean,
  maxCachedAgeMs: number,
  diagnostics: AndroidLocationDiagnostics,
  listenerTimeout: number,
  startLive: ((approximate: boolean) => Promise<HereFix | null>) | undefined,
  offerCache: (fix: HereFix) => void,
  signal?: AbortSignal,
  maxAccuracyM?: number,
  offerMeasurement?: (fix: HereFix) => void,
) {
  const fast = androidFastFix(fresh, approximate, maxCachedAgeMs, diagnostics, offerMeasurement);
  if (signal?.aborted) return fast;
  const provider = approximate ? 'networkUpdates' : 'gps';
  const listen = approximate ? getAndroidNetworkPosition : getAndroidGpsPosition;
  const prefix = approximate ? 'E_NETWORK_' : 'E_GPS_';
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  const update = (async () => {
    if (startLive) {
      try {
        const first = await withFixDeadline(startLive(approximate), listenerTimeout);
        if (!first && !signal?.aborted) recordLocationOutcome(diagnostics, 'foreground', 'timeout');
        return first;
      } catch (error) {
        recordLocationOutcome(diagnostics, 'foreground', 'error', error);
        // Older clients or a failed watch registration can still use the bounded provider request.
      }
    }
    if (signal?.aborted) return null;
    try {
      const response = await withFixDeadline(
        listen(listenerTimeout, controller.signal).then((position) => ({ position })),
        listenerTimeout + 1_000,
      );
      const p = response?.position;
      const fix = p && positionFix(p.coordinates, p.horizontalAccuracy, p.timestamp);
      const recent = recentFix(fix, CURRENT_MAX_AGE_MS);
      if (!recent)
        recordLocationOutcome(
          diagnostics,
          provider,
          !response ? 'timeout' : !p ? 'empty' : fix ? 'stale' : 'invalid',
          undefined,
          p?.timestamp,
        );
      return recent;
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? error.code : undefined;
      const outcome =
        code === prefix + 'TIMEOUT'
          ? 'timeout'
          : code === prefix + 'DISABLED'
            ? 'disabled'
            : code === prefix + 'PERMISSION'
              ? 'denied'
              : code === prefix + 'UNAVAILABLE'
                ? 'unavailable'
                : 'error';
      recordLocationOutcome(diagnostics, provider, outcome, error);
      return null;
    }
  })();
  try {
    const first = await Promise.race([fast, update]);
    const maxError = approximate ? Infinity : (maxAccuracyM ?? Infinity);
    if (first && !first.cached && (first.accuracyM ?? Infinity) <= maxError) return first;
    if (first?.cached) offerCache(first);
    const [other, measured] = await Promise.all([fast, update]);
    if (!other || !measured || maxError === Infinity) return measured ?? other;
    return (measured.accuracyM ?? Infinity) < (other.accuracyM ?? Infinity) ? measured : other;
  } finally {
    cancel();
    signal?.removeEventListener('abort', cancel);
  }
}

async function currentFix(
  fresh: boolean,
  preferBalanced: boolean,
  reportWebFailure?: (reason: WebPositionFailure) => void,
  diagnostics?: AndroidLocationDiagnostics,
  offerMeasurement?: (fix: HereFix) => void,
): Promise<Located | null> {
  const publish = (fix: Located | null) => {
    if (fix?.kind === 'ok') offerMeasurement?.(fix);
    return fix;
  };
  if (preferBalanced)
    return requestFix(
      fresh,
      Location.Accuracy.Balanced,
      FIX_TIMEOUT_MS,
      reportWebFailure,
      diagnostics,
    ).then(publish);
  let startBalanced = () => {};
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const balanced = new Promise<Located | null>((resolve) => {
    startBalanced = () => {
      if (fallbackTimer === undefined) return;
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
      void requestFix(
        fresh,
        Location.Accuracy.Balanced,
        FIX_TIMEOUT_MS - HIGH_FIX_TIMEOUT_MS,
        reportWebFailure,
        diagnostics,
      )
        .then(publish)
        .then(resolve);
    };
    fallbackTimer = setTimeout(startBalanced, HIGH_FIX_TIMEOUT_MS);
  });
  const accurate = requestFix(
    fresh,
    Location.Accuracy.High,
    FIX_TIMEOUT_MS,
    reportWebFailure,
    diagnostics,
  )
    .then(publish)
    .then((fix) => {
      if (!fix) startBalanced();
      return fix;
    });
  try {
    const first = await Promise.race([accurate, balanced]);
    if (first) return first;
    const [high, approximate] = await Promise.all([accurate, balanced]);
    return high ?? approximate;
  } finally {
    clearTimeout(fallbackTimer);
  }
}

async function cachedFix(maxAge: number, allowApproximate: boolean): Promise<HereFix | null> {
  try {
    const request = Location.getLastKnownPositionAsync({
      maxAge,
      ...(allowApproximate ? {} : { requiredAccuracy: CACHED_MAX_ACCURACY_M }),
    });
    const position = allowApproximate
      ? await withFixDeadline(request, ANDROID_CACHE_TIMEOUT_MS)
      : await request;
    if (!position) return null;
    const accuracy = position.coords.accuracy;
    const fix = positionFix(position.coords, accuracy, position.timestamp);
    if (!fix || fix.accuracyM === null || accuracy === null) return null;
    if (!allowApproximate && accuracy > CACHED_MAX_ACCURACY_M) return null;
    return recentFix(fix, maxAge) ? { ...fix, cached: true } : null;
  } catch {
    return null;
  }
}

async function androidCachedFix(maxAgeMs: number): Promise<HereFix | null> {
  const [google, framework] = await Promise.all([
    cachedFix(maxAgeMs, true),
    androidFrameworkFix(ANDROID_CACHE_TIMEOUT_MS, 0),
  ]);
  const recent = recentFix(framework, maxAgeMs);
  return recent && (!google || recent.at > google.at) ? { ...recent, cached: true } : google;
}

export async function locateOnce(
  fresh = false,
  {
    requestPermission = true,
    mapDisplay = false,
    maxCachedAgeMs = CACHED_MAX_AGE_MS,
    onCachedFix,
    onMeasuredFix,
    maxAccuracyM,
    startLive,
    signal,
  }: {
    requestPermission?: boolean;
    mapDisplay?: boolean;
    maxCachedAgeMs?: number;
    onCachedFix?: (fix: HereFix) => void;
    onMeasuredFix?: (fix: HereFix) => void;
    maxAccuracyM?: number;
    startLive?: (approximate: boolean) => Promise<HereFix | null>;
    signal?: AbortSignal;
  } = {},
): Promise<Located> {
  const android = Platform.OS === 'android';
  const diagnostics: AndroidLocationDiagnostics = {
    permission: 'unknown',
    services: 'unknown',
    providers: {},
  };
  try {
    let browserMayPrompt = false;
    const web = Platform.OS === 'web';
    let webFailure: WebPositionFailure = 'web-position-unavailable';
    let approximatePermission = false;
    if (web) {
      if (globalThis.isSecureContext === false) {
        return { kind: 'unavailable', reason: 'insecure-context' };
      }
      if (!(await locationServicesEnabled())) return { kind: 'unavailable', reason: webFailure };
      const permission = await withFixDeadline(
        Location.getForegroundPermissionsAsync().catch(() => null),
        WEB_PERMISSION_TIMEOUT_MS,
      );
      if (
        permission?.status === 'denied' ||
        (!requestPermission && permission?.status !== 'granted')
      ) {
        return { kind: 'denied' };
      }
      // A browser can prompt and return the fix in the same request even without Permissions API.
      browserMayPrompt = permission?.status !== 'granted';
    } else {
      const permission = await getForegroundLocationPermission(
        requestPermission,
        () => !signal?.aborted,
      );
      if (!permission)
        return { kind: 'unavailable', reason: 'android-permission-check', diagnostics };
      if (permission.status !== 'granted') return { kind: 'denied' };
      approximatePermission = android && permission.android?.accuracy === 'coarse';
      diagnostics.permission =
        permission.android?.accuracy === 'fine'
          ? 'fine'
          : approximatePermission
            ? 'coarse'
            : 'granted';
      const services = android
        ? await withFixDeadline(
            locationServicesEnabled().catch(() => null),
            ANDROID_STATUS_TIMEOUT_MS,
          )
        : await locationServicesEnabled();
      diagnostics.services = services === null ? 'unknown' : services ? 'on' : 'off';
      if (services === false) {
        return { kind: 'unavailable', reason: 'services-disabled' };
      }
    }
    if (signal?.aborted) return { kind: 'unavailable' };
    let freshSettled = false;
    const displayCache = android && mapDisplay && approximatePermission;
    const cacheAge = displayCache ? COARSE_MAP_CACHE_MS : maxCachedAgeMs;
    const withPermission = (fix: HereFix): HereFix =>
      approximatePermission ? { ...fix, approximatePermission: true } : fix;
    const forDisplay = (fix: HereFix): HereFix =>
      displayCache && !recentFix(fix, CACHED_MAX_AGE_MS)
        ? { ...withPermission(fix), cached: true, mapDisplayOnly: true }
        : withPermission(fix);
    let shownCacheAt = 0;
    const offerCache = (fix: HereFix) => {
      if (
        !onCachedFix ||
        freshSettled ||
        signal?.aborted ||
        fix.at <= shownCacheAt ||
        !recentFix(fix, cacheAge)
      )
        return;
      shownCacheAt = fix.at;
      try {
        onCachedFix(forDisplay(fix));
      } catch {
        // An observer failure must not interrupt the location request.
      }
    };
    const current = (
      android
        ? androidCurrentFix(
            fresh,
            approximatePermission,
            cacheAge,
            diagnostics,
            requestPermission ? ANDROID_LISTENER_TIMEOUT_MS : FIX_TIMEOUT_MS,
            startLive,
            offerCache,
            signal,
            maxAccuracyM,
            (fix) => {
              if (!signal?.aborted) onMeasuredFix?.(withPermission(fix));
            },
          )
        : currentFix(
            fresh,
            browserMayPrompt,
            web
              ? (reason) => {
                  webFailure = reason;
                }
              : undefined,
          )
    ).then((fix) => {
      freshSettled = true;
      return fix;
    });
    const readCache = async () => {
      const remembered =
        android && lastAndroidFix?.approximate === approximatePermission
          ? recentFix(lastAndroidFix.fix, cacheAge)
          : null;
      if (remembered && recentFix(remembered, CACHED_MAX_AGE_MS)) {
        return { ...remembered, cached: true as const };
      }
      const device = android ? await androidCachedFix(cacheAge) : await cachedFix(cacheAge, false);
      return remembered && (!device || remembered.at > device.at)
        ? { ...remembered, cached: true as const }
        : device;
    };
    // During a manual request, show the eligible cache while seeking a new fix.
    // The same read supplies the fallback if the new fix times out.
    const pendingCache =
      (android || fresh) && onCachedFix && !browserMayPrompt
        ? readCache().then((cached) => {
            if (cached) offerCache(cached);
            return cached;
          })
        : undefined;
    let fix = await current;
    if (!fix && browserMayPrompt) return { kind: 'unavailable', reason: webFailure };
    if (android && fix?.kind === 'ok') fix = recentFix(fix, cacheAge);
    if (!fix || (fix.kind === 'ok' && fix.cached)) {
      const cached = recentFix(await (pendingCache ?? readCache()), cacheAge);
      if (cached && (!fix || cached.at > fix.at)) fix = cached;
    }
    if (
      android &&
      fix?.kind === 'ok' &&
      (!lastAndroidFix ||
        lastAndroidFix.approximate !== approximatePermission ||
        !recentFix(lastAndroidFix.fix, maxCachedAgeMs) ||
        preferLocationFix(lastAndroidFix.fix, fix))
    ) {
      lastAndroidFix = { fix, approximate: approximatePermission };
    }
    if (fix) return fix.kind === 'ok' ? forDisplay(fix) : fix;
    if (android)
      return {
        kind: 'unavailable',
        diagnostics,
        reason:
          diagnostics.providers.foreground?.outcome === 'timeout'
            ? 'android-live-waiting'
            : diagnostics.providers.gps?.outcome === 'timeout'
              ? 'android-gps-timeout'
              : diagnostics.providers.networkUpdates?.outcome === 'timeout'
                ? 'android-network-timeout'
                : 'android-no-fix',
      };
    return web ? { kind: 'unavailable', reason: webFailure } : { kind: 'unavailable' };
  } catch {
    return android
      ? {
          kind: 'unavailable',
          diagnostics,
          reason:
            diagnostics.permission === 'unknown' ? 'android-permission-check' : 'android-no-fix',
        }
      : { kind: 'unavailable' };
  }
}

// Keep observing after the first request times out. The next real fix must still reach the open map.
function watchMapLocation(
  approximate: boolean,
  signal: AbortSignal,
  onFix: (fix: HereFix) => void,
): Promise<HereFix | null> {
  return new Promise((resolve, reject) => {
    let subscription: Location.LocationSubscription | undefined;
    const stop = () => {
      subscription?.remove();
      resolve(null);
    };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    void watchPosition(
      {
        accuracy: approximate ? Location.Accuracy.Balanced : Location.Accuracy.High,
        timeInterval: 2000,
        distanceInterval: 0,
        mayShowUserSettingsDialog: false,
      },
      (position) => {
        if (signal.aborted) return;
        const fix = recentFix(
          positionFix(position.coords, position.coords.accuracy, position.timestamp),
          CURRENT_MAX_AGE_MS,
        );
        if (!fix) return;
        const measured = approximate ? { ...fix, approximatePermission: true as const } : fix;
        if (
          lastAndroidFix?.approximate !== approximate ||
          preferLocationFix(lastAndroidFix.fix, measured)
        )
          lastAndroidFix = { fix: measured, approximate };
        onFix(measured);
        resolve(measured);
      },
    ).then((watch) => {
      subscription = watch;
      if (signal.aborted) watch.remove();
    }, reject);
  });
}

type MapLocationWatch = {
  approximate: boolean;
  controller: AbortController;
  latest?: HereFix;
  stalled?: boolean;
  onFix?: (fix: HereFix) => void;
};

function waitForMapFix(
  watch: MapLocationWatch,
  signal: AbortSignal,
  publish: (fix: HereFix) => void,
): Promise<HereFix | null> {
  return new Promise((resolve) => {
    const receive = (fix: HereFix) => {
      publish(fix);
      resolve(fix);
    };
    const release = () => {
      if (watch.onFix === receive) delete watch.onFix;
      resolve(null);
    };
    if (signal.aborted) return release();
    watch.onFix = receive;
    signal.addEventListener('abort', release, { once: true });
    // A recent measurement can already be on screen when the user asks the map to recenter.
    const latest = recentFix(watch.latest, CURRENT_MAX_AGE_MS);
    if (latest) receive(latest);
  });
}

export function useHere(
  attempt = 0,
  enabled = true,
  mapDisplay = false,
  requestPermission = true,
): Here {
  const [result, setResult] = useState<{ attempt: number; here: Here } | null>(null);
  const appForeground = useAppForeground();
  const foreground = !mapDisplay || Platform.OS !== 'android' || appForeground;
  const mapWatch = useRef<MapLocationWatch | undefined>(undefined);
  useEffect(
    () => () => {
      mapWatch.current?.controller.abort();
      mapWatch.current = undefined;
    },
    [enabled, foreground, mapDisplay],
  );
  useEffect(() => {
    if (!enabled || !foreground) return undefined;
    const controller = new AbortController();
    let live: HereFix | undefined;
    const publish = (fix: HereFix) => {
      if (controller.signal.aborted || !preferLocationFix(live, fix)) return;
      live = fix;
      setResult({ attempt, here: fix });
    };
    const startLive = (approximate: boolean) => {
      const existing = mapWatch.current;
      if (existing?.approximate === approximate && !existing.stalled) {
        return waitForMapFix(existing, controller.signal, publish);
      }
      existing?.controller.abort();
      const watch: MapLocationWatch = { approximate, controller: new AbortController() };
      mapWatch.current = watch;
      const next = waitForMapFix(watch, controller.signal, publish);
      const starting = watchMapLocation(approximate, watch.controller.signal, (fix) => {
        if (!preferLocationFix(watch.latest, fix)) return;
        watch.latest = fix;
        watch.stalled = false;
        watch.onFix?.(fix);
      }).catch((error: unknown) => {
        if (mapWatch.current === watch) mapWatch.current = undefined;
        watch.controller.abort();
        throw error;
      });
      return Promise.race([starting, next]);
    };
    void locateOnce(attempt > 0, {
      signal: controller.signal,
      mapDisplay,
      requestPermission,
      ...(mapDisplay && Platform.OS === 'android' ? { startLive, onMeasuredFix: publish } : {}),
      onCachedFix: (previous) => {
        if (!controller.signal.aborted && !live)
          setResult({ attempt, here: { kind: 'locating', previous, previousAttempt: attempt } });
      },
    }).then((here) => {
      if (controller.signal.aborted || live) return;
      const watch = mapWatch.current;
      if (watch && here.kind === 'unavailable' && here.reason === 'android-live-waiting') {
        watch.stalled = true;
      }
      setResult({ attempt, here });
    });
    return () => controller.abort();
  }, [attempt, enabled, mapDisplay, foreground, requestPermission]);
  if (result?.attempt === attempt) return result.here;
  if (result?.here.kind === 'locating') return result.here;
  return result?.here.kind === 'ok'
    ? { kind: 'locating', previous: result.here, previousAttempt: result.attempt }
    : { kind: 'locating' };
}
