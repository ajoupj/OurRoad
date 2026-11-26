import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import type * as React from 'react';
import { AppState, Linking, PermissionsAndroid, Platform, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import BusHome from '../app/(tabs)/bus.tsx';
import MapHome from '../app/(tabs)/map/index.tsx';
import { useNearbyArrivals } from '../src/features/bus/useNearbyArrivals.ts';
import {
  getAndroidGpsPosition,
  getAndroidNetworkPosition,
  resolveAndroidLocationAccuracy,
} from '../src/features/map/android-framework-position';
import { MapView } from '../src/features/map/MapView.tsx';
import { rememberRouteOrigin } from '../src/features/routes/request.ts';
import { watchPosition } from '../src/platform/geo-watch';
import { announce } from '../src/platform/a11y.ts';

jest.mock('../src/platform/geo-watch', () => ({ watchPosition: jest.fn() }));

jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Balanced: 3 },
  getForegroundPermissionsAsync: async () => ({
    status: 'granted',
    android: { accuracy: 'coarse' },
  }),
  getProviderStatusAsync: async () => ({ locationServicesEnabled: true }),
  getCurrentPositionAsync: async () => {
    throw new Error('No current position');
  },
  getLastKnownPositionAsync: jest.fn(),
}));
jest.mock('../src/features/map/android-framework-position', () => ({
  getAndroidFrameworkPosition: async () => null,
  getAndroidGpsPosition: jest.fn(),
  getAndroidNetworkPosition: jest.fn(async () => null),
  resolveAndroidLocationAccuracy: jest.fn(async () => 'ready'),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect(effect: () => void | (() => void)) {
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: jest.fn(() => null) }));
jest.mock('../src/features/bus/useNearbyArrivals.ts', () => {
  const board = { stops: [], arrivals: [], vehicleRouteArrivals: [] };
  return { useNearbyArrivals: jest.fn(() => board) };
});
jest.mock('../src/features/bus/useStationVehicleMarkers.ts', () => ({
  useStationVehicleMarkers: () => [],
}));
jest.mock('../src/features/routes/request.ts', () => ({ rememberRouteOrigin: jest.fn() }));
jest.mock('../src/features/settings/index.ts', () => ({
  useSettings: () => ({ settings: null }),
  wheelchairMode: () => false,
}));
jest.mock('../src/platform/a11y.ts', () => ({
  announce: jest.fn(),
  isScreenReaderEnabled: async () => false,
}));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token', favoritesIndex: 'fav.index' },
}));

const tabs = [
  { tab: 'map', Screen: MapHome, locate: 'home-locate', route: 'home-route' },
  { tab: 'transit', Screen: BusHome, locate: 'bus-home-locate', route: 'bus-find' },
];
const point = { lat: 35.18, lng: 128.11 };
const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 840 },
  insets: { left: 0, right: 0, top: 20, bottom: 20 },
};
let now = Date.now();
const initialAppState = AppState.currentState;
beforeEach(() => {
  // Each case represents a separate visit, after any preceding in-memory fix has expired.
  now += 60 * 60 * 1_000;
  jest.spyOn(Date, 'now').mockReturnValue(now);
  jest.replaceProperty(Platform, 'OS', 'android');
  jest
    .spyOn(PermissionsAndroid, 'check')
    .mockImplementation(
      async (name) => name === PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
    );
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
  jest.mocked(watchPosition).mockRejectedValue(new Error('Location watch unavailable'));
});
afterEach(() => {
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each(tabs)(
  'shows the age of a map-only historical position on $tab and keeps it out of navigation',
  async ({ Screen, locate, route, tab }) => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue({
      coords: {
        latitude: point.lat,
        longitude: point.lng,
        accuracy: 1800,
        altitude: null,
        altitudeAccuracy: null,
        speed: null,
        heading: null,
      },
      timestamp: now - 4 * 60_000,
    });
    const screen = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <Screen />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByTestId(locate));
    expect(await screen.findByText(/4분 전 확인한 대략적인 위치예요.*1.8km/)).toBeTruthy();
    const currentMap = () => jest.mocked(MapView).mock.lastCall?.[0];
    await waitFor(() => expect(currentMap()?.center).toMatchObject(point));
    expect(currentMap()?.scene?.markers).toContainEqual(
      expect.objectContaining({
        kind: 'POINT',
        label: '마지막으로 확인한 대략적인 위치',
        position: point,
      }),
    );
    expect(currentMap()?.scene?.markers.some((marker) => marker.kind === 'ME')).toBe(false);
    if (tab === 'transit') {
      expect(jest.mocked(useNearbyArrivals).mock.lastCall?.[0].center).toBeUndefined();
      expect(useNearbyArrivals).not.toHaveBeenCalledWith(
        expect.objectContaining({ center: point }),
      );
    }
    await fireEvent.press(screen.getByTestId(route));
    expect(rememberRouteOrigin).not.toHaveBeenCalled();
    expect(getAndroidGpsPosition).not.toHaveBeenCalled();
  },
);

