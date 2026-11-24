import { t } from '@modu/copy';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { watchPosition } from './geo-watch.ts';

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
  | { status: 'ok'; mode: TrackingMode; stop: () => Promise<void> }
  | { status: 'denied'; reason?: TrackingFailureReason };

const UNKNOWN_ACCURACY_M = 999;

export function toNavFix(loc: Location.LocationObject): NavFix | null {
  const { latitude, longitude, accuracy, heading, speed } = loc.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    lat: latitude,
    lng: longitude,
    accuracy_m: typeof accuracy === 'number' && accuracy >= 0 ? accuracy : UNKNOWN_ACCURACY_M,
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

async function foregroundPermission(current: () => boolean) {
  let perm = await Location.getForegroundPermissionsAsync();
  if (!current()) return null;
  if (perm.status !== 'granted' && perm.canAskAgain) {
    perm = await Location.requestForegroundPermissionsAsync();
  }
  return perm;
}

async function backgroundGranted(current: () => boolean): Promise<boolean> {
  try {
    let perm = await Location.getBackgroundPermissionsAsync();
    if (!current()) return false;
    if (perm.status !== 'granted' && perm.canAskAgain) {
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
  const tracker: Tracker = {
    sink: null,
    watch: null,
    detachAbort: () => signal?.removeEventListener('abort', abort),
  };
  active = tracker;
  signal?.addEventListener('abort', abort, { once: true });

  try {
    await previousStopped;
    if (!current()) return { status: 'denied' };
    const permission = await foregroundPermission(current);
    if (!current() || !permission) return { status: 'denied' };
    if (permission.status !== 'granted')
      return fail(permission.canAskAgain ? 'permission-denied' : 'permission-blocked');
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!current()) return { status: 'denied' };
    if (!servicesEnabled) return fail('services-disabled');
    const background = await backgroundGranted(current);
    if (!current()) return { status: 'denied' };

    if (background) {
      const started = await changeBackgroundTask(async () => {
        if (!current()) return false;
        tracker.sink = onFix;
        try {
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
          return true;
        } catch {
          tracker.sink = null;
          return false;
        }
      });
      if (!current()) return { status: 'denied' };
      if (started) return { status: 'ok', mode: 'background', stop };
    }

    tracker.sink = onFix;
    const watch = await watchPosition(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        distanceInterval: 0,
        timeInterval: 1000,
        mayShowUserSettingsDialog: false,
      },
      (loc) => {
        const fix = toNavFix(loc);
        if (fix && current()) onFix(fix);
      },
    );
    if (!current()) {
      watch.remove();
      return { status: 'denied' };
    }
    tracker.watch = watch;
    return { status: 'ok', mode: 'foreground', stop };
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

export const isNavTrackingActive = (): boolean => !!active?.sink;
