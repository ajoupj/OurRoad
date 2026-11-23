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
import { AppText, useTextScale } from '@modu/ui/native';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type Ref,
} from 'react';
import {
  Linking,
  StyleSheet,
  View,
  type Animated,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  WebView as RNWebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { mapBox } from './failed-box.ts';
import { MapLoadFailure } from './MapLoadFailure.tsx';
import { ZoomControls } from './ZoomControls.tsx';
import { mapConfig, type MapConfig } from './config.ts';

interface WebViewHandle {
  injectJavaScript(script: string): void;
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

type ShouldStartLoadRequest = Parameters<
  NonNullable<WebViewProps['onShouldStartLoadWithRequest']>
>[0];

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; level: number; boot: number }
  | { kind: 'failed'; reason: string };

export type MapAvailability = 'loading' | 'online' | 'failed';

export interface MapViewProps {
  scene?: MapScene;
  center?: LatLng;
  recenterKey?: number;
  followGuidance?: boolean;
  trackedMarker?: MapMarker | null;
  onShowList?: () => void;
  style?: StyleProp<ViewStyle>;
  config?: MapConfig;
  overlayInsetTop?: number;
  overlayInsetBottom?: number;
  overlayOffsetY?: Animated.AnimatedInterpolation<number> | undefined;
  onlineMapBottomInset?: number;
  hideZoomControls?: boolean;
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

const initialStatus = (cfg: MapConfig): Status =>
  cfg.jsKey ? { kind: 'loading' } : { kind: 'failed', reason: 'NO_KEY' };

export function parseBridgeMessage(data: string): MapBridgeMessage | null {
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
  if (m.type === 'error' && typeof m.reason === 'string')
    return { type: 'error', reason: m.reason };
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
    trackedMarker,
    onShowList,
    style,
    config,
    overlayInsetTop = 0,
    overlayInsetBottom = 0,
    onlineMapBottomInset = 0,
    hideZoomControls = false,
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
  const textScale = useTextScale();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>(() => initialStatus(cfg));
  const readyBoot = status.kind === 'ready' ? status.boot : null;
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

  const html = useMemo(
    () =>
      buildMapHtml({
        appKey: cfg.jsKey,
        center: initial,
        level: MAP_LEVEL.initial,
        minLevel: MAP_LEVEL.min,
        maxLevel: MAP_LEVEL.max,
        style: mapStyle({ textScale }),
        keepScreenPositionOnResize,
        reportDragStart,
        reportDragEnd,
        reportMapPress,
        timeoutMs: MAP_LOAD_TIMEOUT_MS,
        scene: EMPTY_SCENE,
      }),
    [
      cfg.jsKey,
      initial,
      textScale,
      keepScreenPositionOnResize,
      reportDragStart,
      reportDragEnd,
      reportMapPress,
    ],
  );
  const source = useMemo(() => ({ html, baseUrl: cfg.origin }), [html, cfg.origin]);

  const send = useCallback((command: MapCommand) => {
    webRef.current?.injectJavaScript(mapCommandScript(command));
  }, []);

  useEffect(() => {
    if (status.kind !== 'loading') return undefined;
    const id = setTimeout(() => setStatus({ kind: 'failed', reason: 'TIMEOUT' }), MAP_GUARD_MS);
    return () => clearTimeout(id);
  }, [status.kind, attempt]);

  useEffect(() => {
    onAvailabilityChange?.(status.kind === 'ready' ? 'online' : status.kind);
  }, [status.kind, onAvailabilityChange]);

  useEffect(() => {
    if (readyBoot !== null) send({ type: 'setScene', scene });
  }, [readyBoot, scene, send]);

  const trackedMarkerSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || (trackedMarker === undefined && !trackedMarkerSent.current)) return;
    trackedMarkerSent.current = trackedMarker !== undefined;
    send({ type: 'setTrackedMarker', marker: trackedMarker ?? null });
  }, [readyBoot, trackedMarker, send]);

  const centerRequest = useMemo(
    () => ({ center: { lat, lng }, recenterKey, followGuidance }),
    [lat, lng, recenterKey, followGuidance],
  );
  const hasFit = (fit?.points.length ?? 0) > 0;
  const lastCenter = useRef<{ boot: number; request: typeof centerRequest } | null>(null);
  useEffect(() => {
    if (readyBoot === null) {
      lastCenter.current = null;
      return;
    }
    const previous = lastCenter.current;
    const changed = previous?.boot !== readyBoot || previous.request !== centerRequest;
    lastCenter.current = { boot: readyBoot, request: centerRequest };
    if (!hasFit && !centerRequest.followGuidance && changed)
      send({ type: 'setCenter', center: centerRequest.center });
  }, [readyBoot, centerRequest, hasFit, send]);

  useEffect(() => {
    if (readyBoot !== null && followGuidance) {
      send({
        type: 'setFollowCamera',
        camera: {
          center: { lat, lng },
          insetTop: overlayInsetTop,
          insetBottom: overlayInsetBottom,
          recenterKey,
        },
      });
    }
  }, [readyBoot, followGuidance, lat, lng, overlayInsetTop, overlayInsetBottom, recenterKey, send]);

  useEffect(() => {
    if (readyBoot !== null && !followGuidance && fit && fit.points.length > 0)
      send({ type: 'fitTo', points: fit.points, padding: fit.padding });
  }, [readyBoot, followGuidance, fit, send]);

  const satelliteSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || (!satellite && !satelliteSent.current)) return;
    satelliteSent.current = true;
    send({ type: 'setSatellite', on: satellite });
  }, [readyBoot, satellite, send]);

  const headingSent = useRef(false);
  useEffect(() => {
    if (readyBoot === null || (heading === null && !headingSent.current)) return;
    headingSent.current = true;
    send({ type: 'setHeading', heading });
  }, [readyBoot, heading, send]);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    const message = parseBridgeMessage(event.nativeEvent.data);
    if (!message) return;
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
      setStatus({ kind: 'failed', reason: message.reason });
    } else if (message.type === 'ready') {
      setStatus((prev) => ({
        kind: 'ready',
        level: message.level,
        boot: prev.kind === 'ready' ? prev.boot + 1 : 1,
      }));
    } else {
      setStatus((prev) =>
        prev.kind === 'ready' && prev.level !== message.level
          ? { ...prev, level: message.level }
          : prev,
      );
    }
  }, []);

  const onShouldStart = useCallback(
    (request: ShouldStartLoadRequest) => {
      if (request.isTopFrame === false) return true;
      if (request.url === 'about:blank' || request.url.startsWith(cfg.origin)) return true;
      if (/^https?:\/\//.test(request.url)) void Linking.openURL(request.url);
      return false;
    },
    [cfg.origin],
  );

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
    setStatus(initialStatus(cfg));
  }, [cfg]);

  const fail = useCallback(() => setStatus({ kind: 'failed', reason: 'SDK_LOAD_FAILED' }), []);

  if (status.kind === 'failed') {
    return (
      <MapLoadFailure
        style={style}
        overlayInsetTop={overlayInsetTop}
        onlineMapBottomInset={onlineMapBottomInset}
        onRetry={cfg.jsKey ? retry : undefined}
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
        style={[StyleSheet.absoluteFill, { bottom: onlineMapBottomInset }]}
      >
        <WebView
          key={attempt}
          ref={webRef}
          testID="map-webview"
          source={source}
          originWhitelist={['https://*', 'http://*', 'about:*']}
          onMessage={onMessage}
          onError={fail}
          onHttpError={fail}
          onShouldStartLoadWithRequest={onShouldStart}
          setSupportMultipleWindows={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.web}
        />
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
  web: { flex: 1, backgroundColor: colorAt('surface.map-base') },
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
