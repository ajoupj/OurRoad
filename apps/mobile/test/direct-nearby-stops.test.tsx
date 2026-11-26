import { fetchDirectNearbyStops, fetchDirectStationArrivals } from '../src/api/direct-transit.ts';
import { fetchNearbyBusBoard } from '../src/features/bus/nearby-stops.ts';

jest.mock('expo-constants', () => ({ expoConfig: { extra: {} } }));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
}));
jest.mock('../src/api/runtime.ts', () => ({ usesDirectNativeApi: true }));
jest.mock('../src/features/bus/direct-plans.ts', () => ({ calculateDirectBusPlans: jest.fn() }));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(), set: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));

test.each([
  { center: { lat: 35.16421, lng: 128.16031 }, stationId: 'TAGO-38030-JJB381101003' },
  { center: { lat: 37.3176, lng: 127.0169 }, stationId: '200000001' },
])(
  'shows saved stops when the provider for $stationId is missing',
  async ({ center, stationId }) => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected request'));
    try {
      const unconfigured = { status: 404, slug: 'direct-transit-unconfigured' };
      await expect(fetchDirectNearbyStops(center, 300)).rejects.toMatchObject(unconfigured);
      await expect(fetchNearbyBusBoard(center)).resolves.toMatchObject({
        offline: true,
        items: expect.arrayContaining([expect.objectContaining({ station_id: stationId })]),
      });
      await expect(fetchDirectStationArrivals(stationId)).rejects.toMatchObject(unconfigured);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      fetcher.mockRestore();
    }
  },
);
