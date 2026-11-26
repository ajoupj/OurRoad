import { t } from '@modu/copy';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as ReactModule from 'react';
import type { EffectCallback, PropsWithChildren } from 'react';
import { Platform, type View as NativeView } from 'react-native';
import BusNumberRecognition from '../app/bus/recognize.tsx';
import { BusNumberCamera } from '../src/features/device/BusNumberCamera.tsx';
import { defaultSettings, settingsStore } from '../src/features/settings/index.ts';
import { secureStore, STORAGE_KEYS } from '../src/platform/storage.ts';

const mockSay = jest.fn();
const mockCancelInfo = jest.fn();
const mockPreviewVoice = jest.fn();
let mockBlur: (() => void) | undefined;
let mockLiveFrame: ((event: { nativeEvent: { json: string } }) => void) | undefined;
let mockHasLiveCamera = false;

jest.mock('expo-camera', () => {
  const react = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<{ View: typeof NativeView }>('react-native');
  const permission = { granted: true, canAskAgain: true };
  const requestPermission = async () => permission;
  const checkPermission = async () => permission;
  return {
    useCameraPermissions: () => [permission, requestPermission, checkPermission],
    CameraView({ onCameraReady, testID }: { onCameraReady(): void; testID: string }) {
      react.useEffect(() => onCameraReady(), [onCameraReady]);
      return <View testID={testID} />;
    },
  };
});

jest.mock('expo-router', () => ({
  useFocusEffect(effect: EffectCallback) {
    const { useEffect } = jest.requireActual<typeof ReactModule>('react');
    useEffect(() => {
      const stop = effect();
      mockBlur = () => {
        if (typeof stop === 'function') stop();
      };
      return () => {
        mockBlur?.();
        mockBlur = undefined;
      };
    }, [effect]);
  },
}));

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../src/features/device/bus-photo-reader', () => ({
  BusReaderHost: null,
  getBusPhotoReader: () => null,
}));
jest.mock('../src/features/vision/live-bus-camera.ts', () => {
  const react = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<{ View: typeof NativeView }>('react-native');
  function LiveCamera({
    onCameraReady,
    onBusResult,
    testID,
  }: {
    onCameraReady: () => void;
    onBusResult: NonNullable<typeof mockLiveFrame>;
    testID: string;
  }) {
    react.useEffect(() => onCameraReady(), [onCameraReady]);
    mockLiveFrame = onBusResult;
    return <View testID={testID} />;
  }
  return { getLiveBusCameraView: () => (mockHasLiveCamera ? LiveCamera : null) };
});
jest.mock('../src/guidance-output/index.ts', () => ({
  guidanceOutput: {
    say: (...args: unknown[]) => mockSay(...args),
    cancelInfo: (...args: string[]) => mockCancelInfo(...args),
    previewVoice: (...args: unknown[]) => mockPreviewVoice(...args),
  },
  isScreenReaderOn: () => false,
}));
jest.mock('../src/platform/a11y.ts', () => ({
  announce: jest.fn(),
  useScreenReaderEnabled: () => false,
}));
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('../src/features/settings/DisplayForm.tsx', () => ({ DisplayForm: () => null }));
jest.mock('../src/platform/secure-kv.ts', () => ({
  secureKv: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
}));
jest.mock('../src/ui/BackButton.tsx', () => ({ BackButton: () => null }));
jest.mock('../src/ui/Icon.tsx', () => ({ Icon: () => null }));

const storage = jest.mocked(secureStore);
const values = new Map<string, string>();

beforeEach(async () => {
  expect(Platform.OS).toBe('ios');
  jest.clearAllMocks();
  mockHasLiveCamera = false;
  mockLiveFrame = undefined;
  values.clear();
  values.set(STORAGE_KEYS.settings, JSON.stringify(defaultSettings(true, '2026-11-25')));
  storage.get.mockImplementation(async (key) => values.get(key) ?? null);
  storage.set.mockImplementation(async (key, value) => {
    values.set(key, value);
  });
  await settingsStore.hydrate();
});

async function openCamera() {
  await render(<BusNumberRecognition />);
  await fireEvent.press(screen.getByTestId('bus-camera-start'));
}

test('opens and closes a preview with no shutter and reports when live reading is unavailable', async () => {
  await openCamera();
  expect(screen.getByTestId('bus-camera-preview')).toBeTruthy();
  expect(screen.getByText(t('bus.recognize.unavailable'))).toBeTruthy();
  expect(screen.queryByTestId('bus-camera-capture')).toBeNull();
  expect(screen.queryByTestId('bus-camera-auto-read')).toBeNull();
  await fireEvent.press(screen.getByTestId('bus-camera-stop'));
  expect(screen.queryByTestId('bus-camera-preview')).toBeNull();
  expect(screen.getByTestId('bus-camera-start')).toBeTruthy();
});

function liveFrame(route: string) {
  return {
    nativeEvent: {
      json: JSON.stringify({
        width: 10,
        height: 10,
        detections: [{ box: [1, 1, 8, 8], score: 1, route, textConfidence: 1 }],
      }),
    },
  };
}

const update = (route: string) =>
  fireEvent(screen.getByTestId('bus-camera-preview'), 'busResult', liveFrame(route));

