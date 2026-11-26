import type { TransitArrivalsResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import {
  busWatchTimeout,
  initialBusWatch,
  stepBusWatch,
  type BusWatch,
  type BusWatchEvent,
} from '@modu/nav-core';
import { AppState, type AppStateStatus } from 'react-native';
import { guidanceOutput } from '../../guidance-output/index.ts';
import { fetchArrivals } from './api.ts';

export interface BusWatchView {
  watch: BusWatch;
  last: TransitArrivalsResponse | null;
  receivedAt: number | null;
}

export interface BusWatchDeps {
  fetch?: (stationId: string, routeId: string) => Promise<TransitArrivalsResponse>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  onAppState?: (fn: (s: AppStateStatus) => void) => () => void;
  emit?: (e: BusWatchEvent, routeNo: string) => void;
}

const defaultEmit = (e: BusWatchEvent, routeNo: string) => {
  if (e.type === 'EVT-BUS-APPROACH') {
    guidanceOutput.emit({
      type: 'EVT-BUS-APPROACH',
      route: routeNo,
      lowFloor: e.low_floor === true,
    });
  } else if (e.type === 'EVT-BUS-STALE') {
    guidanceOutput.emit({ type: 'EVT-BUS-STALE' });
  } else {
    const key = e.type === 'EVT-BUS-PASSED' ? 'bus.passed' : 'bus.recovered';
    guidanceOutput.say(key, { screen: t(key), speech: t(key) });
  }
};

export function startBusWatch(
  q: {
    stationId: string;
    routeId: string;
    routeNo: string;
    lowFloorOnly?: boolean;
    stopOrder?: number;
  },
  onView: (v: BusWatchView) => void,
  deps: BusWatchDeps = {},
): () => void {
  const fetchFn =
    deps.fetch ?? ((s: string, r: string) => fetchArrivals(s, r, undefined, q.stopOrder));
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const onAppState =
    deps.onAppState ??
    ((fn: (s: AppStateStatus) => void) => {
      const sub = AppState.addEventListener('change', fn);
      return () => sub.remove();
    });
  const emit = deps.emit ?? defaultEmit;

  let view: BusWatchView = { watch: initialBusWatch(), last: null, receivedAt: null };
  let timer: unknown = null;
  let stopped = false;
  let paused = false;
  let inFlight = false;
  let pollAfterS = 15;

  const publish = (events: BusWatchEvent[]) => {
    for (const e of events) emit(e, q.routeNo);
    onView(view);
  };

  const schedule = (ms: number) => {
    if (timer !== null) clearTimer(timer);
    timer = stopped || paused ? null : setTimer(() => void tick(), ms);
  };

  async function tick(): Promise<void> {
    if (stopped || paused || inFlight) return;
    inFlight = true;
    try {
      const response = await fetchFn(q.stationId, q.routeId);
      if (stopped || paused) return;
      const res = q.lowFloorOnly
        ? {
            ...response,
            arrivals:
              response.source_mode === 'live' && response.status === 'OK'
                ? response.arrivals.filter((arrival) => arrival.low_floor === true)
                : [],
          }
        : response;
      pollAfterS = res.poll_after_s;
      const first = res.arrivals[0] ?? null;
      const watch =
        q.lowFloorOnly &&
        res.status === 'OK' &&
        !first &&
        (view.watch.state === 'APPROACHING' || view.watch.state === 'ARRIVING_NOW')
          ? { ...view.watch, state: 'WAITING' as const, plate: null, remaining: null }
          : view.watch;
      const step = stepBusWatch(watch, { at: now(), status: res.status, first });
      view = { watch: step.next, last: res, receivedAt: now() };
      publish(step.events);
    } catch {
      if (stopped || paused) return;
      const step = busWatchTimeout(view.watch, now(), pollAfterS);
      const stateChanged = step.next.state !== view.watch.state;
      view = { ...view, watch: step.next };
      if (stateChanged || step.events.length > 0) publish(step.events);
    } finally {
      inFlight = false;
      schedule(pollAfterS * 1000);
    }
  }

  const unsubscribe = onAppState((s) => {
    if (s === 'active') {
      if (paused) {
        paused = false;
        void tick();
      }
    } else {
      paused = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    }
  });

  void tick();
  return () => {
    stopped = true;
    if (timer !== null) clearTimer(timer);
    unsubscribe();
  };
}
