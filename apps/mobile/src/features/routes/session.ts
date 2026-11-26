import type { RouteLevel, WalkRoute, WalkRouteResponse } from '@modu/contracts';
import { useSyncExternalStore } from 'react';
import type { Point } from '../map/geo.ts';

export interface RouteSession {
  response: WalkRouteResponse | null;
  selectedRank: number;
  destination: Point | null;
  transitWalk?: {
    route: WalkRoute;
    destination: Point & { name: string };
    level: RouteLevel;
    leg: 'access' | 'egress';
  };
}

const EMPTY_SESSION: RouteSession = { response: null, selectedRank: 1, destination: null };
let state = EMPTY_SESSION;
const listeners = new Set<() => void>();
const set = (next: RouteSession) => {
  state = next;
  for (const l of listeners) l();
};

export const routeSession = {
  getState: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  setResponse(response: WalkRouteResponse, destination: Point) {
    set({ response, selectedRank: 1, destination });
  },
  setTransitWalk(transitWalk: NonNullable<RouteSession['transitWalk']>) {
    set({ ...state, transitWalk });
  },
  select(rank: number) {
    if (state.response?.routes.some((r) => r.rank === rank)) set({ ...state, selectedRank: rank });
  },
  selected() {
    return state.response?.routes.find((r) => r.rank === state.selectedRank) ?? null;
  },
  reset() {
    set(EMPTY_SESSION);
  },
};

export const useRouteSession = () =>
  useSyncExternalStore(routeSession.subscribe, routeSession.getState, routeSession.getState);
