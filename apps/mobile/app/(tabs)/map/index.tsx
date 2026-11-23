import type { FacilityInterest } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button, useIsLargeLayout } from '@modu/ui/native';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Linking,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { interestName } from '../../../src/features/facilities/present.ts';
import { fetchEnvMeta } from '../../../src/features/map/api.ts';
import { envLayers } from '../../../src/features/map/env-layers.ts';
import { homeScene } from '../../../src/features/map/favorites-scene.ts';
import { useHere } from '../../../src/features/map/here.ts';
import {
  Chip as FavChip,
  EnvLegend,
  FavoritesBar,
  type MetaState,
} from '../../../src/features/map/home.tsx';
import { MapView, type MapAvailability } from '../../../src/features/map/MapView.tsx';
import { useMapDragSheet } from '../../../src/features/map/useMapDragSheet.ts';
import { INTEREST_ICON, INTEREST_ICON_TONE } from '../../../src/features/map/interest-icons.ts';
import { startReport } from '../../../src/features/report/start.ts';
import { rememberRouteOrigin } from '../../../src/features/routes/request.ts';
import { useFavorites } from '../../../src/features/search/stores.ts';
import { openTripPlanner } from '../../../src/features/search/trip-navigation.ts';
import { useSettings } from '../../../src/features/settings/index.ts';
import { announce } from '../../../src/platform/a11y.ts';
import { Chip } from '../../../src/ui/Chip.tsx';
import { floatSurface } from '../../../src/ui/float.ts';
import { FloatButton } from '../../../src/ui/FloatButton.tsx';
import { HorizontalStrip } from '../../../src/ui/HorizontalStrip.tsx';
import { mapSearchRowStyle, RoundAction, SearchPill } from '../../../src/ui/SearchPill.tsx';
import { Sheet } from '../../../src/ui/Sheet.tsx';

const LOW_ACCURACY_M = 50;
const SHEET_COLLAPSED = 164;
const SHEET_COLLAPSED_LARGE = 260;
const MAP_TOP_CLEARANCE = 192;

