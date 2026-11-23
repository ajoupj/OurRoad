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
export type TrackingResult =
  { status: 'ok'; mode: TrackingMode; stop: () => Promise<void> } | { status: 'denied' };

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

let sink: ((fix: NavFix) => void) | null = null;
let generation = 0;

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
  NAV_LOCATION_TASK,
  async ({ data, error }) => {
    if (error || !sink) return;
    for (const loc of data?.locations ?? []) {
      const fix = toNavFix(loc);
      if (fix) sink(fix);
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

async function foregroundGranted(): Promise<boolean> {
  let perm = await Location.getForegroundPermissionsAsync();
  if (perm.status !== 'granted' && perm.canAskAgain) {
    perm = await Location.requestForegroundPermissionsAsync();
  }
  return perm.status === 'granted';
}

async function backgroundGranted(): Promise<boolean> {
  try {
    let perm = await Location.getBackgroundPermissionsAsync();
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
}

export async function startNavTracking(
  onFix: (fix: NavFix) => void,
  opts: TrackingOptions = {},
): Promise<TrackingResult> {
  await stopNavTracking();
  const gen = ++generation;
  if (!(await foregroundGranted())) return { status: 'denied' };

  let watch: Location.LocationSubscription | null = null;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (sink === onFix) sink = null;
    watch?.remove();
    watch = null;
    if (gen === generation) await stopTask();
  };

  if (await backgroundGranted()) {
    sink = onFix;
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
      return { status: 'ok', mode: 'background', stop };
    } catch {
      sink = null;
    }
  }
  sink = onFix;
  watch = await watchPosition(
    {
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: 0,
      timeInterval: 1000,
      mayShowUserSettingsDialog: false,
    },
    (loc) => {
      const fix = toNavFix(loc);
      if (fix && sink === onFix) onFix(fix);
    },
  );
  if (stopped) watch.remove();
  return { status: 'ok', mode: 'foreground', stop };
}

export async function stopNavTracking(): Promise<void> {
  sink = null;
  await stopTask();
}

export const isNavTrackingActive = (): boolean => sink !== null;
