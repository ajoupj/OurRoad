import type { RouteStopsResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import {
  buildRide,
  rideEnd,
  rideFix,
  rideNotYet,
  rideTick,
  startRide,
  stopsLeft,
  type Ride,
  type RideEvent,
  type RideGeometry,
} from '@modu/nav-core';
import { guidanceOutput } from '../../guidance-output/index.ts';
import {
  startNavTracking,
  type NavFix,
  type TrackingOptions,
  type TrackingResult,
} from '../../platform/location.ts';

export const RIDE_TICK_MS = 5_000;

export type RideTracking = 'background' | 'foreground' | 'denied' | 'starting';

export interface RideView {
  ride: Ride;
  geom: RideGeometry;
  left: number;
  tracking: RideTracking;
  fix: { lat: number; lng: number; accuracy_m: number } | null;
}

export interface RideDeps {
  track?: (onFix: (fix: NavFix) => void, opts: TrackingOptions) => Promise<TrackingResult>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  emit?: (e: RideEvent) => void;
}

const defaultEmit = (e: RideEvent) => {
  switch (e.type) {
    case 'EVT-ALIGHT-NEXT':
      guidanceOutput.emit({ type: 'EVT-ALIGHT-NEXT', stop: e.stop });
      return;
    case 'EVT-ALIGHT-NOW':
      guidanceOutput.emit({ type: 'EVT-ALIGHT-NOW', stop: e.stop });
      return;
    case 'EVT-ALIGHT-LOST':
    case 'EVT-ALIGHT-PASSED':
    case 'EVT-ALIGHT-WRONG-WAY':
      guidanceOutput.emit({ type: e.type });
      return;
    case 'EVT-ALIGHT-ENDED':
      guidanceOutput.say('bus.ride.ended', {
        screen: t('bus.ride.ended'),
        speech: t('bus.ride.ended'),
      });
  }
};

export interface RideSession {
  notYet(): void;
  end(): void;
  stop(): void;
}

export function startRideSession(
  q: { stops: RouteStopsResponse; boardSeq: number; alightSeq: number },
  onView: (v: RideView) => void,
  deps: RideDeps = {},
): RideSession {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  const emit = deps.emit ?? defaultEmit;
  const track = deps.track ?? startNavTracking;

  const geom = buildRide({
    stops: q.stops.stops,
    shape: q.stops.shape?.coordinates ?? null,
    board_seq: q.boardSeq,
    alight_seq: q.alightSeq,
  });
  let ride = startRide(geom, now());
  let tracking: RideTracking = 'starting';
  let stopTracking: (() => Promise<void>) | null = null;
  const trackingRequest = new AbortController();
  let stopped = false;
  let last: RideView['fix'] = null;
  const view = (): RideView => ({ ride, geom, left: stopsLeft(geom, ride), tracking, fix: last });

  const publish = (events: RideEvent[]) => {
    for (const e of events) emit(e);
    onView(view());
    if (ride.state === 'ENDED') halt();
  };

  const timer = setTimer(() => {
    if (stopped) return;
    const step = rideTick(ride, now());
    ride = step.ride;
    publish(step.events);
  }, RIDE_TICK_MS);

  function cancelAlightNow() {
    if (emit === defaultEmit && ride.nowAt !== null) {
      guidanceOutput.cancelEvent({ type: 'EVT-ALIGHT-NOW', stop: geom.alight.name });
    }
  }

  function halt() {
    if (stopped) return;
    stopped = true;
    cancelAlightNow();
    trackingRequest.abort();
    clearTimer(timer);
    const s = stopTracking;
    stopTracking = null;
    if (s) void s();
  }

  void track(
    (fix) => {
      if (stopped) return;
      last = { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m };
      const step = rideFix(geom, ride, {
        lat: fix.lat,
        lng: fix.lng,
        accuracy_m: fix.accuracy_m,
        at: fix.t,
      });
      ride = step.ride;
      publish(step.events);
    },
    {
      activity: 'vehicle',
      notice: { title: t('bus.ride.bg.title'), body: t('bus.ride.bg.body') },
      signal: trackingRequest.signal,
    },
  ).then((r) => {
    if (r.status === 'denied') {
      tracking = 'denied';
    } else {
      tracking = r.mode;
      if (stopped) void r.stop();
      else {
        stopTracking = r.stop;
        void r.backgroundReady?.then((background) => {
          if (stopped || !background) return;
          tracking = 'background';
          onView(view());
        });
      }
    }
    if (!stopped) onView(view());
  });

  onView(view());

  return {
    notYet() {
      if (stopped) return;
      const next = rideNotYet(ride);
      if (next !== ride) cancelAlightNow();
      ride = next;
      publish([]);
    },
    end() {
      if (stopped) return;
      ride = rideEnd(ride);
      onView(view());
      halt();
    },
    stop: halt,
  };
}
