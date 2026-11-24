import type { ManeuverType, NavState } from '@modu/contracts';
import { dist } from './geo.ts';
import { createScheduler, type ManeuverAnnouncement, type Scheduler } from './maneuver-timing.ts';
import { createOffRoute } from './off-route.ts';
import { DEFAULT_NAV_POLICY, type NavPolicy } from './policy.ts';
import { buildNavRoute, project, type NavRoute, type NavRouteInput } from './progress.ts';
import { createUncertainty, type Fix } from './uncertainty.ts';

export type { Fix } from './uncertainty.ts';

export interface NextManeuver {
  seq: number;
  maneuver: ManeuverType;
  instructionKey: string;
  distanceM: number;
}

export type NavEvent =
  | { kind: 'STARTED'; evt: null }
  | ({ kind: 'MANEUVER' } & ManeuverAnnouncement)
  | { kind: 'UNCERTAIN'; evt: 'EVT-UNCERTAIN'; crossing: boolean; repeat: boolean }
  | { kind: 'RECOVERED'; evt: null; next: NextManeuver | null }
  | { kind: 'OFF_ROUTE'; evt: 'EVT-OFF-ROUTE' }
  | { kind: 'BACK_ON_ROUTE'; evt: null; next: NextManeuver | null }
  | { kind: 'REROUTED'; evt: null }
  | { kind: 'REROUTE_NO_VERIFIED'; evt: null }
  | { kind: 'ARRIVED'; evt: 'EVT-ARRIVED' }
  | { kind: 'ENDED'; evt: null };

export interface NavigatorOptions {
  voice: boolean;
  policy?: NavPolicy;
}

export interface NavSnapshot {
  state: NavState;
  along: number;
  next: NextManeuver | null;
  routeLength: number;
}