export default function MapHome() {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const { settings } = useSettings();
  const { items: favorites } = useFavorites();
  const [locateAttempt, setLocateAttempt] = useState(0);
  const [satellite, setSatellite] = useState(false);
  const [mapAvailability, setMapAvailability] = useState<MapAvailability>('loading');
  const [showSatelliteNotice, setShowSatelliteNotice] = useState(false);
  const here = useHere(locateAttempt);
  const large = useIsLargeLayout();
  const [expanded, setExpandedState] = useState(large);
  const [lowered, setLowered] = useState(false);
  const [loweredH, setLoweredH] = useState(0);
  const setExpanded = useCallback((v: boolean) => {
    setExpandedState(v);
    if (v) setLowered(false);
  }, []);
  const [screenH, setScreenH] = useState(0);
  const { presentation, mapUncovered, onDragStart, onDragEnd } = useMapDragSheet();
  const [topH, setTopH] = useState(0);
  const collapsedH = large ? SHEET_COLLAPSED_LARGE : SHEET_COLLAPSED;
  const [sheetMotion] = useState(() => new Animated.Value(collapsedH));
  const [belowCollapsed, setBelowCollapsed] = useState(false);
  const wasBelowCollapsed = useRef(false);
  const web = Platform.OS === 'web';
  const zoomOffset = useMemo(
    () =>
      web
        ? sheetMotion.interpolate({
            inputRange: [0, collapsedH],
            outputRange: [0, -collapsedH],
            extrapolate: 'clamp',
          })
        : undefined,
    [collapsedH, sheetMotion, web],
  );

  useEffect(() => {
    if (!web) return;
    const subscription = sheetMotion.addListener(({ value }) => {
      const next = value < collapsedH - 0.5;
      if (wasBelowCollapsed.current === next) return;
      wasBelowCollapsed.current = next;
      setBelowCollapsed(next);
    });
    return () => sheetMotion.removeListener(subscription);
  }, [collapsedH, sheetMotion, web]);
  const layers = useMemo(() => envLayers(settings?.preferences ?? []), [settings?.preferences]);
  const hasEnvLayers = layers.length > 0;
  const [metaAttempt, setMetaAttempt] = useState(0);
  const [meta, setMeta] = useState<{ attempt: number; state: MetaState } | null>(null);
  const metaState: MetaState = meta?.attempt === metaAttempt ? meta.state : { kind: 'loading' };

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    let alive = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (alive && on) setExpanded(true);
    });
    return () => {
      alive = false;
    };
  }, [setExpanded]);

  useEffect(() => {
    if (!hasEnvLayers) return undefined;
    let alive = true;
    const attempt = metaAttempt;
    fetchEnvMeta().then(
      (m) => {
        if (alive) setMeta({ attempt, state: { kind: 'ready', meta: m } });
      },
      () => {
        if (!alive) return;
        setMeta({ attempt, state: { kind: 'failed' } });
        announce(t('env.failed'));
      },
    );
    return () => {
      alive = false;
    };
  }, [hasEnvLayers, metaAttempt]);

  const fix = here.kind === 'ok' ? here : here.kind === 'locating' ? here.previous : undefined;
  const meLat = fix?.lat;
  const meLng = fix?.lng;
  const center = useMemo(
    () => (meLat !== undefined && meLng !== undefined ? { lat: meLat, lng: meLng } : undefined),
    [meLat, meLng],
  );
  const scene = useMemo(() => homeScene(favorites, center), [favorites, center]);
  const recenterKey =
    here.kind === 'ok'
      ? locateAttempt
      : here.kind === 'locating'
        ? here.previousAttempt
        : undefined;
  const servicesDisabled = here.kind === 'unavailable' && here.reason === 'services-disabled';
  const canOpenSettings =
    (here.kind === 'denied' && Platform.OS !== 'web') ||
    (servicesDisabled && Platform.OS === 'android');
  const satelliteNotice = t(
    mapAvailability === 'loading' ? 'map.loading' : 'map.satellite.unavailable',
  );
  const satelliteNoticeVisible = showSatelliteNotice && mapAvailability !== 'online';
  let locationStatus: string | null = null;
  if (here.kind === 'locating') locationStatus = t('map.location.locating');
  else if (here.kind === 'denied')
    locationStatus = t(Platform.OS === 'web' ? 'map.location.web_denied' : 'map.location.denied');
  else if (servicesDisabled) locationStatus = t('map.location.services_disabled');
  else if (here.kind === 'unavailable') locationStatus = t('map.location.unavailable');
  else if (here.cached) locationStatus = t('map.location.recent');
  else if (here.accuracyM !== null && here.accuracyM > LOW_ACCURACY_M)
    locationStatus = t('map.location.low_accuracy', { m: here.accuracyM });

  const sheetH = lowered && loweredH > 0 ? loweredH : collapsedH;
  // Give the map room before revealing it. Shrink it once the returning sheet covers that area.
  const onlineMapInset = web && belowCollapsed && loweredH > 0 ? loweredH : sheetH;
  const interests = [...((settings?.facility_interests ?? []) as FacilityInterest[])].sort(
    (a, b) => Number(b === 'BUS_STOP') - Number(a === 'BUS_STOP'),
  );
  const returningFromSettings = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !returningFromSettings.current) return;
      returningFromSettings.current = false;
      setLocateAttempt((n) => n + 1);
    });
    return () => subscription.remove();
  }, []);

  const requested = locateAttempt > 0;
  const locationSpeech =
    here.kind === 'ok' && !here.cached && here.accuracyM !== null && here.accuracyM > LOW_ACCURACY_M
      ? tSpeech('map.location.low_accuracy', { m: here.accuracyM })
      : locationStatus;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (locationSpeech && (requested || here.kind !== 'locating')) announce(locationSpeech);
    else if (!locationSpeech && here.kind === 'ok' && requested) announce(t('home.locate.done'));
  }, [here.kind, locationSpeech, requested, locateAttempt]);

  const openLocationSettings = () => {
    returningFromSettings.current = true;
    const opening =
      servicesDisabled && Platform.OS === 'android'
        ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS')
        : Linking.openSettings();
    void opening.catch(() => {
      returningFromSettings.current = false;
      if (locationSpeech) announce(locationSpeech);
    });
  };

  return (
    <View
      style={{ flex: 1, overflow: 'hidden', backgroundColor: colorAt('surface.map-base') }}
      onLayout={(e) => setScreenH(e.nativeEvent.layout.height)}
    >
      <View
        ref={titleRef}
        accessible
        accessibilityRole="header"
        accessibilityLabel={t('map.title')}
        style={{ position: 'absolute', top: 0, left: 0, width: 1, height: 1 }}
      />
      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        onLayout={(e) => setTopH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5, gap: space['2'] }}
      >
        <View style={mapSearchRowStyle}>
          <SearchPill
            testID="home-search"
            label={t('home.search')}
            accessibilityLabel={tSpeech('home.search')}
            onPress={() => router.push('/search-map')}
          />
          <RoundAction
            testID="home-route"
            icon="directions"
            label={t('home.route')}
            accessibilityLabel={tSpeech('home.route')}
            onPress={() => {
              if (fix) rememberRouteOrigin(fix);
              openTripPlanner('routes');
            }}
          />
        </View>
        <HorizontalStrip testID="home-chips" label={t('home.chips')} paddingHorizontal={space['4']}>
          {interests.map((i) => (
            <Chip
              key={i}
              onMap
              testID={`home-chip-${i}`}
              icon={INTEREST_ICON[i]}
              iconTone={INTEREST_ICON_TONE[i]}
              label={interestName(i)}
              accessibilityLabel={t('home.chip.go', { name: interestName(i) })}
              onPress={() => router.push(`/map/list?focus=${i}`)}
            />
          ))}
          <Chip
            onMap
            testID="map-report"
            icon="camera-outline"
            iconTone="brand.coral"
            label={t('home.report')}
            accessibilityLabel={tSpeech('map.report_button')}
            onPress={startReport}
          />
          <Chip
            onMap
            testID="map-magnifier"
            icon="magnify-plus-outline"
            label={t('mag.open')}
            accessibilityLabel={t('mag.open.speech')}
            onPress={() => router.push('/magnifier')}
          />
          <Chip
            onMap
            testID="map-satellite"
            icon="satellite-variant"
            label={t('map.satellite')}
            accessibilityLabel={
              mapAvailability === 'online'
                ? tSpeech('map.satellite')
                : `${t('map.satellite')}, ${satelliteNotice}`
            }
            selected={mapAvailability === 'online' && satellite}
            onPress={() => {
              if (mapAvailability !== 'online') {
                setShowSatelliteNotice(true);
                if (Platform.OS !== 'web') announce(satelliteNotice);
                return;
              }
              setShowSatelliteNotice(false);
              setSatellite((v) => !v);
              announce(t(satellite ? 'map.satellite.off' : 'map.satellite.on'));
            }}
          />
        </HorizontalStrip>
        <View
          pointerEvents="box-none"
          style={{ alignItems: 'flex-end', paddingHorizontal: space['4'], gap: space['2'] }}
        >
          <FloatButton
            testID="home-locate"
            icon="crosshairs-gps"
            label={t('home.locate')}
            accessibilityLabel={tSpeech('home.locate')}
            busy={here.kind === 'locating'}
            onPress={() => setLocateAttempt((n) => n + 1)}
          />
          {locationStatus || satelliteNoticeVisible ? (
            <View
              style={{
                ...floatSurface(),
                borderRadius: radius.card,
                padding: space['2'],
                gap: space['1'],
              }}
            >
              {locationStatus ? (
                <AppText
                  testID="home-location-status"
                  variant="caption"
                  accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
                  accessibilityLabel={locationSpeech ?? undefined}
                >
                  {locationStatus}
                </AppText>
              ) : null}
              {canOpenSettings ? (
                <Button
                  testID="map-open-settings"
                  variant="secondary"
                  label={t('map.location.open_settings')}
                  onPress={openLocationSettings}
                />
              ) : null}
              {satelliteNoticeVisible ? (
                <AppText
                  testID="map-satellite-notice"
                  variant="caption"
                  accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
                >
                  {satelliteNotice}
                </AppText>
              ) : null}
            </View>
          ) : null}
        </View>
      </SafeAreaView>

      <Sheet
        testID="home-sheet"
        title={t('home.sheet.title')}
        expanded={expanded}
        onExpandedChange={setExpanded}
        lowered={lowered}
        onLoweredChange={setLowered}
        onLoweredHeight={setLoweredH}
        animatedHeight={web ? sheetMotion : undefined}
        collapsedHeight={collapsedH}
        maxHeight={Math.max(collapsedH, screenH - Math.max(topH, 132))}
        presentation={presentation}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
      >
        <FavoritesBar
          items={favorites}
          after={
            <FavChip
              testID="map-nearby-list"
              icon="format-list-bulleted"
              iconTone="ink.600"
              label={t('map.nearby_list')}
              speech={tSpeech('map.nearby_list')}
              onPress={() => router.push('/map/list')}
            />
          }
        />
        <EnvLegend layers={layers} meta={metaState} onRetry={() => setMetaAttempt((n) => n + 1)} />
      </Sheet>

      <MapView
        scene={scene}
        center={center}
        recenterKey={recenterKey}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        satellite={satellite}
        onAvailabilityChange={setMapAvailability}
        summary={favorites.length > 0 ? t('map.a11y.home', { n: favorites.length }) : undefined}
        onShowList={() => router.push('/map/list')}
        overlayInsetTop={Math.max(topH, MAP_TOP_CLEARANCE)}
        overlayInsetBottom={mapUncovered ? 0 : sheetH}
        overlayOffsetY={mapUncovered ? undefined : zoomOffset}
        onlineMapBottomInset={mapUncovered ? 0 : onlineMapInset}
        hideZoomControls={mapUncovered || lowered}
        keepScreenPositionOnResize
        style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      />
    </View>
  );
}