test.each(tabs)(
  'offers the application permission settings when coarse-only location fails on $tab',
  async ({ Screen, locate }) => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const screen = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <Screen />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByTestId(locate));
    await fireEvent.press(await screen.findByRole('button', { name: '정확한 위치 사용 설정' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(getAndroidGpsPosition).not.toHaveBeenCalled();
  },
);

test.each(tabs)(
  'centers $tab on the new coarse network position when it arrives after 25 seconds',
  async ({ Screen }) => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
    const fresh = { lat: 35.2, lng: 128.12 };
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue({
      coords: {
        latitude: point.lat,
        longitude: point.lng,
        accuracy: 1800,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: now - 240_000,
    });
    const network = jest.mocked(getAndroidNetworkPosition);
    network.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                coordinates: { latitude: fresh.lat, longitude: fresh.lng },
                horizontalAccuracy: 1200,
                timestamp: Date.now(),
              }),
            25_000,
          ),
        ),
    );
    try {
      const screen = await render(
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <Screen />
        </SafeAreaProvider>,
      );
      const currentMap = () => jest.mocked(MapView).mock.lastCall?.[0];
      await act(() => jest.advanceTimersByTimeAsync(16_000));
      expect(currentMap()?.center).toMatchObject(point);
      expect(screen.getByText(/4분 전 확인한 대략적인 위치예요.*1.8km/)).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(9_001));
      expect(currentMap()?.center).toMatchObject(fresh);
      expect(currentMap()?.scene?.markers).toContainEqual(
        expect.objectContaining({ kind: 'POINT', label: '대략적인 내 위치', position: fresh }),
      );
      expect(currentMap()?.scene?.markers.some((marker) => marker.id === 'last-location')).toBe(
        false,
      );
      expect(getAndroidGpsPosition).not.toHaveBeenCalled();
      await screen.unmount();
    } finally {
      network.mockResolvedValue(null);
      jest.useRealTimers();
    }
  },
);

test.each(tabs.flatMap((tab) => [false, true].map((pressed) => ({ ...tab, pressed }))))(
  'continues watching $tab after a cold start longer than a minute (location button pressed: $pressed) and removes the watch on exit',
  async ({ Screen, pressed, locate }) => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(true);
    const remove = jest.fn();
    const watch = jest.mocked(watchPosition).mockResolvedValue({ remove });
    try {
      const screen = await render(
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <Screen />
        </SafeAreaProvider>,
      );
      const currentMap = () => jest.mocked(MapView).mock.lastCall?.[0];
      const me = () => currentMap()?.scene?.markers.find((marker) => marker.kind === 'ME');
      if (pressed) {
        await act(() => currentMap()?.onDragStart?.());
        await act(() => currentMap()?.onDragEnd?.({ lat: 37.265, lng: 127.001 }));
        await fireEvent.press(screen.getByTestId(locate));
      }
      await act(() => jest.advanceTimersByTimeAsync(65_001));
      expect(watch).toHaveBeenCalledTimes(1);
      expect(remove).not.toHaveBeenCalled();
      expect(me()).toBeUndefined();
      const emit = (lat: number, age = 0) =>
        watch.mock.lastCall![1]({
          timestamp: Date.now() - age,
          coords: {
            latitude: lat,
            longitude: point.lng,
            accuracy: 5,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
          },
        });
      await act(() => emit(point.lat, 65_000));
      expect(me()).toBeUndefined();
      await act(() => emit(point.lat));
      expect(currentMap()?.center).toMatchObject(point);
      expect(me()?.position).toEqual(point);
      await act(() => jest.advanceTimersByTimeAsync(2_001));
      await act(() => emit(point.lat + 0.00005));
      expect(me()?.position).toEqual({ lat: point.lat + 0.00005, lng: point.lng });
      await screen.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  },
);

test.each(
  tabs.flatMap((tab) => [false, true].map((accuracySettings) => ({ ...tab, accuracySettings }))),
)(
  'restarts an unresponsive $tab watch only when the user retries after timeout (through accuracy settings: $accuracySettings)',
  async ({ Screen, locate, accuracySettings }) => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(true);
    const stop = jest.fn();
    const watch = jest.mocked(watchPosition).mockResolvedValue({ remove: stop });
    try {
      const screen = await render(
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <Screen />
        </SafeAreaProvider>,
      );
      await act(() => jest.advanceTimersByTimeAsync(65_001));
      expect(watch).toHaveBeenCalledTimes(1);
      expect(stop).not.toHaveBeenCalled();

      expect(resolveAndroidLocationAccuracy).not.toHaveBeenCalled();
      const control = accuracySettings
        ? screen.getByRole('button', { name: '위치 정확도 확인' })
        : screen.getByTestId(locate);
      await fireEvent.press(control);
      expect(resolveAndroidLocationAccuracy).toHaveBeenCalledTimes(accuracySettings ? 1 : 0);
      await act(() => jest.advanceTimersByTimeAsync(1));
      expect(watch).toHaveBeenCalledTimes(2);
      expect(stop).toHaveBeenCalledTimes(1);
      await act(() =>
        watch.mock.lastCall![1]({
          coords: {
            latitude: point.lat,
            longitude: point.lng,
            accuracy: 10,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
          },
          timestamp: Date.now(),
        }),
      );

      const map = jest.mocked(MapView).mock.lastCall?.[0];
      expect(map?.scene?.markers).toContainEqual(
        expect.objectContaining({ kind: 'ME', position: point }),
      );
      await screen.unmount();
    } finally {
      jest.useRealTimers();
    }
  },
);