test('ignores late live frames when the screen loses focus', async () => {
  mockHasLiveCamera = true;
  await openCamera();
  await update('12');
  const delayedFrame = mockLiveFrame;
  await act(() => mockBlur?.());
  await act(() => delayedFrame?.(liveFrame('12')));
  expect(screen.queryByTestId('bus-camera-preview')).toBeNull();
  expect(screen.queryByTestId('bus-camera-result')).toBeNull();
  expect(mockSay).not.toHaveBeenCalled();
});

test('closes a broken native session and retries with the same camera control', async () => {
  mockHasLiveCamera = true;
  await openCamera();
  await fireEvent(screen.getByTestId('bus-camera-preview'), 'busResult', {
    nativeEvent: { json: 'invalid' },
  });
  expect(screen.getByText(t('bus.recognize.live_error'))).toBeTruthy();
  expect(screen.queryByTestId('bus-camera-preview')).toBeNull();
  await fireEvent.press(screen.getByTestId('bus-camera-start'));
  expect(screen.getByTestId('bus-camera-preview')).toBeTruthy();
  expect(screen.queryByTestId('bus-camera-photo-fallback')).toBeNull();
});

test('closes live recognition when native frames stop after a confirmed route', async () => {
  jest.useFakeTimers();
  try {
    mockHasLiveCamera = true;
    await openCamera();
    await update('12');
    await update('12');
    expect(screen.getByTestId('bus-camera-result')).toBeTruthy();

    await act(() => jest.advanceTimersByTimeAsync(24_000));
    await fireEvent(screen.getByTestId('bus-camera-preview'), 'busResult', {
      nativeEvent: { json: JSON.stringify({ width: 10, height: 10, detections: [] }) },
    });
    await act(() => jest.advanceTimersByTimeAsync(24_000));
    expect(screen.getByTestId('bus-camera-preview')).toBeTruthy();

    await update('12');
    await update('12');
    expect(screen.getByTestId('bus-camera-read-aloud')).toBeTruthy();
    await act(() => jest.advanceTimersByTimeAsync(25_000));

    expect(screen.queryByTestId('bus-camera-preview')).toBeNull();
    expect(screen.queryByTestId('bus-camera-result')).toBeNull();
    expect(screen.queryByTestId('bus-camera-read-aloud')).toBeNull();
    expect(screen.getByText(t('bus.recognize.live_error'))).toBeTruthy();
    expect(mockCancelInfo).toHaveBeenCalledWith(expect.stringMatching(/^bus-live:.*:12$/));
  } finally {
    jest.useRealTimers();
  }
});

test('allows turning on bus speech independently of general guidance speech', async () => {
  values.set(STORAGE_KEYS.settings, JSON.stringify(defaultSettings(false, '2026-11-25')));
  await settingsStore.hydrate();
  mockHasLiveCamera = true;
  await openCamera();
  await fireEvent.press(screen.getByTestId('bus-camera-auto-read'));
  await update('12-1');
  await update('12-1');

  const message = t('bus.recognize.result', { routes: '12-1번' });
  expect(mockSay).toHaveBeenLastCalledWith(
    expect.stringMatching(/^bus-live:/),
    { screen: message, speech: '12-1' },
    undefined,
    { voice: true },
  );
  expect(settingsStore.getState().settings?.accessibility.voice).toBe(false);
});

test('continues live recognition without repeating a number or speaking while disabled', async () => {
  mockHasLiveCamera = true;
  await openCamera();
  expect(screen.queryByTestId('bus-camera-capture')).toBeNull();
  expect(screen.queryByTestId('bus-camera-photo-fallback')).toBeNull();

  await update('12');
  expect(mockSay).not.toHaveBeenCalled();
  await update('12');
  await update('12');
  expect(mockSay).toHaveBeenCalledTimes(1);
  expect(mockSay.mock.lastCall?.[1]).toMatchObject({ speech: '12' });
  await fireEvent.press(screen.getByTestId('bus-camera-auto-read'));
  expect(mockCancelInfo).toHaveBeenCalledWith(expect.stringMatching(/^bus-live:.*:12$/));

  await update('24');
  await update('24');
  expect(mockSay).toHaveBeenCalledTimes(1);
  const message = t('bus.recognize.result', { routes: '12번, 24번' });
  expect(screen.getByText(message)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('bus-camera-read-aloud'));
  expect(mockPreviewVoice).toHaveBeenCalledWith({ screen: message, speech: '12, 24' });
  await act(() => settingsStore.hydrate());
  expect(settingsStore.getState().settings).toMatchObject({
    accessibility: { voice: true },
    bus_auto_read: false,
  });
});

test('speaks only the matched route number when checking a bus to board', async () => {
  mockHasLiveCamera = true;
  await render(<BusNumberCamera routeNo="12-1" arrivalMin={1} onClose={jest.fn()} />);
  const preview = screen.getByTestId('busnum-preview', { includeHiddenElements: true });
  await fireEvent(preview, 'busResult', liveFrame('12-1'));
  expect(mockPreviewVoice).not.toHaveBeenCalled();
  await fireEvent(preview, 'busResult', liveFrame('12-1'));
  expect(mockPreviewVoice).toHaveBeenCalledWith({
    screen: t('busnum.match', { route: '12-1' }),
    speech: '12-1',
  });
});
