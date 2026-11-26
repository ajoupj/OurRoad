import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import type * as React from 'react';
import { Alert, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import BusHome from '../app/(tabs)/bus.tsx';
import MapHome from '../app/(tabs)/map/index.tsx';
import { getAndroidGpsPosition } from '../src/features/map/android-framework-position';

jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Balanced: 3 },
  getForegroundPermissionsAsync: async () => ({ status: 'granted', android: { accuracy: 'fine' } }),
  getProviderStatusAsync: async () => ({ locationServicesEnabled: true }),
  getLastKnownPositionAsync: async () => null,
  getCurrentPositionAsync: jest.fn(),
}));
jest.mock('../src/features/map/android-framework-position', () => ({
  getAndroidGpsPosition: jest.fn(),
  getAndroidFrameworkPosition: async () => null,
  getAndroidForegroundPositionStatus: async () => ({
    foreground: true,
    watches: 1,
    providers: {
      gps: {
        state: 'listening',
        registered: true,
        callbacks: 0,
        emitted: 0,
        stale: 0,
        invalid: 0,
        lastAgeMs: null,
      },
      network: {
        state: 'listening',
        registered: true,
        callbacks: 1,
        emitted: 0,
        stale: 1,
        invalid: 0,
        lastAgeMs: 632000,
      },
    },
  }),
}));
jest.mock('../src/platform/geo-watch', () => ({
  watchPosition: async () => {
    throw Object.assign(new Error(), { code: 'E_WATCH_UNAVAILABLE' });
  },
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect(effect: () => void | (() => void)) {
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: () => null }));
jest.mock('../src/features/bus/useNearbyArrivals.ts', () => ({
  useNearbyArrivals: () => ({ stops: [], arrivals: [], vehicleRouteArrivals: [] }),
}));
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

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each([
  { tab: 'map', Screen: MapHome, buttonId: 'home-locate' },
  { tab: 'transit', Screen: BusHome, buttonId: 'bus-home-locate' },
])(
  'opens the latest Android provider results after pressing Locate on $tab',
  async ({ Screen, buttonId }) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.mocked(Location.getCurrentPositionAsync).mockRejectedValue({
      code: 'ERR_LOCATION_UNAVAILABLE',
      message: 'private device error',
    });
    jest.mocked(getAndroidGpsPosition).mockRejectedValue({ code: 'E_GPS_DISABLED' });
    const screen = await render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 840 },
          insets: { left: 0, right: 0, top: 20, bottom: 20 },
        }}
      >
        <Screen />
      </SafeAreaProvider>,
    );
    jest.mocked(getAndroidGpsPosition).mockRejectedValue({ code: 'E_GPS_TIMEOUT' });
    await fireEvent.press(screen.getByTestId(buttonId));
    expect(
      await screen.findByText('GPS 신호를 기다렸지만 현재 위치를 받지 못했어요.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '위치 조회 상세' }));
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        '위치 조회 상세',
        [
          '위치 권한 · 정확한 위치 허용',
          '기기 위치 설정 · 켜짐',
          '실시간 위치 수신 · 요청 실패 (E_WATCH_UNAVAILABLE)',
          '위성 GPS · 응답 시간 초과 (E_GPS_TIMEOUT)',
          '네트워크 위치 요청 · 좌표 없음',
          'Android 기본 위치 · 좌표 없음',
          'Google 고정확도 위치 · 요청 실패 (ERR_LOCATION_UNAVAILABLE)',
          'Google 균형 모드 위치 · 요청 실패 (ERR_LOCATION_UNAVAILABLE)',
          '',
          '실시간 위치 수신 상태 · 켜짐 · 구독 1개',
          '위성 GPS · 등록됨 · 좌표 수신 0회 · 앱 전송 0회',
          '네트워크 · 등록됨 · 좌표 수신 1회 · 앱 전송 0회',
          '제외한 좌표 · 오래됨 1회 · 잘못된 값 0회',
          '마지막으로 받은 좌표의 경과 시간 · 632초',
        ].join('\n'),
      ),
    );
  },
);
