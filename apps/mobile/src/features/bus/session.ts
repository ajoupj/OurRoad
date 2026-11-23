import type { RouteStopsResponse, TransitPlan, TransitPlansResponse } from '@modu/contracts';
import { useSyncExternalStore } from 'react';

export type BusLeg = 0 | 1;

export interface BusSession {
  response: TransitPlansResponse | null;
  full: TransitPlan | null;
  leg: BusLeg;
  selected: TransitPlan | null;
  stops: RouteStopsResponse | null;
  riding: boolean;
  lowFloorOnly: boolean;
}

export function legOf(p: TransitPlan, leg: BusLeg): TransitPlan {
  const tr = p.transfer;
  if (!tr || leg === 0) return p;
  return {
    ...p,
    route_id: tr.route_id,
    route_no: tr.route_no,
    direction_name: tr.direction_name,
    board_station: tr.board_station,
    alight_station: tr.alight_station,
    stops_count: tr.stops_count,
    est_ride_min: tr.est_ride_min,
    access_walk: tr.walk,
    access_status: null,
    transfer: null,
  };
}

export const hasNextLeg = (s: Pick<BusSession, 'full' | 'leg'>) =>
  !!s.full?.transfer && s.leg === 0;

const EMPTY: BusSession = {
  response: null,
  full: null,
  leg: 0,
  selected: null,
  stops: null,
  riding: false,
  lowFloorOnly: false,
};
let state: BusSession = EMPTY;
const listeners = new Set<() => void>();
const set = (next: BusSession) => {
  state = next;
  for (const l of listeners) l();
};

export const busSession = {
  getState: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  setResponse(response: TransitPlansResponse | null) {
    set({ ...EMPTY, response });
  },
  select(planId: string, lowFloorOnly = false) {
    const p = state.response?.plans.find((x) => x.plan_id === planId) ?? null;
    set({ ...state, full: p, leg: 0, selected: p, stops: null, riding: false, lowFloorOnly });
  },
  nextLeg() {
    if (!hasNextLeg(state) || !state.full) return;
    set({ ...state, leg: 1, selected: legOf(state.full, 1), stops: null, riding: false });
  },
  setStops(stops: RouteStopsResponse | null) {
    set({ ...state, stops });
  },
  setRiding(riding: boolean) {
    set({ ...state, riding });
  },
  reset() {
    set(EMPTY);
  },
};

export const useBusSession = () =>
  useSyncExternalStore(busSession.subscribe, busSession.getState, busSession.getState);
