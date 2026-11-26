import type { RouteStopsResponse } from '@modu/contracts';
import { approachScene } from '../src/features/bus/scene.ts';

const stops = [1, 2, 3].map((seq) => ({
  seq,
  station_id: `stop-${seq}`,
  name: `정류장 ${seq}`,
  lat: 35.18,
  lng: 128.11 + seq * 0.001,
  turn_point: false,
}));

test.each([
  { routeId: '20000001', showVehicle: false },
  { routeId: 'JJB123', showVehicle: true },
  { routeId: 'JJB-local-120-1', showVehicle: true },
])(
  'keeps the boarding route and gates the approaching-vehicle marker for $routeId',
  ({ routeId, showVehicle }) => {
    const routeStops: RouteStopsResponse = {
      route_id: routeId,
      route_no: '120',
      reference_synced_at: '2026-11-25T00:00:00Z',
      stops,
      shape: null,
    };
    const { scene } = approachScene({
      stops: routeStops,
      boardSeq: 2,
      alightSeq: 3,
      routeNo: routeStops.route_no,
      arrivals: [
        {
          order: 1,
          predict_min: 2,
          remaining_stops: 1,
          plate_no: null,
          low_floor: null,
          stable: true,
        },
      ],
      me: null,
    });

    expect(scene.routes.map(({ id }) => id)).toEqual(showVehicle ? ['coming', 'ride'] : ['ride']);
    expect(scene.markers.map(({ id }) => id)).toEqual(
      showVehicle ? ['board', 'alight', 'bus-1'] : ['board', 'alight'],
    );
  },
);
