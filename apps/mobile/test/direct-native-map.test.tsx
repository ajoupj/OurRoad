import { DEFAULT_NAV_POLICY } from '@modu/nav-core';
import { fetchFacilities } from '../src/features/facilities/session.ts';
import { fetchEnvMeta, fetchNearbyFacilities } from '../src/features/map/api.ts';
import { loadNavPolicy } from '../src/features/navigate/policy.ts';
import { reverseGeocode, searchPlaces } from '../src/features/search/places.ts';

jest.mock('../src/api/runtime.ts', () => ({
  ...jest.requireActual('../src/api/runtime.ts'),
  usesDirectNativeApi: true,
}));

jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));

jest.mock('../src/features/offline/walking-source.ts', () => ({
  loadOfflineWalkingGraph: async () => ({ contains: () => true }),
}));

afterEach(() => jest.restoreAllMocks());

test('uses bundled place search and labels on a serverless native app', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('unexpected request'));
  const matches = await searchPlaces('수원역');
  expect(matches.offline).toBe(true);
  expect(matches.items.some((item) => item.name.includes('수원역'))).toBe(true);
  const jinjuMatches = await searchPlaces('진주시청');
  expect(jinjuMatches.items.some((item) => item.name === '진주시청')).toBe(true);
  const point = matches.items[0]!;
  await expect(reverseGeocode({ lat: point.lat, lng: point.lng })).resolves.toMatchObject({
    in_service_area: true,
    address: '',
  });
  const stopped = new AbortController();
  stopped.abort();
  await expect(searchPlaces('수원역', undefined, undefined, stopped.signal)).rejects.toMatchObject({
    slug: 'aborted',
  });
  expect(fetcher).not.toHaveBeenCalled();
});

test('uses local facilities and the bundled navigation policy without a server', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('unexpected request'));
  await expect(
    fetchNearbyFacilities({
      center: { type: 'Point', coordinates: [127.064502, 37.282271] },
      radius_m: 400,
      interests: ['TOILET'],
      constraints: [],
      level: 'GENERAL',
    }),
  ).resolves.toMatchObject({
    radius_m: 400,
    items: expect.arrayContaining([expect.objectContaining({ name: '공중화장실' })]),
  });
  await expect(
    fetchFacilities({
      route: {
        geometry: {
          type: 'LineString',
          coordinates: [
            [127, 37.266],
            [127.001, 37.267],
          ],
        },
      },
      interests: ['TOILET'],
      constraints: [],
      level: 'GENERAL',
    }),
  ).resolves.toMatchObject({ items: expect.any(Array) });
  await expect(loadNavPolicy()).resolves.toEqual({ policy: DEFAULT_NAV_POLICY, version: null });
  await expect(fetchEnvMeta()).rejects.toMatchObject({ slug: 'direct-api-unavailable' });
  expect(fetcher).not.toHaveBeenCalled();
});