export function createNavigator(input: NavRouteInput, opts: NavigatorOptions) {
  const policy = opts.policy ?? DEFAULT_NAV_POLICY;
  let route: NavRoute = buildNavRoute(input);
  let scheduler: Scheduler = createScheduler(route, opts.voice, policy);
  const uncertainty = createUncertainty(policy);
  const offRoute = createOffRoute(policy);
  let state: NavState = 'IDLE';
  let resumeAfterUncertainty: 'GUIDING' | 'OFF_ROUTE' = 'GUIDING';
  let along = 0;
  let lastT: number | null = null;
  let lastUncertainEventT = 0;

  const nextManeuver = (): NextManeuver | null => {
    const m = route.maneuvers.find(
      (x) =>
        x.type !== 'DEPART' && x.along + (x.type === 'ARRIVE' ? 0 : policy.pass_margin_m) > along,
    );
    return m
      ? {
          seq: m.seq,
          maneuver: m.type,
          instructionKey: m.instructionKey,
          distanceM: Math.max(0, Math.round(m.along - along)),
        }
      : null;
  };

  const nearCrossing = () =>
    route.maneuvers.some(
      (m) => m.type === 'CROSSING' && Math.abs(m.along - along) <= policy.crossing_zone_m,
    );

  const uncertainEvent = (t: number, repeat: boolean): NavEvent => {
    lastUncertainEventT = t;
    return { kind: 'UNCERTAIN', evt: 'EVT-UNCERTAIN', crossing: nearCrossing(), repeat };
  };

  function enterUncertainty(t: number): NavEvent[] {
    resumeAfterUncertainty = state === 'GUIDING' ? 'GUIDING' : 'OFF_ROUTE';
    state = 'LOCATION_UNCERTAIN';
    offRoute.resetStreak();
    return [uncertainEvent(t, false)];
  }

  const accept = (t: number) => {
    if (lastT !== null && t <= lastT) return false;
    lastT = t;
    return true;
  };

  const active = () => state !== 'IDLE' && state !== 'ARRIVED' && state !== 'ENDED';

  function start(t: number): NavEvent[] {
    if (state !== 'IDLE') return [];
    accept(t);
    state = 'GUIDING';
    return [{ kind: 'STARTED', evt: null }];
  }

  function onFix(fix: Fix): NavEvent[] {
    if (!active() || !accept(fix.t)) return [];
    if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng) || !(fix.accuracy_m >= 0)) return [];
    const xy = route.frame.toXY(fix);
    const change = uncertainty.onFix(fix, xy);
    const events: NavEvent[] = [];

    if (change === 'entered') return enterUncertainty(fix.t);
    if (uncertainty.isUncertain()) {
      if (
        state === 'LOCATION_UNCERTAIN' &&
        fix.t - lastUncertainEventT >= policy.uncertain_repeat_s * 1000
      ) {
        events.push(uncertainEvent(fix.t, true));
      }
      return events;
    }

    const p = project(route, xy, along);
    const onRoute = p.offset <= policy.location.offroute_distance_m;
    // A path can pass close to the destination before its final approach.
    const arrived =
      fix.accuracy_m <= policy.arrive_accuracy_m &&
      dist(xy, route.destination) <= policy.arrive_radius_m &&
      route.length - p.along <= policy.arrive_radius_m;

    if (change === 'recovered' && state === 'LOCATION_UNCERTAIN') {
      if (arrived) {
        along = p.along;
        return arrive();
      }
      if (
        resumeAfterUncertainty === 'OFF_ROUTE' &&
        offRoute.onFix(fix.accuracy_m, p.offset) !== 'back'
      ) {
        state = 'OFF_ROUTE';
        return [{ kind: 'RECOVERED', evt: null, next: null }];
      }
      state = 'GUIDING';
      offRoute.reset();
      if (onRoute) along = p.along;
      const r = onRoute ? scheduler.resync(along) : undefined;
      events.push({ kind: 'RECOVERED', evt: null, next: r?.next ? nextManeuver() : null });
      for (const a of r?.announcements ?? []) events.push({ kind: 'MANEUVER', ...a });
      return events;
    }

    if (
      arrived &&
      (state === 'GUIDING' || state === 'OFF_ROUTE' || state === 'LOCATION_UNCERTAIN')
    ) {
      along = p.along;
      return arrive();
    }

    if (state === 'GUIDING') {
      const off = offRoute.onFix(fix.accuracy_m, p.offset);
      if (off === 'off') {
        state = 'OFF_ROUTE';
        return [{ kind: 'OFF_ROUTE', evt: 'EVT-OFF-ROUTE' }];
      }
      if (!onRoute) return events;
      along = p.along;
      for (const a of scheduler.update(along)) events.push({ kind: 'MANEUVER', ...a });
      return events;
    }

    if (state === 'OFF_ROUTE') {
      if (offRoute.onFix(fix.accuracy_m, p.offset) === 'back') {
        state = 'GUIDING';
        along = p.along;
        const r = scheduler.resync(along);
        events.push({ kind: 'BACK_ON_ROUTE', evt: null, next: nextManeuver() });
        for (const a of r.announcements) events.push({ kind: 'MANEUVER', ...a });
      }
      return events;
    }
    return events;
  }

  function arrive(): NavEvent[] {
    state = 'ARRIVED';
    return [{ kind: 'ARRIVED', evt: 'EVT-ARRIVED' }];
  }

  function onTick(t: number): NavEvent[] {
    if (!active() || !accept(t)) return [];
    const change = uncertainty.onTick(t);
    if (change === 'entered') return enterUncertainty(t);
    if (
      state === 'LOCATION_UNCERTAIN' &&
      t - lastUncertainEventT >= policy.uncertain_repeat_s * 1000
    ) {
      return [uncertainEvent(t, true)];
    }
    return [];
  }

  function requestReroute(fixAgeMs = 0): NavEvent[] {
    if (state !== 'OFF_ROUTE') return [];
    if (!(fixAgeMs >= 0 && fixAgeMs <= policy.no_fix_uncertain_s * 1000)) {
      uncertainty.markUncertain();
      return enterUncertainty(lastT ?? 0);
    }
    state = 'REROUTING';
    return [];
  }

  function rerouteResult(next: NavRouteInput | null): NavEvent[] {
    if (state !== 'REROUTING') return [];
    if (!next) {
      state = 'OFF_ROUTE';
      return [{ kind: 'REROUTE_NO_VERIFIED', evt: null }];
    }
    route = buildNavRoute(next);
    scheduler = createScheduler(route, opts.voice, policy);
    offRoute.reset();
    along = 0;
    state = 'GUIDING';
    return [{ kind: 'REROUTED', evt: null }];
  }

  function end(): NavEvent[] {
    if (state === 'ENDED') return [];
    state = 'ENDED';
    return [{ kind: 'ENDED', evt: null }];
  }

  const snapshot = (): NavSnapshot => ({
    state,
    along,
    next: active() ? nextManeuver() : null,
    routeLength: route.length,
  });

  return {
    start,
    onFix,
    onTick,
    requestReroute,
    rerouteResult,
    end,
    snapshot,
    isLocationUncertain: uncertainty.isUncertain,
  };
}

export type Navigator = ReturnType<typeof createNavigator>;
