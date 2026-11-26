import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import {
  buildMapHtml,
  DEFAULT_MAP_CENTER,
  EMPTY_SCENE,
  MAP_LEVEL,
  MAP_LOAD_TIMEOUT_MS,
  mapCommandScript,
  mapStyle,
  type LatLng,
  type MapBridgeMessage,
  type MapCommand,
  type MapMarker,
  type MapPadding,
  type MapPress,
  type MapScene,
} from '@modu/ui/map';
import { AppText, useColorMode, useTextScale } from '@modu/ui/native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { useIsFocused } from 'expo-router';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type Ref,
} from 'react';
import {
  Linking,
  Platform,
  StyleSheet,
  View,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import { mapBox } from './failed-box.ts';
import { MapLoadFailure } from './MapLoadFailure.tsx';
import { ZoomControls } from './ZoomControls.tsx';
import { mapConfig, type MapConfig } from './config.ts';

interface WebViewHandle {
  injectJavaScript(script: string): void;
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

interface NativeMapHandle {
  command(commandJson: string): Promise<void>;
}

type MapEvent = NativeSyntheticEvent<{ data: string }>;

interface NativeMapProps extends ViewProps {
  bootConfigJson: string;
  bottomOverlayInset?: number;
  active: boolean;
  onMapEvent: (event: MapEvent) => void;
  ref?: Ref<NativeMapHandle>;
}

function getNativeMap() {
  if (Platform.OS !== 'android') return null;
  try {
    const module = requireOptionalNativeModule<{ isConfigured(): boolean }>('OurRoadKakaoMap');
    return module?.isConfigured()
      ? requireNativeView<NativeMapProps>('OurRoadKakaoMap', 'OurRoadKakaoMapView')
      : null;
  } catch {
    return null;
  }
}

const NativeMap = getNativeMap();
let nativeSetupFailed = false;

type ShouldStartLoadRequest = Parameters<
  NonNullable<WebViewProps['onShouldStartLoadWithRequest']>
>[0];

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; level: number; boot: number }
  | { kind: 'failed'; reason: string };

type MapViewport = { center: LatLng; level: number };
type ParsedMapBridgeMessage =
  | Exclude<MapBridgeMessage, { type: 'error' }>
  | { type: 'error'; reason: string; viewport?: MapViewport };

interface MapAttempt {
  renderer: 'native' | 'web';
  generation: number;
  status: Status;
  viewport?: MapViewport | undefined;
}

function preferredRenderer(hasWebMap: boolean): MapAttempt['renderer'] {
  return NativeMap && !(nativeSetupFailed && hasWebMap) ? 'native' : 'web';
}

export type MapAvailability = 'loading' | 'online' | 'failed';

export interface MapViewProps {
  scene?: MapScene;
  center?: LatLng;
  recenterKey?: number;
  followGuidance?: boolean;
  preserveCamera?: boolean;
  trackedMarker?: MapMarker | null;
  onShowList?: () => void;
  style?: StyleProp<ViewStyle>;
  config?: MapConfig;
  overlayInsetTop?: number;
  overlayInsetBottom?: number;
  onlineMapBottomInset?: number;
  hideZoomControls?: boolean;
  centerInVisibleArea?: boolean;
  keepScreenPositionOnResize?: boolean;
  fit?: MapFit;
  summary?: string;
  onRoutePress?: (routeId: string) => void;
  onMarkerPress?: (markerId: string) => void;
  onMapPress?: (press: MapPress) => void;
  onDragStart?: () => void;
  onDragEnd?: (center: LatLng) => void;
  satellite?: boolean;
  onAvailabilityChange?: (availability: MapAvailability) => void;
  heading?: number | null;
}

export interface MapFit {
  points: LatLng[];
  padding?: MapPadding;
}

export const MAP_GUARD_MS = MAP_LOAD_TIMEOUT_MS + 2_000;

const initialStatus = (configured: boolean): Status =>
  configured ? { kind: 'loading' } : { kind: 'failed', reason: 'NO_KEY' };

export function parseBridgeMessage(data: string): ParsedMapBridgeMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const m = value as Record<string, unknown>;
  if ((m.type === 'ready' || m.type === 'level') && typeof m.level === 'number') {
    return { type: m.type, level: m.level };
  }
  if (m.type === 'error' && typeof m.reason === 'string') {
    if (
      typeof m.lat === 'number' &&
      Math.abs(m.lat) <= 90 &&
      typeof m.lng === 'number' &&
      Math.abs(m.lng) <= 180 &&
      typeof m.level === 'number' &&
      Number.isInteger(m.level) &&
      m.level >= MAP_LEVEL.min &&
      m.level <= MAP_LEVEL.max
    ) {
      return {
        type: 'error',
        reason: m.reason,
        viewport: { center: { lat: m.lat, lng: m.lng }, level: m.level },
      };
    }
    return { type: 'error', reason: m.reason };
  }
  if (m.type === 'route' && typeof m.id === 'string') return { type: 'route', id: m.id };
  if (m.type === 'marker' && typeof m.id === 'string') return { type: 'marker', id: m.id };
  if (m.type === 'dragStart') return { type: 'dragStart' };
  if (
    (m.type === 'dragEnd' || m.type === 'mapPress') &&
    typeof m.lat === 'number' &&
    Math.abs(m.lat) <= 90 &&
    typeof m.lng === 'number' &&
    Math.abs(m.lng) <= 180
  ) {
    const { lat, lng, metersPerPixel } = m;
    if (m.type === 'dragEnd') return { type: 'dragEnd', lat, lng };
    if (typeof metersPerPixel === 'number' && Number.isFinite(metersPerPixel) && metersPerPixel > 0)
      return { type: 'mapPress', lat, lng, metersPerPixel };
  }
  return null;
}

