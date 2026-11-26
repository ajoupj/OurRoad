import { t } from '@modu/copy';
import { colorAt } from '@modu/ui';
import type { MapMarker } from '@modu/ui/map';
import type { VehicleMotionPosition } from './vehicle-motion.ts';

export type MapVehicle = {
  marker: MapMarker;
  routeNumber: string;
  direction: string | null;
  lowFloor: boolean | null;
  estimated: boolean;
  observedAt: string;
};

export function mapVehicle(
  id: string,
  routeNumber: string,
  vehicle: VehicleMotionPosition,
): MapVehicle {
  return {
    marker: {
      id,
      kind: 'BUS',
      liveBus: { routeNumber, color: colorAt('brand.route'), estimated: vehicle.estimated },
      position: { lat: vehicle.lat, lng: vehicle.lng },
      label: t(vehicle.estimated ? 'bus.vehicles.marker_estimated' : 'bus.vehicles.marker', {
        route: routeNumber,
      }),
      interactive: true,
    },
    routeNumber,
    direction: vehicle.direction,
    lowFloor: vehicle.low_floor,
    estimated: vehicle.estimated,
    observedAt: vehicle.observed_at,
  };
}
