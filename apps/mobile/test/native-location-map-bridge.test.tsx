import { EMPTY_SCENE, type MapCommand, type MapMarker } from '@modu/ui/map';
import { fireEvent, render } from '@testing-library/react-native';
import type * as React from 'react';
import type * as ReactNative from 'react-native';
import { Platform, type ViewProps } from 'react-native';
import type * as MapScreen from '../src/features/map/MapView.tsx';

const mockCommands: MapCommand[] = [];
beforeEach(() => {
  mockCommands.length = 0;
});
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: () => ({ isConfigured: () => true }),
  requireNativeView: () => {
    const react = jest.requireActual<typeof React>('react');
    const { View } = jest.requireActual<typeof ReactNative>('react-native');
    return function NativeMap({
      ref,
      ...props
    }: ViewProps & { ref?: React.Ref<{ command(json: string): Promise<void> }> }) {
      react.useImperativeHandle(ref, () => ({
        async command(json: string) {
          mockCommands.push(JSON.parse(json) as MapCommand);
        },
      }));
      return react.createElement(View, props);
    };
  },
}));

test('moves the native location label while browsing and applies the latest point on recenter', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const { MapView } = jest.requireActual<typeof MapScreen>('../src/features/map/MapView.tsx');
    const start: MapMarker = {
      id: 'me',
      kind: 'ME',
      position: { lat: 35.17, lng: 128.1 },
      label: '내 위치',
    };
    const step = { ...start, position: { lat: 35.17004, lng: 128.1 } };
    const map = (marker: MapMarker | undefined, browsing: boolean) => (
      <MapView
        scene={{ ...EMPTY_SCENE, markers: marker ? [marker] : [] }}
        {...(marker ? { center: marker.position } : {})}
        preserveCamera={browsing}
        keepScreenPositionOnResize
        hideZoomControls
      />
    );
    const screen = await render(map(start, true));
    await fireEvent(screen.getByTestId('map-native', { includeHiddenElements: true }), 'mapEvent', {
      nativeEvent: { data: JSON.stringify({ type: 'ready', level: 3 }) },
    });
    expect(mockCommands).toContainEqual({ type: 'setTrackedMarker', marker: start });
    await screen.rerender(map(step, true));
    expect(mockCommands).toContainEqual({ type: 'setTrackedMarker', marker: step });
    expect(mockCommands.some((m) => m.type === 'setScene' && m.scene.markers.length > 0)).toBe(
      false,
    );
    expect(mockCommands.some((m) => m.type === 'setCenter')).toBe(false);
    await screen.rerender(map(step, false));
    expect(mockCommands).toContainEqual({ type: 'setCenter', center: step.position });
    await screen.rerender(map(undefined, true));
    expect(mockCommands).toContainEqual({ type: 'setTrackedMarker', marker: null });
  } finally {
    platform.restore();
  }
});

test('fits native discovery results above the retained bottom overlay', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const { MapView } = jest.requireActual<typeof MapScreen>('../src/features/map/MapView.tsx');
    const points = [
      { lat: 35.17, lng: 128.1 },
      { lat: 35.18, lng: 128.12 },
    ];
    const padding = { top: 180, right: 62, bottom: 54, left: 48 };
    const screen = await render(
      <MapView fit={{ points, padding }} onlineMapBottomInset={114} keepScreenPositionOnResize />,
    );
    await fireEvent(screen.getByTestId('map-native', { includeHiddenElements: true }), 'mapEvent', {
      nativeEvent: { data: JSON.stringify({ type: 'ready', level: 3 }) },
    });
    expect(mockCommands).toContainEqual({
      type: 'fitTo',
      points,
      padding: { ...padding, bottom: 168 },
    });
  } finally {
    platform.restore();
  }
});
