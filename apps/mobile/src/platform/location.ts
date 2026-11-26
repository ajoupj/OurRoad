import { t } from '@modu/copy';
import { ALIGHT } from '@modu/nav-core';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { getForegroundLocationPermission } from './foreground-location-permission.ts';
import { watchPosition } from './geo-watch';
import { preferNavigationFix } from './location-quality.ts';
import { locationServicesEnabled } from './location-services.ts';

export const NAV_LOCATION_TASK = 'modu.nav.location';

export interface NavFix {
  lat: number;
  lng: number;
  accuracy_m: number;
  heading?: number;
  speed?: number;
  t: number;
}

export type TrackingMode = 'background' | 'foreground';
export type TrackingFailureReason =
  'permission-denied' | 'permission-blocked' | 'services-disabled' | 'failed';
export type TrackingResult =
  | {
      status: 'ok';
      mode: TrackingMode;
      backgroundReady?: Promise<boolean>;
      refreshBackground?: () => Promise<boolean>;
      stop: () => Promise<void>;
    }
  | { status: 'denied'; reason?: TrackingFailureReason };

const UNKNOWN_ACCURACY_M = 999;

export function toNavFix(loc: Location.LocationObject): NavFix | null {
  const { latitude, longitude, accuracy, heading, speed } = loc.coords;
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    !Number.isFinite(loc.timestamp) ||
    loc.timestamp <= 0
  )
    return null;
  return {
    lat: latitude,
    lng: longitude,
    accuracy_m:
      typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
        ? accuracy
        : UNKNOWN_ACCURACY_M,
    ...(typeof heading === 'number' && heading >= 0 ? { heading } : {}),
    ...(typeof speed === 'number' && speed >= 0 ? { speed } : {}),
    t: loc.timestamp,
  };
}

interface Tracker {
  sink: ((fix: NavFix) => void) | null;
  watch: Location.LocationSubscription | null;
  detachAbort: () => void;
}

let active: Tracker | null = null;
let taskQueue = Promise.resolve();

// Both navigation modes share one native background task.
function changeBackgroundTask<T>(operation: () => Promise<T>): Promise<T> {
  const result = taskQueue.then(operation);
  taskQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
  NAV_LOCATION_TASK,
  async ({ data, error }) => {
    const tracker = active;
    if (error || !tracker?.sink) return;
    for (const loc of data?.locations ?? []) {
      if (active !== tracker) break;
      const fix = toNavFix(loc);
      if (fix) tracker.sink(fix);
    }
  },
);

async function stopTask(): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(NAV_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(NAV_LOCATION_TASK);
    }
  } catch {
    /* 무시 */
  }
}

async function backgroundGranted(current: () => boolean, prompt: boolean): Promise<boolean> {
  try {
    let perm = await Location.getBackgroundPermissionsAsync();
    if (!current()) return false;
    if (prompt && perm.status !== 'granted' && perm.canAskAgain) {
      perm = await Location.requestBackgroundPermissionsAsync();
    }
    return perm.status === 'granted';
  } catch {
    return false;
  }
}

export interface TrackingOptions {
  activity?: 'walk' | 'vehicle';
  notice?: { title: string; body: string };
  signal?: AbortSignal;
}

