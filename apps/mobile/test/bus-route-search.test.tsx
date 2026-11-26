import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type * as ReactNative from 'react-native';
import { BusRouteSearch } from '../src/features/bus/BusRouteSearch.tsx';
import { fetchRouteStops, searchNearbyBusRoutes } from '../src/features/bus/api.ts';
import { busRouteNumberQuery } from '../src/features/bus/serving-routes.ts';
import { searchPlaces } from '../src/features/search/places.ts';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('../src/api/client.ts', () => ({ ApiError: Error }));
jest.mock('../src/features/bus/api.ts', () => ({
  searchNearbyBusRoutes: jest.fn(async () => ({ items: [] })),
  fetchRouteStops: jest.fn(),
}));
jest.mock('../src/features/bus/RouteVehicleMap.tsx', () => ({
  RouteVehicleMap: () => {
    const { View } = jest.requireActual<typeof ReactNative>('react-native');
    return <View testID="route-vehicle-map" />;
  },
}));
jest.mock('../src/features/offline/fallback.ts', () => ({ isOffline: async () => false }));
jest.mock('../src/features/search/places.ts', () => ({
  searchPlaces: jest.fn(),
  SEARCH_DEBOUNCE_MS: 0,
}));

test.each([
  ['M5422 버스', 'M5422'],
  ['버스 13-1 번', '13-1'],
  ['ｎ１３번 버스', 'N13'],
  ['버스１２－１번', '12-1'],
  ['수원역 1번 출구', undefined],
  ['1호선', undefined],
])('recognizes a route number only in a complete bus query: %s', (query, routeNumber) => {
  expect(busRouteNumberQuery(query)).toBe(routeNumber);
});

test('sends only the route number for a search with a trailing bus label', async () => {
  const center = { lat: 37.266, lng: 127 };
  await render(<BusRouteSearch center={center} query="M5422 버스" />);

  await waitFor(() => {
    expect(searchNearbyBusRoutes).toHaveBeenCalledWith(center, 'M5422', expect.any(AbortSignal));
  });
  expect(searchPlaces).not.toHaveBeenCalled();
});

test.each([
  { id: 'JJB-local-120-1', live: true, center: { lat: 35.18, lng: 128.11 } },
  { id: '200000085', live: false, center: { lat: 37.266, lng: 127 } },
])('shows vehicle positions only for Jinju route IDs ($id)', async ({ id, live, center }) => {
  jest.mocked(searchNearbyBusRoutes).mockResolvedValueOnce({
    items: [{ id, number: '120', type: null, start: null, end: null, nearestStop: null }],
  });
  jest.mocked(fetchRouteStops).mockResolvedValueOnce({
    route_id: id,
    route_no: '120',
    reference_synced_at: '2026-11-25T00:00:00Z',
    shape: null,
    stops: [{ station_id: 'station-1', seq: 1, name: '검증 정류장', ...center, turn_point: false }],
  });

  const result = await render(<BusRouteSearch center={center} query="120" />);
  await fireEvent.press(await result.findByTestId(`map-bus-route-${id}`));

  expect(await result.findByText('검증 정류장')).toBeOnTheScreen();
  const vehicleMap = result.queryByTestId('route-vehicle-map');
  if (live) expect(vehicleMap).toBeOnTheScreen();
  else expect(vehicleMap).toBeNull();
});