test.each(tabs)(
  'reopens the position watcher when $tab returns to the foreground',
  async ({ Screen }) => {
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(true);
    const changes = new Set<(state: AppStateStatus) => void>();
    AppState.currentState = 'active';
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, listener) => {
      const onChange = listener as (state: AppStateStatus) => void;
      if (type === 'change') changes.add(onChange);
      return { remove: () => changes.delete(onChange) };
    });
    const removeFirst = jest.fn();
    const removeSecond = jest.fn();
    const watch = jest
      .mocked(watchPosition)
      .mockResolvedValueOnce({ remove: removeFirst })
      .mockResolvedValueOnce({ remove: removeSecond });
    const screen = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <Screen />
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
    const changeState = (state: AppStateStatus) => {
      AppState.currentState = state;
      for (const listener of changes) listener(state);
    };
    await act(() => changeState('background'));
    expect(removeFirst).toHaveBeenCalledTimes(1);
    await act(() => changeState('active'));
    await waitFor(() => expect(watch).toHaveBeenCalledTimes(2));
    const measured: Location.LocationObject = {
      timestamp: Date.now(),
      coords: {
        latitude: point.lat,
        longitude: point.lng,
        accuracy: 10,
        heading: null,
        speed: null,
        altitude: null,
        altitudeAccuracy: null,
      },
    };
    const me = () =>
      jest.mocked(MapView).mock.lastCall?.[0].scene?.markers.find((m) => m.kind === 'ME');
    await act(() => watch.mock.calls[0]![1](measured));
    expect(me()).toBeUndefined();
    await act(() => watch.mock.calls[1]![1](measured));
    expect(me()?.position).toEqual(point);
    await screen.unmount();
    expect(removeSecond).toHaveBeenCalledTimes(1);
  },
);

test.each(tabs)(
  'shows the measured 2 km uncertainty with precise permission and switches to the position dot for a 10 m correction on $tab',
  async ({ Screen }) => {
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(true);
    const watch = jest.mocked(watchPosition).mockResolvedValue({ remove: jest.fn() });
    const screen = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <Screen />
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
    const emit = (accuracy: number, timestamp: number, latitude: number) =>
      watch.mock.calls[0]![1]({
        timestamp,
        coords: {
          latitude,
          longitude: point.lng,
          accuracy,
          heading: null,
          altitude: null,
          altitudeAccuracy: null,
          speed: null,
        },
      });
    const marker = () =>
      jest.mocked(MapView).mock.lastCall?.[0].scene?.markers.find((m) => m.id === 'me');
    const clock = Date.now();
    await act(() => emit(2000, clock - 300, point.lat));
    expect(screen.getByText('예상 위치 오차 약 2km')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '정확한 위치 사용 설정' })).toBeNull();
    expect(marker()).toMatchObject({ kind: 'POINT', label: '대략적인 내 위치' });
    await act(() => emit(2110, clock, point.lat));
    const announcements = jest.mocked(announce).mock.calls.map(([words]) => words);
    expect(announcements.filter((words) => words.includes('킬로미터'))).toHaveLength(1);
    await act(() => emit(10, clock - 500, point.lat + 0.001));
    expect(marker()).toMatchObject({ kind: 'ME', position: { lat: point.lat + 0.001 } });
    expect(screen.queryByText(/예상 위치 오차/)).toBeNull();
    await screen.unmount();
  },
);

test.each(tabs)(
  'offers precise location settings only for an actual coarse grant even when a measurement succeeded on $tab',
  async ({ Screen }) => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const watch = jest.mocked(watchPosition).mockResolvedValue({ remove: jest.fn() });
    const screen = await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <Screen />
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
    await act(() =>
      watch.mock.calls[0]![1]({
        timestamp: Date.now(),
        coords: {
          latitude: point.lat,
          longitude: point.lng,
          accuracy: 2_000,
          heading: null,
          speed: null,
          altitude: null,
          altitudeAccuracy: null,
        },
      }),
    );
    expect(screen.getByText(/2km.*대략적인 위치만 허용됨/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '정확한 위치 사용 설정' }));
    expect(open).toHaveBeenCalledTimes(1);
    await screen.unmount();
  },
);
