import type { RouteVehiclePositionsResponse } from '@modu/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { fetchRouteVehiclePositions } from './api.ts';

const UNAVAILABLE: RouteVehiclePositionsResponse = {
  status: 'unavailable',
  fetched_at: null,
  poll_after_s: 60,
  vehicles: [],
};

type RouteVehicleRequest = { id: string; number?: string };
type Snapshots = Partial<Record<string, RouteVehiclePositionsResponse>>;
const EMPTY_SNAPSHOTS: Snapshots = {};

function isForeground() {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

function subscribeForeground(listener: () => void) {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}

export function useRouteVehiclePositions(
  routes: readonly RouteVehicleRequest[],
  scope: string | null,
) {
  const foreground = useSyncExternalStore(subscribeForeground, isForeground, isForeground);
  const key = foreground && scope && routes.length ? JSON.stringify([scope, routes]) : null;
  const [request, setRequest] = useState({ key, routes });
  if (request.key !== key) setRequest({ key, routes });
  const [loaded, setLoaded] = useState<{ request: typeof request; snapshots: Snapshots }>();

  useEffect(() => {
    if (request.key === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const poll = async (route: RouteVehicleRequest) => {
      const response = await fetchRouteVehiclePositions(route.id, signal, route.number).catch(
        () => UNAVAILABLE,
      );
      if (signal.aborted) return;
      setLoaded((current) => ({
        request,
        snapshots: {
          ...(current?.request === request ? current.snapshots : EMPTY_SNAPSHOTS),
          [route.id]: response,
        },
      }));
      timers.set(
        route.id,
        setTimeout(() => void poll(route), response.poll_after_s * 1000),
      );
    };

    for (const route of request.routes) void poll(route);
    return () => {
      controller.abort();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [request]);

  const active = key !== null;
  const snapshots = active && loaded?.request === request ? loaded.snapshots : EMPTY_SNAPSHOTS;
  return { active, snapshots };
}
