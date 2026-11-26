import type { RouteLevel, WalkRoute, WalkRouteResponse } from '@modu/contracts';
import { t, tSpeech, type CopyKey, type Params } from '@modu/copy';
import {
  createNavigator,
  DEFAULT_NAV_POLICY,
  type NavEvent,
  type Navigator,
  type NavSnapshot,
} from '@modu/nav-core';
import { loadNavPolicy } from './policy.ts';
import * as Network from 'expo-network';
import { useSyncExternalStore } from 'react';
import {
  guidanceOutput,
  isScreenReaderOn,
  NEAR_STAGES,
  setGuidanceOverride,
  UNVERIFIED_HAPTIC,
  type EventText,
  type NearStage,
} from '../../guidance-output/index.ts';
import {
  startNavTracking,
  type NavFix,
  type TrackingFailureReason,
  type TrackingMode,
  type TrackingResult,
} from '../../platform/location.ts';
import { isNetworkDisconnected } from '../../platform/network.ts';
import { preferNavigationFix } from '../../platform/location-quality.ts';
import { distancePhrase, routeCautionSpans } from '../routes/present.ts';
import { startPracticeTracking } from './practice.ts';
import { buildWalkRequest, calculateWalkRoutes, type Coord } from '../routes/request.ts';
import { isOfflineRouteId } from '../offline/solver.ts';
import { tripStore } from '../search/stores.ts';
import { displayOf, settingsStore, withExtraConstraints } from '../settings/index.ts';
import { clockFor, maneuverText } from './direction.ts';
import { routeCache } from './route-cache.ts';
import { cautionText, enteredUnverifiedSpan, violationAhead } from './unverified.ts';

export type NavBanner =
  | null
  | { kind: 'uncertain'; crossing: boolean }
  | { kind: 'off_route' }
  | { kind: 'rerouting' }
  | { kind: 'reroute_no_verified' }
  | { kind: 'reroute_failed' };

export type NavPhase = 'idle' | 'starting' | 'active' | 'arrived' | 'ended' | 'denied';

export interface NavView {
  phase: NavPhase;
  route: WalkRoute | null;
  destination: Coord | null;
  snapshot: NavSnapshot | null;
  hasFix: boolean;
  firstFixDelayed?: boolean;
  position: { lat: number; lng: number; accuracyM: number } | null;
  cameraPosition: { lat: number; lng: number } | null;
  banner: NavBanner;
  offline: boolean;
  tracking: TrackingMode | null;
  trackingFailure?: TrackingFailureReason;
  voiceOverride: boolean | null;
  hapticOverride: boolean | null;
  practice: boolean;
  level: RouteLevel | null;
  walked: readonly string[];
}

export function segmentIdsOf(route: WalkRoute, prev: readonly string[] = []): string[] {
  const ids = new Set(prev);
  for (const s of route.segment_attributes) if (s.edge_group_id) ids.add(s.edge_group_id);
  return [...ids];
}

const IDLE: NavView = {
  phase: 'idle',
  route: null,
  destination: null,
  snapshot: null,
  hasFix: false,
  position: null,
  cameraPosition: null,
  banner: null,
  offline: false,
  tracking: null,
  voiceOverride: null,
  hapticOverride: null,
  practice: false,
  level: null,
  walked: [],
};

export const TICK_MS = 1000;
const FALLBACK_SPEED_MPS = 1.0;

const text = (key: CopyKey, params?: Params): EventText => ({
  screen: t(key, params),
  speech: tSpeech(key, params),
});

export function remaining(view: NavView): { meters: number; minutes: number } | null {
  if (!view.route || !view.snapshot) return null;
  const meters = Math.max(0, Math.round(view.snapshot.routeLength - view.snapshot.along));
  const speed =
    view.route.duration_s > 0 && view.route.distance_m > 0
      ? view.route.distance_m / view.route.duration_s
      : FALLBACK_SPEED_MPS;
  return { meters, minutes: Math.max(1, Math.ceil(meters / speed / 60)) };
}

