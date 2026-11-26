import { act, fireEvent, render } from '@testing-library/react-native';
import type * as React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import BusHome from '../app/(tabs)/bus.tsx';
import { useHere, type Here } from '../src/features/map/here.ts';
import { MapView } from '../src/features/map/MapView.tsx';
import { setTransitViewport } from '../src/features/map/viewport.ts';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect(effect: () => void | (() => void)) {
    jest.requireActual<typeof React>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('../src/features/map/MapView.tsx', () => ({ MapView: jest.fn(() => null) }));
jest.mock('../src/features/routes/request.ts', () => ({ rememberRouteOrigin: jest.fn() }));
jest.mock('../src/features/map/here.ts', () => {
  return {
    useHere: jest.fn(),
    useLocationSettingsRetry: () => undefined,
    locationRequestStatus: (here: Here) => (here.kind === 'locating' ? 'locating' : 'idle'),
    locationProblemMessageKey: () => undefined,
  };
});
jest.mock('../src/features/bus/useNearbyArrivals.ts', () => {
  const items: never[] = [];
  return {
    useNearbyArrivals: () => ({
      stops: items,
      stopsStatus: 'ready',
      arrivals: items,
      arrivalsStatus: 'idle',
      vehicleRouteArrivals: items,
    }),
  };
});
jest.mock('../src/features/bus/useStationVehicleMarkers.ts', () => {
  const items: never[] = [];
  return { useStationVehicleMarkers: () => items };
});
jest.mock('../src/features/settings/index.ts', () => ({
  useSettings: () => ({ settings: null }),
  wheelchairMode: () => false,
}));
jest.mock('../src/platform/a11y.ts', () => ({ announce: jest.fn() }));
jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token', favoritesIndex: 'fav.index' },
}));

const panned = { lat: 35.18, lng: 128.1114 };
const gps = { lat: 35.18, lng: 128.11 };
const mapProps = () => jest.mocked(MapView).mock.lastCall![0];
const transitScreen = () => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 840 },
      insets: { left: 0, top: 0, right: 0, bottom: 0 },
    }}
  >
    <BusHome />
  </SafeAreaProvider>
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(useHere).mockReturnValue({ kind: 'locating' });
  setTransitViewport({ center: panned });
});

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

test.each([false, true])(
  'centers on GPS after an old drag and respects a new drag (%s)',
  async (newDrag) => {
    const screen = await render(transitScreen());
    const startKey = mapProps().recenterKey;
    await act(() => mapProps().onDragStart?.());
    await act(() => {
      void fireEvent.press(screen.getByTestId('bus-home-locate'));
    });
    expect(useHere).toHaveBeenLastCalledWith(1, true, true);

    if (newDrag) {
      await act(() => mapProps().onDragStart?.());
      expect(mapProps().preserveCamera).toBe(true);
    }
    await act(() => mapProps().onDragEnd?.(panned));
    jest.mocked(useHere).mockReturnValue({ kind: 'ok', ...gps, at: Date.now(), accuracyM: 10 });
    await screen.rerender(transitScreen());

    expect(mapProps().center).toEqual(newDrag ? panned : gps);
    expect(mapProps().centerInVisibleArea).toBe(!newDrag);
    if (!newDrag) expect(mapProps().recenterKey).not.toBe(startKey);
  },
);

test('centers on the cached fix in the visible map before the GPS update arrives', async () => {
  const screen = await render(transitScreen());
  await act(() => {
    void fireEvent.press(screen.getByTestId('bus-home-locate'));
  });
  const cached = {
    kind: 'ok',
    ...gps,
    at: Date.now() - 10_000,
    accuracyM: 20,
    cached: true,
  } as const;
  jest.mocked(useHere).mockReturnValue({ kind: 'locating', previous: cached, previousAttempt: 1 });
  await screen.rerender(transitScreen());

  expect(mapProps().center).toEqual(gps);
  expect(mapProps().centerInVisibleArea).toBe(true);
  expect(mapProps().overlayInsetBottom).toBeGreaterThan(0);
  expect(screen.getByText('최근에 확인한 위치를 표시했어요.')).toBeTruthy();
  jest.mocked(useHere).mockReturnValue({ ...cached, at: Date.now() });
  await screen.rerender(transitScreen());
});
