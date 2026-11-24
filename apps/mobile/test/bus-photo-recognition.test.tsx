import { t } from '@modu/copy';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as ReactModule from 'react';
import type { EffectCallback, PropsWithChildren, Ref } from 'react';
import { Platform, type View as NativeView } from 'react-native';
import BusNumberRecognition from '../app/bus/recognize.tsx';
import type { BusReaderHostProps } from '../src/features/device/bus-photo-reader.tsx';

const PHOTO_URI = 'file:///cache/storefront.jpg';
const mockTakePicture = jest.fn(async () => ({ uri: PHOTO_URI }));
const mockReadText = jest.fn(async () => ['24']);
const mockSay = jest.fn();
const mockDeleteCapture = jest.fn();
let mockOnReader: BusReaderHostProps['onReader'] | undefined;
let mockBlur: (() => void) | undefined;

jest.mock('expo-camera', () => {
  const react = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<{ View: typeof NativeView }>('react-native');
  const permission = { granted: true, canAskAgain: true };
  const requestPermission = async () => permission;
  const checkPermission = async () => permission;
  return {
    useCameraPermissions: () => [permission, requestPermission, checkPermission],
    CameraView({
      ref,
      onCameraReady,
      testID,
    }: {
      ref: Ref<{ takePictureAsync: typeof mockTakePicture }>;
      onCameraReady(): void;
      testID: string;
    }) {
      react.useImperativeHandle(ref, () => ({ takePictureAsync: mockTakePicture }), []);
      react.useEffect(() => onCameraReady(), [onCameraReady]);
      return <View testID={testID} />;
    },
  };
});

jest.mock('expo-file-system', () => ({
  File: class {
    delete() {
      mockDeleteCapture();
    }
  },
}));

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
  getBusPhotoReader: () => ({ detectsBusRegion: false, read: mockReadText }),
  BusReaderHost({ onReader }: BusReaderHostProps) {
    const { useEffect } = jest.requireActual<typeof ReactModule>('react');
    useEffect(() => {
      mockOnReader = onReader;
      return () => {
        mockOnReader = undefined;
      };
    }, [onReader]);
    return null;
  },
}));
jest.mock('../src/features/vision/live-bus-camera.ts', () => ({
  getLiveBusCameraView: () => null,
}));
jest.mock('../src/guidance-output/index.ts', () => ({
  guidanceOutput: { say: (...args: unknown[]) => mockSay(...args), cancelInfo: jest.fn() },
}));
jest.mock('../src/platform/a11y.ts', () => ({ announce: jest.fn() }));
jest.mock('../src/ui/BackButton.tsx', () => ({ BackButton: () => null }));
jest.mock('../src/ui/Icon.tsx', () => ({ Icon: () => null }));

beforeEach(() => {
  expect(Platform.OS).toBe('ios');
  jest.clearAllMocks();
});

async function openCamera() {
  await render(<BusNumberRecognition />);
  await fireEvent.press(screen.getByTestId('bus-camera-start'));
}

test('shows the photo and reports no confirmed number when the reader only detects text', async () => {
  await openCamera();
  await fireEvent.press(screen.getByTestId('bus-camera-capture'));

  expect(screen.getByTestId('bus-camera-photo')).toBeTruthy();
  expect(screen.getByText(t('bus.recognize.no_number'))).toBeTruthy();
  expect(mockReadText).not.toHaveBeenCalled();
  expect(mockSay).toHaveBeenLastCalledWith(expect.any(String), {
    screen: t('bus.recognize.no_number'),
    speech: t('bus.recognize.no_number'),
  });
});

test('retries a retained photo when the region reader becomes ready', async () => {
  await openCamera();
  await fireEvent.press(screen.getByTestId('bus-camera-capture'));
  const read = jest.fn(async () => ['12-1']);
  await act(() => mockOnReader?.({ detectsBusRegion: true, read }));
  await fireEvent.press(screen.getByTestId('bus-camera-retry'));

  const message = t('bus.recognize.result', { routes: '12-1번' });
  expect(screen.getByTestId('bus-camera-photo')).toBeTruthy();
  expect(screen.getByText(message)).toBeTruthy();
  expect(read).toHaveBeenCalledWith(PHOTO_URI);
  expect(mockSay).toHaveBeenLastCalledWith(expect.any(String), {
    screen: message,
    speech: message,
  });
});

test('uses the region reader if it becomes ready before the shutter returns', async () => {
  let finishCapture: (photo: { uri: string }) => void = () => {};
  const capture = new Promise<{ uri: string }>((resolve) => {
    finishCapture = resolve;
  });
  mockTakePicture.mockReturnValueOnce(capture);
  await openCamera();
  await fireEvent.press(screen.getByTestId('bus-camera-capture'));
  expect(screen.queryByTestId('bus-camera-photo')).toBeNull();

  const read = jest.fn(async () => ['12-1']);
  await act(() => mockOnReader?.({ detectsBusRegion: true, read }));
  await act(() => finishCapture({ uri: PHOTO_URI }));

  const message = t('bus.recognize.result', { routes: '12-1번' });
  expect(screen.getByTestId('bus-camera-photo')).toBeTruthy();
  expect([read.mock.calls.length, mockSay.mock.lastCall?.[1]]).toEqual([
    1,
    { screen: message, speech: message },
  ]);
  expect(read).toHaveBeenCalledWith(PHOTO_URI);
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByTestId('bus-camera-retry')).toBeNull();
  expect(mockReadText).not.toHaveBeenCalled();
});

test('ignores a delayed region result when the screen loses focus', async () => {
  await openCamera();
  let resolveRead: (routes: string[]) => void = () => {};
  const waiting = new Promise<string[]>((resolve) => {
    resolveRead = resolve;
  });
  const read = jest.fn(() => waiting);
  await act(() => mockOnReader?.({ detectsBusRegion: true, read }));
  await fireEvent.press(screen.getByTestId('bus-camera-capture'));
  expect(read).toHaveBeenCalledWith(PHOTO_URI);

  await act(() => mockBlur?.());
  mockSay.mockClear();
  await act(() => resolveRead(['12-1']));

  expect(screen.queryByTestId('bus-camera-photo')).toBeNull();
  expect(mockOnReader).toBeUndefined();
  expect(mockDeleteCapture).toHaveBeenCalledTimes(1);
  expect(mockSay).not.toHaveBeenCalled();
});
