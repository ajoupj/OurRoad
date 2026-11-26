import type { BusRouteHit, RouteStopsResponse } from '@modu/contracts';
import { render } from '@testing-library/react-native';
import { RouteVehicleMap } from '../src/features/bus/RouteVehicleMap.tsx';
import { useRouteVehiclePositions } from '../src/features/bus/useRouteVehiclePositions.ts';
import { MapView } from '../src/features/map/MapView.tsx';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: jest.fn(() => null) }));
jest.mock('../src/features/bus/useRouteVehiclePositions.ts', () => ({
  useRouteVehiclePositions: jest.fn(),
}));

const route: BusRouteHit = {
  id: 'JJB120',
  number: '120',
  type: null,
  start: null,
  end: null,
  nearestStop: null,
};
const first = { lat: 35.18, lng: 128.11 };
const bus = {
  id: 'bus-1',
  ...first,
  estimated: false,
  observed_at: '2026-11-25T00:00:00Z',
  low_floor: true,
  direction: null,
};

test('keeps the same route map and fit across an empty feed, then restores the returning bus', async () => {
  const feed = jest.mocked(useRouteVehiclePositions);
  const map = jest.mocked(MapView);
  const show = (selected: BusRouteHit = route) => (
    <RouteVehicleMap route={selected} routeStops={null} />
  );
  feed.mockReturnValue({ active: true, snapshots: {} });
  const screen = await render(show());
  expect(screen.queryByTestId('bus-live-map')).toBeNull();

  feed.mockReturnValue({
    active: true,
    snapshots: { [route.id]: { status: 'live', vehicles: [bus] } },
  });
  await screen.rerender(show());
  const mapView = screen.getByTestId('bus-live-map');
  const firstFit = map.mock.lastCall?.[0].fit;
  expect(firstFit?.points).toEqual([first]);

  feed.mockReturnValue({
    active: true,
    snapshots: { [route.id]: { status: 'none', vehicles: [] } },
  });
  await screen.rerender(show());
  expect(screen.getByTestId('bus-live-map')).toBe(mapView);
  expect(map.mock.lastCall?.[0].scene?.markers).toEqual([]);
  expect(map.mock.lastCall?.[0].fit).toBe(firstFit);

  const next = { ...bus, lat: 35.181 };
  feed.mockReturnValue({
    active: true,
    snapshots: { [route.id]: { status: 'live', vehicles: [next] } },
  });
  await screen.rerender(show());
  expect(screen.getByTestId('bus-live-map')).toBe(mapView);
  expect(map.mock.lastCall?.[0].fit).toBe(firstFit);
  expect(map.mock.lastCall?.[0].scene?.markers[0]).toMatchObject({
    id: bus.id,
    position: { lat: next.lat, lng: next.lng },
  });

  await screen.rerender(show({ ...route, id: 'JJB130', number: '130' }));
  expect(screen.queryByTestId('bus-live-map')).toBeNull();
});

test.each([true, false])(
  'opens the route map before GPS when route shape is %s',
  async (hasShape) => {
    const stop = { ...first, seq: 1, station_id: 'stop-1', name: '첫 정류장', turn_point: false };
    const second = { lat: 35.181, lng: 128.12 };
    const routeStops: RouteStopsResponse = {
      route_id: route.id,
      route_no: route.number,
      reference_synced_at: '2026-11-25T00:00:00Z',
      stops: [stop],
      shape: hasShape
        ? {
            coordinates: [
              [first.lng, first.lat],
              [second.lng, second.lat],
            ],
            synced_at: '2026-11-25T00:00:00Z',
          }
        : null,
    };
    const feed = jest.mocked(useRouteVehiclePositions);
    const map = jest.mocked(MapView);
    const show = () => <RouteVehicleMap route={route} routeStops={routeStops} />;
    feed.mockReturnValue({ active: true, snapshots: {} });
    const screen = await render(show());
    const mapView = screen.getByTestId('bus-live-map');
    const firstFit = map.mock.lastCall?.[0].fit;
    expect(firstFit?.points).toEqual(hasShape ? [first, second] : [stop]);
    expect(map.mock.lastCall?.[0].scene?.markers).toEqual([]);
    expect(map.mock.lastCall?.[0].scene?.routes).toHaveLength(hasShape ? 1 : 0);

    const later = { ...bus, lat: 35.182, lng: 128.113 };
    feed.mockReturnValue({
      active: true,
      snapshots: { [route.id]: { status: 'live', vehicles: [later] } },
    });
    await screen.rerender(show());
    expect(screen.getByTestId('bus-live-map')).toBe(mapView);
    expect(map.mock.lastCall?.[0].fit).toBe(firstFit);
    expect(map.mock.lastCall?.[0].scene?.markers[0]?.position).toEqual({
      lat: later.lat,
      lng: later.lng,
    });
  },
);
