import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import type * as React from 'react';
import { AppState, Linking, Platform, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import MapHome from '../app/(tabs)/map/index.tsx';
import { MapView } from '../src/features/map/MapView.tsx';
import { selectMapPlace } from '../src/features/map/viewport.ts';

jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  PermissionStatus: { DENIED: 'denied', GRANTED: 'granted' },
  getForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect(effect: () => void | (() => void)) {
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: jest.fn(() => null) }));
jest.mock('../src/features/routes/request.ts', () => ({ rememberRouteOrigin: jest.fn() }));
jest.mock('../src/features/settings/index.ts', () => ({ useSettings: () => ({ settings: null }) }));
jest.mock('../src/platform/a11y.ts', () => ({
  announce: jest.fn(),
  isScreenReaderEnabled: jest.fn(async () => false),
}));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token', favoritesIndex: 'fav.index' },
}));

const searchPlace = { name: '진주시청', lat: 35.18, lng: 128.11 };
const newerPlace = { name: '수원시청', lat: 37.26, lng: 127.03 };
const freshPoint = { lat: 37.15, lng: 127.06 };

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each([
  { description: 'clears the search open when settings returned', selectNewPlace: false },
  { description: 'preserves a newer search performed before the fix', selectNewPlace: true },
])('Android settings resume $description', async ({ selectNewPlace }) => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  let onStateChange: ((status: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    onStateChange = listener;
    return { remove: jest.fn() };
  });
  jest
    .mocked(Location.getForegroundPermissionsAsync)
    .mockResolvedValueOnce({
      status: Location.PermissionStatus.DENIED,
      granted: false,
      canAskAgain: false,
      expires: 'never',
    })
    .mockResolvedValueOnce({
      status: Location.PermissionStatus.GRANTED,
      granted: true,
      canAskAgain: true,
      expires: 'never',
    });
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
  let reportFix!: (position: Location.LocationObject) => void;
  const position = new Promise<Location.LocationObject>((resolve) => {
    reportFix = resolve;
  });
  jest.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(position);

  selectMapPlace(searchPlace);
  const screen = await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 840 },
        insets: { left: 0, top: 20, right: 0, bottom: 20 },
      }}
    >
      <MapHome />
    </SafeAreaProvider>,
  );
  const mapProps = () => jest.mocked(MapView).mock.lastCall?.[0];
  expect(mapProps()?.center).toMatchObject(searchPlace);
  await fireEvent.press(await screen.findByTestId('map-open-settings'));
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();

  await act(() => {
    onStateChange?.('background');
    onStateChange?.('active');
  });
  await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1));
  if (selectNewPlace) await act(() => selectMapPlace(newerPlace));
  await act(() => {
    reportFix({
      coords: {
        latitude: freshPoint.lat,
        longitude: freshPoint.lng,
        accuracy: 20,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    });
  });

  await waitFor(() =>
    expect(mapProps()?.scene?.markers).toContainEqual(
      expect.objectContaining({ kind: 'ME', position: freshPoint }),
    ),
  );
  expect(mapProps()?.center).toMatchObject(selectNewPlace ? newerPlace : freshPoint);
  expect(Location.getForegroundPermissionsAsync).toHaveBeenCalledTimes(2);
});

test('Android locate stays available during the startup lookup and centers above the sheet', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
  });
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
  let finishStartup!: (pos: Location.LocationObject) => void;
  jest.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(
    new Promise((resolve) => {
      finishStartup = resolve;
    }),
  );
  const currentPosition = {
    coords: {
      latitude: freshPoint.lat,
      longitude: freshPoint.lng,
      accuracy: 20,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  };
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(currentPosition);

  selectMapPlace(searchPlace);
  const screen = await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 840 },
        insets: { left: 0, right: 0, top: 20, bottom: 20 },
      }}
    >
      <MapHome />
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByTestId('home-locate'));
  await act(() => finishStartup(currentPosition));

  await waitFor(() =>
    expect(jest.mocked(MapView).mock.lastCall?.[0]).toMatchObject({
      center: freshPoint,
      centerInVisibleArea: true,
    }),
  );
});

test('a failed Android location refresh leaves the camera in place after a successful fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({
    status: Location.PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
  });
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({
    coords: {
      latitude: freshPoint.lat,
      longitude: freshPoint.lng,
      accuracy: 15,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  });
  selectMapPlace(searchPlace);
  const screen = await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 840 },
        insets: { left: 0, right: 0, top: 20, bottom: 20 },
      }}
    >
      <MapHome />
    </SafeAreaProvider>,
  );
  const props = () => jest.mocked(MapView).mock.lastCall?.[0];
  await fireEvent.press(screen.getByTestId('home-locate'));
  await waitFor(() => expect(props()?.center).toMatchObject(freshPoint));
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
  await fireEvent.press(screen.getByTestId('home-locate'));
  await waitFor(() => expect(props()?.center).toBeUndefined());
  expect(props()?.preserveCamera).toBe(true);
  expect(props()?.scene?.markers.some((marker) => marker.kind === 'ME')).toBe(false);
});
