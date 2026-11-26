import { render } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NearbyList from '../app/(tabs)/map/list.tsx';
import { fetchNearbyBusBoard } from '../src/features/bus/nearby-stops.ts';
import { useHere } from '../src/features/map/here.ts';
import { MapSearchScreen } from '../src/features/map/MapSearchScreen.tsx';
import { MapView } from '../src/features/map/MapView.tsx';

jest.mock('expo-router', () => ({
  router: {},
  useIsFocused: () => true,
  useLocalSearchParams: jest.fn(),
  useFocusEffect: jest.fn(),
}));
jest.mock('../src/features/map/here.ts', () => ({
  useHere: jest.fn(),
  useLocationSettingsRetry: () => undefined,
  locationRequestStatus: () => 'idle',
  locationProblemMessageKey: () => undefined,
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: jest.fn(() => null) }));
jest.mock('../src/features/bus/nearby-stops.ts', () => ({
  fetchNearbyBusBoard: jest.fn(async () => ({ items: [] })),
}));
jest.mock('../src/features/routes/request.ts', () => ({ rememberRouteOrigin: jest.fn() }));
jest.mock('../src/features/offline/walking-source.ts', () => ({}));
jest.mock('../src/features/settings/index.ts', () => ({ useSettings: () => ({ settings: null }) }));
jest.mock('../src/features/search/stores.ts', () => ({
  ...jest.requireActual('../src/features/search/stores.ts'),
  useFavorites: () => ({ items: [] }),
}));
jest.mock('../src/platform/a11y.ts', () => ({ announce: jest.fn() }));
jest.mock('../src/platform/place-voice.ts', () => ({ startPlaceVoice: jest.fn() }));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));

const point = { lat: 35.18, lng: 128.11 };
const measured = { kind: 'ok' as const, ...point, at: Date.now(), accuracyM: 8 };
const wrap = (child: React.ReactNode) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 840 },
      insets: { left: 0, top: 0, right: 0, bottom: 0 },
    }}
  >
    {child}
  </SafeAreaProvider>
);

afterEach(() => jest.clearAllMocks());

test('search follows a precise update after an approximate fix while preserving the entered map center', async () => {
  const entered = { lat: 37.1, lng: 127.1 };
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ centerLat: String(entered.lat), centerLng: String(entered.lng) });
  jest
    .mocked(useHere)
    .mockReturnValue({ ...measured, accuracyM: 3_000, approximatePermission: true });
  const screen = await render(wrap(<MapSearchScreen />));
  const map = () => jest.mocked(MapView).mock.lastCall![0];
  expect(useHere).toHaveBeenLastCalledWith(0, true, true, false);
  expect(map().center).toEqual(entered);
  expect(map().scene?.markers).toContainEqual(expect.objectContaining({ id: 'me', kind: 'POINT' }));
  jest.mocked(useHere).mockReturnValue(measured);
  await screen.rerender(wrap(<MapSearchScreen />));
  expect(map().center).toEqual(entered);
  expect(map().scene?.markers).toContainEqual(expect.objectContaining({ id: 'me', kind: 'ME' }));
});

test.each([null, 3_000])(
  'nearby never substitutes Suwon bus stops for a fix with %s accuracy',
  async (accuracyM) => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ filter: 'stops' });
    jest.mocked(useHere).mockReturnValue({ ...measured, accuracyM });
    const screen = await render(wrap(<NearbyList />));
    expect(fetchNearbyBusBoard).not.toHaveBeenCalled();
    if (accuracyM === null) expect(screen.getByText('위치 오차를 확인할 수 없어요')).toBeTruthy();
    jest.mocked(useHere).mockReturnValue(measured);
    await screen.rerender(wrap(<NearbyList />));
    expect(fetchNearbyBusBoard).toHaveBeenLastCalledWith(expect.objectContaining(point));
  },
);