export function remainingText(view: NavView): EventText | null {
  const r = remaining(view);
  if (!r) return null;
  const d = distancePhrase(r.meters);
  return {
    screen: t('nav.remaining', { min: r.minutes, dist: d.screen }),
    speech: tSpeech('nav.remaining', { min: r.minutes, dist: d.speech }),
  };
}

export function overviewText(route: WalkRoute, clockOn = false): EventText {
  const steps = route.maneuvers.filter((m) => m.type !== 'DEPART');
  const parts = steps.map((m) =>
    maneuverText(m.type, m.instruction_key, Math.max(0, m.distance_from_prev_m), clockOn),
  );
  const d = distancePhrase(route.distance_m);
  return {
    screen: t('nav.overview', {
      dist: d.screen,
      n: steps.length,
      steps: parts.map((p) => p.screen).join(', '),
    }),
    speech: tSpeech('nav.overview', {
      dist: d.speech,
      n: steps.length,
      steps: parts.map((p) => p.speech).join(', '),
    }),
  };
}

export const reroutingKey = (level: RouteLevel | null): CopyKey =>
  level === null || level === 'ADVANCED' ? 'nav.rerouting' : 'nav.rerouting_any';

export const rerouteNoneKey = (level: RouteLevel | null): CopyKey =>
  level === null || level === 'ADVANCED' ? 'nav.reroute_no_verified' : 'nav.reroute_none_any';

