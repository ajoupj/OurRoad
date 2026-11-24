import type { TransitStationArrival } from '@modu/contracts';
import { t } from '@modu/copy';
import type { MapMarker } from '@modu/ui/map';
import { useMemo } from 'react';
import { lowFloorEta } from './arrival-estimate.ts';
import { useRouteVehiclePositions } from './useRouteVehiclePositions.ts';

const ROUTE_LIMIT = 3;
const EMPTY_MARKERS: MapMarker[] = [];

export function useStationVehicleMarkers({
  stationId,
  active,
  arrivals,
  lowFloorOnly,
}: {
  stationId: string | null | undefined;
  active: boolean;
  arrivals: readonly TransitStationArrival[];
  lowFloorOnly: boolean;
}): MapMarker[] {
  const routes = useMemo(() => {
    const picked = new Map<string, { id: string; number: string }>();
    for (const arrival of arrivals) {
      if (
        !arrival.route_id.startsWith('JJB') ||
        (lowFloorOnly && lowFloorEta(arrival) === null) ||
        picked.has(arrival.route_id)
      )
        continue;
      picked.set(arrival.route_id, { id: arrival.route_id, number: arrival.route_no });
      if (picked.size === ROUTE_LIMIT) break;
    }
    return [...picked.values()].sort((a, b) => a.id.localeCompare(b.id));
  }, [arrivals, lowFloorOnly]);

  const { snapshots } = useRouteVehiclePositions(routes, active ? (stationId ?? null) : null);
  return useMemo(() => {
    const markers: MapMarker[] = [];
    for (const route of routes) {
      const snapshot = snapshots[route.id];
      if (snapshot?.status !== 'live') continue;
      for (const vehicle of snapshot.vehicles) {
        if (lowFloorOnly && vehicle.low_floor !== true) continue;
        markers.push({
          id: `live-bus-${route.id}-${vehicle.id}`,
          kind: 'BUS',
          liveBus: {},
          position: { lat: vehicle.lat, lng: vehicle.lng },
          label: t('bus.vehicles.marker', { route: route.number }),
        });
      }
    }
    return markers.length ? markers : EMPTY_MARKERS;
  }, [routes, snapshots, lowFloorOnly]);
}