export async function startNavTracking(
  onFix: (fix: NavFix) => void,
  opts: TrackingOptions = {},
): Promise<TrackingResult> {
  const { signal } = opts;
  if (signal?.aborted) return { status: 'denied' };
  const previousStopped = stopNavTracking();
  const current = () => active === tracker;
  const stop = async () => {
    if (current()) await stopNavTracking();
  };
  const fail = async (reason: TrackingFailureReason): Promise<TrackingResult> => {
    await stop();
    return { status: 'denied', reason };
  };
  const abort = () => void stop();
  let lastPublished: NavFix | undefined;
  let lastForeground: NavFix | undefined;
  const publish = (fix: NavFix) => {
    const now = Date.now();
    // A delayed background batch must not trigger a get-off announcement for a stop already passed.
    if (opts.activity === 'vehicle' && now - fix.t >= ALIGHT.locatingMs) return false;
    if (!current() || !preferNavigationFix(lastPublished, fix, now)) return false;
    lastPublished = fix;
    onFix(fix);
    return true;
  };
  const tracker: Tracker = {
    sink: null,
    watch: null,
    detachAbort: () => signal?.removeEventListener('abort', abort),
  };
  active = tracker;
  signal?.addEventListener('abort', abort, { once: true });

  const startBackground = async (prompt: boolean): Promise<boolean> => {
    if (!(await backgroundGranted(current, prompt)) || !current()) return false;
    return changeBackgroundTask(async () => {
      if (!current()) return false;
      try {
        tracker.sink = (fix) => {
          // Prefer the active foreground measurement to a duplicate or less precise background fix.
          if (
            lastForeground &&
            fix.t - lastForeground.t < 3_000 &&
            lastForeground.accuracy_m <= fix.accuracy_m
          )
            return;
          publish(fix);
        };
        await Location.startLocationUpdatesAsync(NAV_LOCATION_TASK, {
          accuracy: Location.Accuracy.BestForNavigation,
          distanceInterval: 0,
          timeInterval: 1000,
          activityType:
            opts.activity === 'vehicle'
              ? Location.ActivityType.AutomotiveNavigation
              : Location.ActivityType.Fitness,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          foregroundService: {
            notificationTitle: opts.notice?.title ?? t('nav.bg.title'),
            notificationBody: opts.notice?.body ?? t('nav.bg.body'),
            killServiceOnDestroy: true,
          },
        });
        return current();
      } catch {
        tracker.sink = null;
        return false;
      }
    });
  };

  const startForeground = async () => {
    const watch = await watchPosition(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        distanceInterval: 0,
        timeInterval: 1000,
        mayShowUserSettingsDialog: false,
      },
      (loc) => {
        const fix = toNavFix(loc);
        if (fix && publish(fix)) lastForeground = fix;
      },
    );
    if (current()) tracker.watch = watch;
    else watch.remove();
  };

  try {
    await previousStopped;
    if (!current()) return { status: 'denied' };
    const permission = await getForegroundLocationPermission(true, current);
    if (!current()) return { status: 'denied' };
    if (!permission) return fail('failed');
    if (permission.status !== 'granted')
      return fail(permission.canAskAgain ? 'permission-denied' : 'permission-blocked');
    const servicesEnabled = await locationServicesEnabled();
    if (!current()) return { status: 'denied' };
    if (!servicesEnabled) return fail('services-disabled');
    if (Platform.OS === 'android') {
      // Acquiring a walking fix must not depend on the background settings dialog or task delivery.
      await startForeground().catch(() => undefined);
      if (!current()) return { status: 'denied' };
      const walking = opts.activity !== 'vehicle';
      let backgroundReady = startBackground(!walking);
      const refreshBackground = () => {
        backgroundReady = backgroundReady.then(
          (started) => started || (current() && startBackground(false)),
        );
        return backgroundReady;
      };
      if (tracker.watch)
        return {
          status: 'ok',
          mode: 'foreground',
          backgroundReady,
          ...(walking ? { refreshBackground } : {}),
          stop,
        };
      return (await backgroundReady) ? { status: 'ok', mode: 'background', stop } : fail('failed');
    }
    if (await startBackground(true)) return { status: 'ok', mode: 'background', stop };
    if (!current()) return { status: 'denied' };
    await startForeground();
    return current() ? { status: 'ok', mode: 'foreground', stop } : { status: 'denied' };
  } catch {
    if (!current()) return { status: 'denied' };
    return fail('failed');
  }
}

export function stopNavTracking(): Promise<void> {
  const tracker = active;
  active = null;
  tracker?.detachAbort();
  tracker?.watch?.remove();
  return changeBackgroundTask(stopTask);
}
