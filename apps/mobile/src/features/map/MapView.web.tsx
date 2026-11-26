import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import {
  DEFAULT_MAP_CENTER,
  EMPTY_SCENE,
  MAP_LEVEL,
  MAP_LOAD_TIMEOUT_MS,
  mapStyle,
  mountModuMap,
  type LatLng,
  type MapPress,
  type MapWindow,
  type ModuMapController,
} from '@modu/ui/map';
import { AppText, useTextScale } from '@modu/ui/native';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { mapBox } from './failed-box.ts';
import { MapLoadFailure } from './MapLoadFailure.tsx';
import { ZoomControls } from './ZoomControls.tsx';
import { mapConfig } from './config.ts';
import type { MapViewProps } from './MapView.tsx';

export type { MapFit, MapViewProps } from './MapView.tsx';

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; level: number; controller: ModuMapController }
  | { kind: 'failed'; reason: string };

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
  const textScale = useTextScale();
  const box = useRef<ComponentRef<typeof View>>(null);
  const controller = useRef<ModuMapController | null>(null);
  const routePress = useRef(onRoutePress);
  const markerPress = useRef(onMarkerPress);
  const mapPress = useRef(onMapPress);
  const dragStart = useRef(onDragStart);
  const dragEnd = useRef(onDragEnd);
  useEffect(() => {
    routePress.current = onRoutePress;
    markerPress.current = onMarkerPress;
    mapPress.current = onMapPress;
    dragStart.current = onDragStart;
    dragEnd.current = onDragEnd;
  }, [onRoutePress, onMarkerPress, onMapPress, onDragStart, onDragEnd]);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>(() =>
    cfg.jsKey ? { kind: 'loading' } : { kind: 'failed', reason: 'NO_KEY' },
  );
  const ready = status.kind === 'ready' ? status.controller : null;
  const { lat, lng } = center;
  const [initial] = useState(() => ({ lat, lng }));
  const reportDragStart = onDragStart !== undefined;
  const reportDragEnd = onDragEnd !== undefined;
  const reportMapPress = onMapPress !== undefined;

  useEffect(() => {
    const el = box.current as unknown as { replaceChildren?: () => void } | null;
    if (!cfg.jsKey || !el) return undefined;
    const abort = new AbortController();
    el.replaceChildren?.();
    mountModuMap(
      globalThis as unknown as MapWindow,
      el,
      {
        appKey: cfg.jsKey,
        center: initial,
        level: MAP_LEVEL.initial,
        minLevel: MAP_LEVEL.min,
        maxLevel: MAP_LEVEL.max,
        style: mapStyle({ textScale }),
        keepScreenPositionOnResize,
        timeoutMs: MAP_LOAD_TIMEOUT_MS,
        onRoutePress: (id: string) => routePress.current?.(id),
        onMarkerPress: (id: string) => markerPress.current?.(id),
        ...(reportMapPress ? { onMapPress: (press: MapPress) => mapPress.current?.(press) } : {}),
        ...(reportDragStart ? { onDragStart: () => dragStart.current?.() } : {}),
        ...(reportDragEnd ? { onDragEnd: (position: LatLng) => dragEnd.current?.(position) } : {}),
      },
      abort.signal,
    ).then(
      (c) => {
        if (abort.signal.aborted) {
          c.destroy();
          return;
        }
        controller.current = c;
        setStatus({ kind: 'ready', level: c.getLevel(), controller: c });
      },
      (error: unknown) => {
        if (!abort.signal.aborted)
          setStatus({
            kind: 'failed',
            reason: error instanceof Error ? error.message : 'SDK_LOAD_FAILED',
          });
      },
    );
    return () => {
      abort.abort();
      controller.current?.destroy();
      controller.current = null;
    };
  }, [
    cfg.jsKey,
    attempt,
    initial,
    textScale,
    keepScreenPositionOnResize,
    reportDragStart,
    reportDragEnd,
    reportMapPress,
  ]);

  useEffect(() => {
    onAvailabilityChange?.(status.kind === 'ready' ? 'online' : status.kind);
  }, [status.kind, onAvailabilityChange]);

  useEffect(() => {
    if (ready === controller.current) ready?.setScene(scene);
  }, [ready, scene]);

  const trackedMarkerSent = useRef(false);
  useEffect(() => {
    if (
      !ready ||
      ready !== controller.current ||
      (trackedMarker === undefined && !trackedMarkerSent.current)
    )
      return;
    trackedMarkerSent.current = trackedMarker !== undefined;
    ready.setTrackedMarker(trackedMarker ?? null);
  }, [ready, trackedMarker]);

  const centerTop = centerInVisibleArea ? overlayInsetTop : 0;
  const centerBottom = centerInVisibleArea
    ? Math.max(0, overlayInsetBottom - onlineMapBottomInset)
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
  const lastCenter = useRef<{
    controller: ModuMapController;
    request: typeof centerRequest;
  } | null>(null);
  useEffect(() => {
    if (!ready || ready !== controller.current || hasFit || preserveCamera || followGuidance) {
      lastCenter.current = null;
      return;
    }
    const previous = lastCenter.current;
    const changed =
      previous?.controller !== ready ||
      previous.request.center.lat !== lat ||
      previous.request.center.lng !== lng ||
      previous.request.recenterKey !== recenterKey ||
      (!keepScreenPositionOnResize && previous.request !== centerRequest);
    lastCenter.current = { controller: ready, request: centerRequest };
    if (changed) ready.setCenter(centerRequest.center, centerRequest.padding);
  }, [
    ready,
    centerRequest,
    hasFit,
    preserveCamera,
    lat,
    lng,
    recenterKey,
    followGuidance,
    keepScreenPositionOnResize,
  ]);

  useEffect(() => {
    const current = controller.current;
    if (current && ready === current && followGuidance) {
      current.setFollowCamera({
        center: { lat, lng },
        insetTop: overlayInsetTop,
        insetBottom: overlayInsetBottom,
        recenterKey,
        allowPan: reportDragStart,
      });
      const level = current.getLevel();
      setStatus((state) =>
        state.kind === 'ready' && state.controller === current && state.level !== level
          ? { ...state, level }
          : state,
      );
    }
  }, [
    ready,
    followGuidance,
    lat,
    lng,
    overlayInsetTop,
    overlayInsetBottom,
    recenterKey,
    reportDragStart,
  ]);

  useEffect(() => {
    const current = controller.current;
    if (current && ready === current && !followGuidance && fit && fit.points.length > 0) {
      current.fitTo(fit.points, fit.padding);
      const level = current.getLevel();
      setStatus((state) =>
        state.kind === 'ready' && state.controller === current && state.level !== level
          ? { ...state, level }
          : state,
      );
    }
  }, [ready, followGuidance, fit]);

  useEffect(() => {
    if (ready === controller.current) ready?.setSatellite(satellite);
  }, [ready, satellite]);

  useEffect(() => {
    if (ready === controller.current) ready?.setHeading(heading);
  }, [ready, heading]);

  const zoom = (dir: 'in' | 'out') => {
    const c = controller.current;
    if (c)
      setStatus({ kind: 'ready', level: dir === 'in' ? c.zoomIn() : c.zoomOut(), controller: c });
  };

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
    setStatus(cfg.jsKey ? { kind: 'loading' } : { kind: 'failed', reason: 'NO_KEY' });
  }, [cfg.jsKey]);

  if (status.kind === 'failed') {
    return (
      <MapLoadFailure
        style={style}
        overlayInsetTop={overlayInsetTop}
        overlayInsetBottom={overlayInsetBottom}
        onlineMapBottomInset={onlineMapBottomInset}
        onRetry={cfg.jsKey ? retry : undefined}
        onShowList={onShowList}
      />
    );
  }

  return (
    <View style={[styles.root, mapBox(style)]}>
      <View
        ref={box}
        testID="map-surface"
        accessible
        role={onMarkerPress ? 'group' : 'img'}
        accessibilityLabel={summary ?? t(onShowList ? 'map.a11y.summary' : 'map.a11y.summary_base')}
        style={[StyleSheet.absoluteFill, { bottom: onlineMapBottomInset }]}
      />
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
          onZoomIn={() => zoom('in')}
          onZoomOut={() => zoom('out')}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: colorAt('surface.map-base') },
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