export function MapView(props: MapViewProps) {
  const {
    scene = EMPTY_SCENE,
    center = DEFAULT_MAP_CENTER,
    recenterKey,
    followGuidance = false,
    preserveCamera = false,
    trackedMarker,
    onShowList,
    style,
    config,
    overlayInsetTop = 0,
    overlayInsetBottom = 0,
    onlineMapBottomInset = 0,
    hideZoomControls = false,
    centerInVisibleArea = false,
    keepScreenPositionOnResize,
    fit,
    summary,
    onRoutePress,
    onMarkerPress,
    onMapPress,
    onDragStart,
    onDragEnd,
    satellite = false,
    onAvailabilityChange,
    heading = null,
  } = props;
  const cfg = useMemo(() => config ?? mapConfig(), [config]);
  const hasWebMap = Boolean(cfg.jsKey);
  const focused = useIsFocused();
  const colorMode = useColorMode();
  const textScale = useTextScale();
  const [attempt, setAttempt] = useState<MapAttempt>(() => ({
    renderer: preferredRenderer(hasWebMap),
    generation: 0,
    status: initialStatus(Boolean(NativeMap) || hasWebMap),
  }));
  const { renderer, generation, status, viewport } = attempt;
  const nativeMode = renderer === 'native' ? colorMode : undefined;
  const fixedNativeViewport = renderer === 'native' && keepScreenPositionOnResize;
  const activeGeneration = useRef<number | null>(null);
  useLayoutEffect(() => {
    activeGeneration.current = status.kind === 'failed' ? null : generation;
    return () => {
      activeGeneration.current = null;
    };
  }, [generation, status.kind]);

  const failAttempt = useCallback(
    (reason: string, whileLoading = false, lastViewport?: MapViewport) => {
      if (activeGeneration.current !== generation) return;
      if (!whileLoading) activeGeneration.current = null;
      if (
        renderer === 'native' &&
        hasWebMap &&
        /^(MAP_AUTH_(401|403|1003)|NO_KEY|SDK_UNSUPPORTED)$/.test(reason)
      )
        nativeSetupFailed = true;
      setAttempt((current) => {
        if (
          current.generation !== generation ||
          (whileLoading && current.status.kind !== 'loading')
        )
          return current;
        const viewport = lastViewport ?? current.viewport;
        if (current.renderer === 'native' && hasWebMap) {
          return {
            renderer: 'web',
            generation: generation + 1,
            status: { kind: 'loading' },
            viewport,
          };
        }
        return { ...current, status: { kind: 'failed', reason }, viewport };
      });
    },
    [generation, hasWebMap, renderer],
  );

  const readyBoot = status.kind === 'ready' ? status.boot : null;
  const nativeRef = useRef<NativeMapHandle>(null);
  const webRef = useRef<WebViewHandle>(null);
  const routePress = useRef(onRoutePress);
  const markerPress = useRef({ onMarkerPress, markers: scene.markers });
  const mapPress = useRef(onMapPress);
  const dragStart = useRef(onDragStart);
  const dragEnd = useRef(onDragEnd);
  useEffect(() => {
    routePress.current = onRoutePress;
    markerPress.current = { onMarkerPress, markers: scene.markers };
    mapPress.current = onMapPress;
    dragStart.current = onDragStart;
    dragEnd.current = onDragEnd;
  }, [onRoutePress, onMarkerPress, onMapPress, onDragStart, onDragEnd, scene.markers]);
  const { lat, lng } = center;
  const [initial] = useState(() => ({ lat, lng }));
  const reportDragStart = onDragStart !== undefined;
  const reportDragEnd = onDragEnd !== undefined;
  const reportMapPress = onMapPress !== undefined;

  const { nativeConfig, webSource } = useMemo(() => {
    const options = {
      center: viewport?.center ?? initial,
      level: viewport?.level ?? MAP_LEVEL.initial,
      minLevel: MAP_LEVEL.min,
      maxLevel: MAP_LEVEL.max,
      style: mapStyle({ textScale, ...(nativeMode ? { mode: nativeMode } : {}) }),
      keepScreenPositionOnResize,
      reportDragStart,
      reportDragEnd,
      reportMapPress,
      timeoutMs: MAP_LOAD_TIMEOUT_MS,
    };
    if (renderer === 'native') return { nativeConfig: JSON.stringify(options) };
    return {
      webSource: {
        html: buildMapHtml({ ...options, appKey: cfg.jsKey, scene: EMPTY_SCENE }),
        baseUrl: cfg.origin,
      },
    };
  }, [
    cfg.jsKey,
    cfg.origin,
    initial,
    viewport,
    textScale,
    nativeMode,
    keepScreenPositionOnResize,
    reportDragStart,
    reportDragEnd,
    reportMapPress,
    renderer,
  ]);

  const send = useCallback(
    (command: MapCommand) => {
      if (activeGeneration.current !== generation) return;
      if (renderer === 'native') {
        const native = nativeRef.current;
        if (!native) return;
        const onCommandError = () => failAttempt('MAP_ERROR');
        try {
          void native.command(JSON.stringify(command)).catch(onCommandError);
        } catch {
          onCommandError();
        }
      } else {
        webRef.current?.injectJavaScript(mapCommandScript(command));
      }
    },
    [failAttempt, generation, renderer],
  );

  useEffect(() => {
    if (status.kind !== 'loading' || !focused) return undefined;
    const id = setTimeout(() => failAttempt('TIMEOUT', true), MAP_GUARD_MS);
    return () => clearTimeout(id);
  }, [status.kind, failAttempt, focused]);

  useEffect(() => {
    onAvailabilityChange?.(status.kind === 'ready' ? 'online' : status.kind);
  }, [status.kind, onAvailabilityChange]);

  // The native scene layer replaces its static labels together. Move the live
  // location dot through the SDK's persistent tracking label as fixes arrive.
  const trackSceneLocation = renderer === 'native' && trackedMarker === undefined;
  const { staticScene, sceneLocation } = useMemo(() => {
    const me = trackSceneLocation
      ? scene.markers.find((marker) => marker.kind === 'ME')
      : undefined;
    return {
      staticScene: me
        ? { ...scene, markers: scene.markers.filter((marker) => marker !== me) }
        : scene,
      sceneLocation: me,
    };
  }, [scene, trackSceneLocation]);
  useEffect(() => {
    if (readyBoot !== null) send({ type: 'setScene', scene: staticScene });
  }, [readyBoot, staticScene, send]);

  const locationMarker = trackedMarker === undefined ? sceneLocation : trackedMarker;
  const trackedMarkerSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || (locationMarker === undefined && !trackedMarkerSent.current)) return;
    trackedMarkerSent.current = locationMarker !== undefined;
    send({ type: 'setTrackedMarker', marker: locationMarker ?? null });
  }, [readyBoot, locationMarker, send]);

  const centerTop = centerInVisibleArea ? overlayInsetTop : 0;
  const centerBottom = centerInVisibleArea
    ? Math.max(0, overlayInsetBottom - (fixedNativeViewport ? 0 : onlineMapBottomInset))
    : 0;
  const centerRequest = useMemo(
    () => ({
      center: { lat, lng },
      recenterKey,
      padding: centerInVisibleArea
        ? { top: centerTop, right: 0, bottom: centerBottom, left: 0 }
        : undefined,
    }),
    [lat, lng, recenterKey, centerInVisibleArea, centerTop, centerBottom],
  );
  const hasFit = (fit?.points.length ?? 0) > 0;
  const lastCenter = useRef<{ boot: number; request: typeof centerRequest } | null>(null);
  useEffect(() => {
    if (readyBoot === null || hasFit || preserveCamera || followGuidance) {
      lastCenter.current = null;
      return;
    }
    const previous = lastCenter.current;
    const changed =
      previous?.boot !== readyBoot ||
      previous.request.center.lat !== lat ||
      previous.request.center.lng !== lng ||
      previous.request.recenterKey !== recenterKey ||
      (!keepScreenPositionOnResize && previous.request !== centerRequest);
    lastCenter.current = { boot: readyBoot, request: centerRequest };
    if (changed)
      send({
        type: 'setCenter',
        center: centerRequest.center,
        ...(centerRequest.padding ? { padding: centerRequest.padding } : {}),
      });
  }, [
    readyBoot,
    centerRequest,
    hasFit,
    preserveCamera,
    lat,
    lng,
    recenterKey,
    followGuidance,
    keepScreenPositionOnResize,
    send,
  ]);

  const headingFollowsCamera = renderer === 'native' && followGuidance && Boolean(trackedMarker);
  const cameraHeading = headingFollowsCamera ? heading : null;
  useEffect(() => {
    if (readyBoot !== null && focused && followGuidance) {
      send({
        type: 'setFollowCamera',
        camera: {
          center: { lat, lng },
          insetTop: overlayInsetTop,
          insetBottom: overlayInsetBottom,
          recenterKey,
          allowPan: reportDragStart,
          ...(cameraHeading !== null ? { cameraHeading } : {}),
        },
      });
    }
  }, [
    readyBoot,
    focused,
    followGuidance,
    lat,
    lng,
    overlayInsetTop,
    overlayInsetBottom,
    recenterKey,
    reportDragStart,
    cameraHeading,
    send,
  ]);

  const retainedFitInset = fixedNativeViewport ? onlineMapBottomInset : 0;
  useEffect(() => {
    if (readyBoot === null || followGuidance || !fit?.points.length) return;
    // Other renderers already subtract this area from the map view's height.
    const padding =
      retainedFitInset && fit.padding
        ? { ...fit.padding, bottom: fit.padding.bottom + retainedFitInset }
        : fit.padding;
    send({ type: 'fitTo', points: fit.points, padding });
  }, [readyBoot, followGuidance, fit, retainedFitInset, send]);

  const satelliteSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || (!satellite && !satelliteSent.current)) return;
    satelliteSent.current = true;
    send({ type: 'setSatellite', on: satellite });
  }, [readyBoot, satellite, send]);

  const headingSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || !focused || (heading === null && !headingSent.current)) return;
    headingSent.current = true;
    if (headingFollowsCamera) return;
    send({ type: 'setHeading', heading });
  }, [readyBoot, focused, heading, headingFollowsCamera, send]);

  const onMessage = useCallback(
    (event: MapEvent) => {
      if (activeGeneration.current !== generation) return;
      const message = parseBridgeMessage(event.nativeEvent.data);
      if (!message) return;
      if (
        !focused &&
        message.type !== 'ready' &&
        message.type !== 'error' &&
        message.type !== 'level'
      )
        return;
      if (message.type === 'route') {
        routePress.current?.(message.id);
        return;
      }
      if (message.type === 'marker') {
        const { markers, onMarkerPress: press } = markerPress.current;
        if (markers.some((marker) => marker.interactive && marker.id === message.id))
          press?.(message.id);
        return;
      }
      if (message.type === 'mapPress') {
        mapPress.current?.(message);
        return;
      }
      if (message.type === 'dragStart') {
        dragStart.current?.();
        return;
      }
      if (message.type === 'dragEnd') {
        dragEnd.current?.({ lat: message.lat, lng: message.lng });
        return;
      }
      if (message.type === 'error') {
        failAttempt(message.reason, false, message.viewport);
      } else if (message.type === 'ready') {
        setAttempt((current) =>
          current.generation !== generation || current.status.kind === 'failed'
            ? current
            : {
                ...current,
                status: {
                  kind: 'ready',
                  level: message.level,
                  boot: current.status.kind === 'ready' ? current.status.boot + 1 : 1,
                },
              },
        );
      } else {
        setAttempt((current) =>
          current.generation === generation &&
          current.status.kind === 'ready' &&
          current.status.level !== message.level
            ? { ...current, status: { ...current.status, level: message.level } }
            : current,
        );
      }
    },
    [failAttempt, focused, generation],
  );

  const onShouldStart = useCallback(
    (request: ShouldStartLoadRequest) => {
      if (request.isTopFrame === false) return true;
      if (request.url === 'about:blank' || request.url.startsWith(cfg.origin)) return true;
      if (/^https?:\/\//.test(request.url)) void Linking.openURL(request.url);
      return false;
    },
    [cfg.origin],
  );

  const configured = renderer === 'native' || hasWebMap;
  const retry = useCallback(() => {
    const preferred = preferredRenderer(hasWebMap);
    setAttempt((current) => ({
      ...current,
      renderer: preferred,
      generation: current.generation + 1,
      status: initialStatus(preferred === 'native' || hasWebMap),
    }));
  }, [hasWebMap]);

  const fail = useCallback(() => failAttempt('SDK_LOAD_FAILED'), [failAttempt]);

  if (status.kind === 'failed') {
    return (
      <MapLoadFailure
        style={style}
        overlayInsetTop={overlayInsetTop}
        overlayInsetBottom={overlayInsetBottom}
        onlineMapBottomInset={onlineMapBottomInset}
        onRetry={configured ? retry : undefined}
        onShowList={onShowList}
      />
    );
  }

  return (
    <View style={[styles.root, mapBox(style)]}>
      <View
        testID="map-surface"
        accessible
        accessibilityLabel={summary ?? t(onShowList ? 'map.a11y.summary' : 'map.a11y.summary_base')}
        style={[
          StyleSheet.absoluteFill,
          { bottom: fixedNativeViewport ? 0 : onlineMapBottomInset },
        ]}
      >
        {NativeMap && nativeConfig ? (
          <NativeMap
            key={generation}
            ref={nativeRef}
            testID="map-native"
            bootConfigJson={nativeConfig}
            active={focused}
            bottomOverlayInset={
              fixedNativeViewport ? Math.max(onlineMapBottomInset, overlayInsetBottom) : undefined
            }
            onMapEvent={onMessage}
            importantForAccessibility="no-hide-descendants"
            style={styles.renderer}
          />
        ) : (
          <WebView
            key={generation}
            ref={webRef}
            testID="map-webview"
            source={webSource}
            originWhitelist={['https://*', 'http://*', 'about:*']}
            onMessage={onMessage}
            onError={fail}
            onHttpError={fail}
            onShouldStartLoadWithRequest={onShouldStart}
            setSupportMultipleWindows={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={styles.renderer}
          />
        )}
      </View>
      {status.kind === 'loading' ? (
        <View
          pointerEvents="none"
          style={[styles.loading, { top: space['4'] + overlayInsetTop }]}
          accessibilityLiveRegion="polite"
        >
          <AppText tone="ink.600">{t('map.loading')}</AppText>
        </View>
      ) : hideZoomControls ? null : (
        <ZoomControls
          bottom={space['5'] + overlayInsetBottom}
          canZoomIn={status.level > MAP_LEVEL.min}
          canZoomOut={status.level < MAP_LEVEL.max}
          onZoomIn={() => send({ type: 'zoomIn' })}
          onZoomOut={() => send({ type: 'zoomOut' })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: colorAt('surface.map-base') },
  renderer: { flex: 1, backgroundColor: colorAt('surface.map-base') },
  loading: {
    position: 'absolute',
    top: space['4'],
    alignSelf: 'center',
    paddingHorizontal: space['4'],
    paddingVertical: space['2'],
    borderRadius: radius.control,
    backgroundColor: colorAt('surface.card'),
  },
});