function createNavSession() {
  let view: NavView = IDLE;
  let navigator: Navigator | null = null;
  let stopTracking: (() => Promise<void>) | null = null;
  let refreshBackground: (() => Promise<boolean>) | undefined;
  let trackingRequest: AbortController | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
  let netSub: { remove(): void } | null = null;
  let lastFix: NavFix | null = null;
  let fixAgeLimitMs = DEFAULT_NAV_POLICY.no_fix_uncertain_s * 1_000;
  let usableAccuracyM = DEFAULT_NAV_POLICY.location.uncertain_accuracy_m;
  let generation = 0;
  let rerouteRequest: AbortController | null = null;
  let clockT = 0;
  let clockWall = 0;
  const stamp = (t: number): number => {
    clockT = Math.max(t, clockT + 1);
    clockWall = Date.now();
    return clockT;
  };
  const listeners = new Set<() => void>();
  let nearDone = new Set<string>();
  let lastHundred: number | null = null;
  let unverifiedDone = new Set<number>();
  let violationDone = new Set<string>();
  const display = () => displayOf(settingsStore.getState().settings);

  const set = (patch: Partial<NavView>) => {
    view = { ...view, ...patch };
    for (const l of listeners) l();
  };

  const overrides = () => ({
    ...(view.voiceOverride !== null ? { voice: view.voiceOverride } : {}),
    ...(view.hapticOverride !== null ? { haptic: view.hapticOverride } : {}),
  });

  function handle(events: NavEvent[], patch: Partial<NavView> = {}): void {
    for (const e of events) {
      switch (e.kind) {
        case 'STARTED':
          if (view.practice) guidanceOutput.say('nav.depart', text('nav.depart'));
          break;
        case 'MANEUVER':
          if (e.evt) {
            const h = clockFor(e.maneuver, display().clock_direction === true);
            guidanceOutput.emit({
              type: e.evt,
              seq: e.seq,
              distanceM: e.distanceM,
              final: e.final,
              ...(h !== null ? { clock: h } : {}),
            });
          } else {
            guidanceOutput.say(
              `M|${e.seq}|${e.leadM}`,
              maneuverText(
                e.maneuver,
                e.instructionKey,
                e.distanceM,
                display().clock_direction === true,
              ),
            );
          }
          break;
        case 'UNCERTAIN':
          rerouteRequest?.abort();
          rerouteRequest = null;
          guidanceOutput.setLocationUncertain(true);
          guidanceOutput.emit({ type: 'EVT-UNCERTAIN', crossing: e.crossing });
          patch.banner = { kind: 'uncertain', crossing: e.crossing };
          break;
        case 'RECOVERED':
          guidanceOutput.setLocationUncertain(false);
          guidanceOutput.say('nav.recovered', text('nav.recovered'));
          patch.banner = navigator?.snapshot().state === 'OFF_ROUTE' ? { kind: 'off_route' } : null;
          break;
        case 'OFF_ROUTE':
          guidanceOutput.emit({ type: 'EVT-OFF-ROUTE' });
          patch.banner = { kind: 'off_route' };
          break;
        case 'BACK_ON_ROUTE':
          patch.banner = null;
          break;
        case 'REROUTED':
          guidanceOutput.say('nav.rerouted', text('nav.rerouted'));
          patch.banner = null;
          break;
        case 'REROUTE_NO_VERIFIED':
          break;
        case 'ARRIVED':
          guidanceOutput.emit({ type: 'EVT-ARRIVED' });
          void finish('arrived');
          return;
        case 'ENDED':
          break;
      }
    }
    if (navigator) set({ ...patch, snapshot: navigator.snapshot() });
  }

  function extras(): void {
    if (!navigator || view.phase !== 'active' || view.banner) return;
    const d = display();
    const next = view.snapshot?.next ?? null;
    if (d.near_pulse && next) {
      const reached = NEAR_STAGES.filter(
        (s) => next.distanceM <= s && !nearDone.has(`${next.seq}:${s}`),
      );
      if (reached.length > 0) {
        const stage = Math.min(...reached) as NearStage;
        for (const s of NEAR_STAGES) if (s >= stage) nearDone.add(`${next.seq}:${s}`);
        guidanceOutput.nearPulse(stage);
      }
    }
    if (d.remaining_often) {
      const r = remaining(view);
      const words = remainingText(view);
      if (r && words) {
        const bucket = Math.ceil(r.meters / 100);
        if (lastHundred === null || bucket > lastHundred) lastHundred = bucket;
        else if (bucket < lastHundred) {
          lastHundred = bucket;
          if (r.meters >= 50) guidanceOutput.sayLow(`remaining|${bucket}`, words);
        }
      }
    }
  }

  function unverifiedCheck(): void {
    const spans = view.route?.unverified_spans ?? [];
    if (!navigator || view.phase !== 'active' || !view.snapshot || spans.length === 0) return;
    const i = enteredUnverifiedSpan(spans, view.snapshot.along, unverifiedDone);
    if (i !== null)
      guidanceOutput.say(`unverified|${i}`, text('nav.unverified_enter'), UNVERIFIED_HAPTIC);
  }

  function violationCheck(): void {
    if (!navigator || view.phase !== 'active' || !view.snapshot || view.banner || !view.route)
      return;
    const vs = routeCautionSpans(view.route);
    const along = view.snapshot.along;
    const hit = violationAhead(vs, along, violationDone);
    if (hit === null) return;
    const v = vs[hit.index]!;
    guidanceOutput.say(
      `violation|${hit.index}|${hit.leadM}`,
      cautionText(v, along),
      UNVERIFIED_HAPTIC,
    );
  }

  function isCurrentFix(fix: NavFix): boolean {
    const now = Date.now();
    return now - fix.t <= fixAgeLimitMs && preferNavigationFix(lastFix, fix, now);
  }

  function onFix(fix: NavFix): void {
    if (!navigator || view.phase !== 'active' || !isCurrentFix(fix)) return;
    const { lat, lng, accuracy_m: accuracyM } = fix;
    const previous = lastFix;
    lastFix = fix;
    if (
      previous &&
      fix.t <= previous.t &&
      !(previous.accuracy_m > usableAccuracyM && accuracyM <= usableAccuracyM)
    ) {
      // A delayed correction can refine the pin without adding a second step.
      set({
        position: { lat, lng, accuracyM },
        cameraPosition: navigator.isLocationUncertain() ? view.cameraPosition : { lat, lng },
      });
      return;
    }
    const events = navigator.onFix({ ...fix, speed_mps: fix.speed ?? null, t: stamp(fix.t) });
    const reliable =
      !navigator.isLocationUncertain() &&
      Number.isFinite(lat) &&
      Math.abs(lat) <= 90 &&
      Number.isFinite(lng) &&
      Math.abs(lng) <= 180 &&
      Number.isFinite(accuracyM) &&
      accuracyM >= 0;
    if (
      reliable &&
      !view.practice &&
      !view.cameraPosition &&
      !events.some((e) => e.kind === 'ARRIVED')
    ) {
      guidanceOutput.say('nav.depart', text('nav.depart'));
    }
    handle(events, {
      hasFix: true,
      firstFixDelayed: false,
      position: { lat, lng, accuracyM },
      cameraPosition: reliable ? { lat, lng } : view.cameraPosition,
    });
    unverifiedCheck();
    violationCheck();
    extras();
  }

  async function cleanup(): Promise<void> {
    generation += 1;
    trackingRequest?.abort();
    trackingRequest = null;
    rerouteRequest?.abort();
    rerouteRequest = null;
    if (tick) clearInterval(tick);
    tick = null;
    netSub?.remove();
    netSub = null;
    const stop = stopTracking;
    stopTracking = null;
    refreshBackground = undefined;
    navigator = null;
    lastFix = null;
    fixAgeLimitMs = DEFAULT_NAV_POLICY.no_fix_uncertain_s * 1_000;
    usableAccuracyM = DEFAULT_NAV_POLICY.location.uncertain_accuracy_m;
    nearDone = new Set();
    lastHundred = null;
    unverifiedDone = new Set();
    violationDone = new Set();
    setGuidanceOverride(null);
    guidanceOutput.setLocationUncertain(false);
    await Promise.allSettled([stop?.(), routeCache.clear()]);
  }

  async function finish(kind: 'arrived' | 'ended' | 'idle'): Promise<void> {
    if (view.phase !== 'active' && view.phase !== 'starting') return;
    set(
      kind === 'idle' ? IDLE : { phase: kind, banner: null, position: null, cameraPosition: null },
    );
    if (kind !== 'arrived') guidanceOutput.stopAll();
    await cleanup();
  }

  return {
    getState: (): NavView => view,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },

    async start(
      route: WalkRoute,
      destination: Coord,
      opts: { practice?: boolean; level?: RouteLevel | null } = {},
    ): Promise<NavPhase> {
      const practice = opts.practice === true;
      if (view.phase === 'active' || view.phase === 'starting') return view.phase;
      const cleaning = cleanup();
      const gen = generation;
      set({
        ...IDLE,
        phase: 'starting',
        route,
        destination,
        practice,
        level: opts.level ?? null,
        walked: segmentIdsOf(route),
      });
      await cleaning;
      if (gen !== generation) return view.phase;
      guidanceOutput.stopAll();
      const voice = settingsStore.getState().settings?.accessibility.voice ?? false;
      const receiveFix = (fix: NavFix) => {
        if (gen !== generation) return;
        if (view.phase === 'starting') {
          if (isCurrentFix(fix)) lastFix = fix;
        } else onFix(fix);
      };
      const trackingController = new AbortController();
      trackingRequest = trackingController;
      const startTracking = async (): Promise<TrackingResult> => {
        try {
          const result = practice
            ? await startPracticeTracking(route, receiveFix)
            : await startNavTracking(receiveFix, { signal: trackingController.signal });
          if (result.status === 'ok') {
            if (gen === generation) stopTracking = result.stop;
            else await result.stop();
          }
          return result;
        } catch {
          return { status: 'denied' };
        }
      };
      const trackingReady = startTracking();
      const policy = isOfflineRouteId(route.route_id)
        ? DEFAULT_NAV_POLICY
        : (await loadNavPolicy()).policy;
      if (gen !== generation) return view.phase;
      fixAgeLimitMs = policy.no_fix_uncertain_s * 1_000;
      usableAccuracyM = policy.location.uncertain_accuracy_m;
      navigator = createNavigator(
        { geometry: route.geometry, maneuvers: route.maneuvers },
        { voice: voice || isScreenReaderOn(), policy },
      );
      set({ snapshot: navigator.snapshot() });
      setGuidanceOverride(null);
      if (!practice) {
        try {
          await routeCache.save({
            route,
            destination,
            started_at: new Date().toISOString(),
            ...(opts.level ? { level: opts.level } : {}),
          });
        } catch {
          // Guidance can continue from the in-memory route if storage is unavailable.
        }
      }
      if (gen !== generation) return view.phase;
      const tracking = await trackingReady;
      if (gen !== generation) return view.phase;
      if (tracking.status !== 'ok') {
        const cleaningDenied = cleanup();
        const deniedGen = generation;
        await cleaningDenied;
        if (deniedGen === generation) {
          set({ phase: 'denied', trackingFailure: tracking.reason ?? 'failed' });
        }
        return view.phase;
      }
      clockT = 0;
      const initialFix = lastFix;
      lastFix = null;
      refreshBackground = tracking.refreshBackground;
      const watchStartedAt = Date.now();
      handle(navigator.start(stamp(watchStartedAt)), {
        phase: 'active',
        tracking: tracking.backgroundReady ? null : tracking.mode,
      });
      if (initialFix) onFix(initialFix);
      if (gen !== generation) return view.phase;
      if (practice) guidanceOutput.say('nav.practice.start', text('nav.practice.start'));
      else if (tracking.backgroundReady) {
        void tracking.backgroundReady.then((background) => {
          if (gen !== generation || view.phase !== 'active') return;
          set({ tracking: background ? 'background' : 'foreground' });
          if (!background)
            guidanceOutput.say('nav.background_denied', text('nav.background_denied'));
        });
      } else if (tracking.mode === 'foreground') {
        guidanceOutput.say('nav.background_denied', text('nav.background_denied'));
      }
      tick = setInterval(() => {
        const now = Date.now();
        if (!navigator || now - clockWall < TICK_MS) return;
        if (!view.hasFix && !view.firstFixDelayed && now - watchStartedAt >= fixAgeLimitMs) {
          set({ firstFixDelayed: true });
          guidanceOutput.say('nav.waiting_fix_delayed', text('nav.waiting_fix_delayed'));
        }
        clockT += now - clockWall;
        clockWall = now;
        const events = navigator.onTick(clockT);
        if (events.length > 0) handle(events);
      }, TICK_MS);
      try {
        const state = await Network.getNetworkStateAsync();
        if (gen !== generation) return view.phase;
        const onNetwork = (offline: boolean) => {
          if (offline && !view.offline && view.phase === 'active') {
            const key = isOfflineRouteId(view.route?.route_id ?? '')
              ? 'nav.offline_local'
              : 'nav.offline';
            guidanceOutput.say('nav.offline', text(key));
          }
          set({ offline });
        };
        onNetwork(isNetworkDisconnected(state));
        netSub = Network.addNetworkStateListener((s) => onNetwork(isNetworkDisconnected(s)));
      } catch {
        /* 무시 */
      }
      return 'active';
    },

    end: () => finish('ended'),
    leave: () => finish('idle'),

    async refreshBackgroundMode(): Promise<void> {
      const gen = generation;
      if (
        view.phase === 'active' &&
        refreshBackground &&
        (await refreshBackground()) &&
        gen === generation &&
        view.phase === 'active'
      )
        set({ tracking: 'background' });
    },

    async reroute(): Promise<'rerouted' | 'no_verified' | 'failed' | 'skipped'> {
      const banner = view.banner?.kind;
      if (
        !navigator ||
        navigator.snapshot().state !== 'OFF_ROUTE' ||
        (banner !== 'off_route' && banner !== 'reroute_failed') ||
        !view.destination
      )
        return 'skipped';
      const fix = lastFix;
      const events = navigator.requestReroute(fix ? Date.now() - fix.t : Infinity);
      if (navigator.snapshot().state !== 'REROUTING') {
        handle(events);
        return 'skipped';
      }
      const gen = generation;
      handle(events, { banner: { kind: 'rerouting' } });
      guidanceOutput.say('nav.rerouting', text(reroutingKey(view.level)));
      const settings = settingsStore.getState().settings;
      let response: WalkRouteResponse | undefined;
      const controller = new AbortController();
      if (settings && fix) {
        rerouteRequest = controller;
        try {
          const request = buildWalkRequest(
            {
              lat: fix.lat,
              lng: fix.lng,
              accuracy_m: Math.min(500, Math.round(fix.accuracy_m)),
            },
            view.destination,
            withExtraConstraints(settings, tripStore.getState().companion),
            isScreenReaderOn(),
            {
              level: view.level ?? undefined,
              profile: view.route?.profiles?.[0] ?? 'CUSTOM',
              maxAlternatives: 1,
            },
          );
          response = await calculateWalkRoutes(request, controller.signal);
        } catch {
          // The existing reroute failure path handles request errors.
        } finally {
          if (rerouteRequest === controller) rerouteRequest = null;
        }
      }
      if (gen !== generation || !navigator || controller.signal.aborted) return 'skipped';
      const route = response?.routes[0];
      if (route && response) {
        const { level } = response;
        unverifiedDone = new Set();
        violationDone = new Set();
        handle(navigator.rerouteResult({ geometry: route.geometry, maneuvers: route.maneuvers }), {
          route,
          level,
          walked: segmentIdsOf(route, view.walked),
        });
        await routeCache
          .save({
            route,
            destination: view.destination,
            started_at: new Date().toISOString(),
            level,
          })
          .catch(() => undefined);
        return 'rerouted';
      }
      handle(navigator.rerouteResult(null));
      if (response) {
        set({ banner: { kind: 'reroute_no_verified' } });
        const none = rerouteNoneKey(response.level);
        guidanceOutput.say('nav.reroute_no_verified', {
          screen: `${t(none)}. ${t('nav.reroute_no_verified_hint')}`,
          speech: `${tSpeech(none)}. ${tSpeech('nav.reroute_no_verified_hint')}`,
        });
        return 'no_verified';
      }
      set({ banner: { kind: 'reroute_failed' } });
      guidanceOutput.say('nav.reroute_failed', text('nav.reroute_failed'));
      return 'failed';
    },

    dismissBanner(): void {
      if (view.banner && view.banner.kind !== 'uncertain' && view.banner.kind !== 'rerouting') {
        set({ banner: null });
      }
    },

    setVoice(on: boolean): void {
      set({ voiceOverride: on });
      setGuidanceOverride(overrides());
    },
    setHaptic(on: boolean): void {
      set({ hapticOverride: on });
      setGuidanceOverride(overrides());
    },

    listenAll() {
      if (view.route)
        return guidanceOutput.previewVoice(
          overviewText(view.route, display().clock_direction === true),
        );
    },

    reset(): void {
      if (view.phase === 'arrived' || view.phase === 'ended' || view.phase === 'denied') {
        view = IDLE;
        for (const l of listeners) l();
      }
    },

    async __resetForTest(): Promise<void> {
      await cleanup();
      view = IDLE;
    },
  };
}

export const navSession = createNavSession();

export const useNavSession = (): NavView =>
  useSyncExternalStore(navSession.subscribe, navSession.getState, navSession.getState);
