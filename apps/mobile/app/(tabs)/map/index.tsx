import type { FacilityInterest } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button, useIsLargeLayout, useTextScale } from '@modu/ui/native';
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
import { usesDirectNativeApi } from '../../../src/api/runtime.ts';
import { interestName } from '../../../src/features/facilities/present.ts';
import { homeScene } from '../../../src/features/map/favorites-scene.ts';
import { mapCenterParams, type Point } from '../../../src/features/map/geo.ts';
import { useHere } from '../../../src/features/map/here.ts';
import { clearMapPlace, useSelectedMapPlace } from '../../../src/features/map/viewport.ts';
import { Chip as FavChip, FavoritesBar } from '../../../src/features/map/home.tsx';
import {
  MAP_LOCATE_CLEARANCE,
  MapLocateButton,
} from '../../../src/features/map/MapLocateButton.tsx';
import { MapView, type MapAvailability } from '../../../src/features/map/MapView.tsx';
import { useMapDragSheet } from '../../../src/features/map/useMapDragSheet.ts';
import { INTEREST_ICON, INTEREST_ICON_TONE } from '../../../src/features/map/interest-icons.ts';
import { startReport } from '../../../src/features/report/start.ts';
import { rememberRouteOrigin } from '../../../src/features/routes/request.ts';
import { tripStore, useFavorites } from '../../../src/features/search/stores.ts';
import { openTripPlanner } from '../../../src/features/search/trip-navigation.ts';
import { useSettings } from '../../../src/features/settings/index.ts';
import { announce, isScreenReaderEnabled } from '../../../src/platform/a11y.ts';
import { Chip } from '../../../src/ui/Chip.tsx';
import { floatSurface } from '../../../src/ui/float.ts';
import { HorizontalStrip } from '../../../src/ui/HorizontalStrip.tsx';
import { Icon } from '../../../src/ui/Icon.tsx';
import { mapSearchRowStyle, RoundAction, SearchPill } from '../../../src/ui/SearchPill.tsx';
import { Sheet } from '../../../src/ui/Sheet.tsx';

const LOW_ACCURACY_M = 50;
const SHEET_COLLAPSED = 164;
const SHEET_COLLAPSED_LARGE = 260;
const MAP_TOP_CLEARANCE = 192;

export default function MapHome() {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const mapBrowsePoint = useRef<Point | undefined>(undefined);
  const selectedPlace = useSelectedMapPlace();
  const locatingFromPlace = useRef<typeof selectedPlace>(undefined);
  const { settings } = useSettings();
  const { items: favorites } = useFavorites();
  const [locateAttempt, setLocateAttempt] = useState(0);
  const [satellite, setSatellite] = useState(false);
  const [mapAvailability, setMapAvailability] = useState<MapAvailability>('loading');
  const [showSatelliteNotice, setShowSatelliteNotice] = useState(false);
  const here = useHere(locateAttempt);
  useEffect(() => {
    mapBrowsePoint.current = undefined;
  }, [selectedPlace]);
  useEffect(() => {
    if (here.kind === 'locating') return;
    if (here.kind === 'ok') clearMapPlace(locatingFromPlace.current);
    locatingFromPlace.current = undefined;
  }, [here]);
  const large = useIsLargeLayout();
  const textScale = useTextScale();
  const [expanded, setExpandedState] = useState(large);
  const [lowered, setLowered] = useState(false);
  const [loweredH, setLoweredH] = useState(0);
  const [sheetTargetHeight, setSheetTargetHeight] = useState(0);
  const setExpanded = useCallback(
    (v: boolean) => {
      setExpandedState(v);
      if (v) setLowered(false);
    },
    [setLowered],
  );
  const [screenH, setScreenH] = useState(0);
  const { presentation, mapUncovered, onDragStart, onDragEnd } = useMapDragSheet();
  const finishMapDrag = (point: Point) => {
    mapBrowsePoint.current = point;
    onDragEnd();
  };
  const openNearby = (focus?: FacilityInterest) => {
    router.push({
      pathname: '/map/list',
      params: {
        ...mapCenterParams(mapBrowsePoint.current ?? selectedPlace),
        ...(focus ? { focus } : {}),
      },
    });
  };
  const handleMapAvailability = useCallback(
    (availability: MapAvailability) => {
      setMapAvailability(availability);
      if (availability !== 'online') onDragEnd();
    },
    [onDragEnd],
  );
  const [topH, setTopH] = useState(0);
  const collapsedH = large ? SHEET_COLLAPSED_LARGE : SHEET_COLLAPSED;
  const [sheetMotion] = useState(() => new Animated.Value(collapsedH));
  const [belowCollapsed, setBelowCollapsed] = useState(false);
  const wasBelowCollapsed = useRef(false);
  const web = Platform.OS === 'web';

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

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    let alive = true;
    void isScreenReaderEnabled().then((on) => {
      if (alive && on) setExpanded(true);
    });
    return () => {
      alive = false;
    };
  }, [setExpanded]);

  const fix = here.kind === 'ok' ? here : here.kind === 'locating' ? here.previous : undefined;
  const meLat = fix?.lat;
  const meLng = fix?.lng;
  const location = useMemo(
    () => (meLat !== undefined && meLng !== undefined ? { lat: meLat, lng: meLng } : undefined),
    [meLat, meLng],
  );
  const center = selectedPlace ?? location;
  const scene = useMemo(() => {
    const home = homeScene(favorites, location);
    if (!selectedPlace) return home;
    return {
      ...home,
      markers: [
        ...home.markers,
        {
          id: 'search-place',
          kind: 'END' as const,
          position: selectedPlace,
          label: selectedPlace.name,
        },
      ],
    };
  }, [favorites, location, selectedPlace]);
  const recenterKey = selectedPlace
    ? -selectedPlace.revision
    : here.kind === 'ok'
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
            label={selectedPlace?.name ?? t('home.search')}
            accessibilityLabel={[tSpeech('home.search'), selectedPlace?.name]
              .filter(Boolean)
              .join(', ')}
            wrapLabel={large || textScale === 'XLARGE'}
            onPress={() =>
              router.push({
                pathname: '/search-map',
                params: mapCenterParams(mapBrowsePoint.current ?? center),
              })
            }
          />
          <RoundAction
            testID="home-route"
            icon="directions"
            label={t('home.route')}
            accessibilityLabel={tSpeech('home.route')}
            onPress={() => {
              if (fix) rememberRouteOrigin(fix);
              if (selectedPlace) {
                const { lat, lng, name } = selectedPlace;
                tripStore.setField(
                  'destination',
                  { kind: 'place', lat, lng, name },
                  {
                    skipIfUnchanged: true,
                  },
                );
              }
              openTripPlanner('routes');
            }}
          />
        </View>
        <HorizontalStrip testID="home-chips" label={t('home.chips')} paddingHorizontal={space['4']}>
          {Platform.OS === 'android' ? (
            <Chip
              onMap
              testID="map-transit"
              icon="bus"
              iconTone="brand.route"
              label={t('tab.bus')}
              onPress={() => router.navigate('/(tabs)/bus')}
            />
          ) : null}
          {interests.map((i) => (
            <Chip
              key={i}
              onMap
              testID={`home-chip-${i}`}
              icon={INTEREST_ICON[i]}
              iconTone={INTEREST_ICON_TONE[i]}
              label={interestName(i)}
              accessibilityLabel={t('home.chip.go', { name: interestName(i) })}
              onPress={() => openNearby(i)}
            />
          ))}
          <Chip
            onMap
            testID="map-report"
            icon="camera-outline"
            iconTone="brand.coral"
            label={t(usesDirectNativeApi ? 'report.local.camera_title' : 'home.report')}
            accessibilityLabel={
              usesDirectNativeApi ? t('report.local.camera_title') : tSpeech('map.report_button')
            }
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
        {locationStatus || satelliteNoticeVisible ? (
          <View
            pointerEvents="box-none"
            style={{ alignItems: 'flex-end', paddingHorizontal: space['4'] }}
          >
            <View
              style={{
                ...floatSurface(),
                borderRadius: radius.card,
                padding: space['3'],
                gap: space['2'],
                maxWidth: '100%',
              }}
            >
              {locationStatus ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
                  <Icon name="crosshairs-gps" size={18} tone="ink.600" />
                  <AppText
                    testID="home-location-status"
                    variant="label"
                    tone="ink.600"
                    accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
                    accessibilityLabel={locationSpeech ?? undefined}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {locationStatus}
                  </AppText>
                </View>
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
                  <Icon name="satellite-variant" size={18} tone="ink.600" />
                  <AppText
                    testID="map-satellite-notice"
                    variant="label"
                    tone="ink.600"
                    accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {satelliteNotice}
                  </AppText>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </SafeAreaView>

      {!mapUncovered ? (
        <MapLocateButton
          testID="home-locate"
          sheetHeight={sheetMotion}
          busy={here.kind === 'locating'}
          onPress={() => {
            locatingFromPlace.current = selectedPlace;
            mapBrowsePoint.current = undefined;
            setLocateAttempt((n) => n + 1);
          }}
        />
      ) : null}

      <Sheet
        testID="home-sheet"
        title={t('home.sheet.title')}
        expanded={expanded}
        onExpandedChange={setExpanded}
        lowered={lowered}
        onLoweredChange={setLowered}
        onLoweredHeight={setLoweredH}
        onTargetHeightChange={setSheetTargetHeight}
        animatedHeight={sheetMotion}
        collapsedHeight={collapsedH}
        maxHeight={Math.max(collapsedH, screenH - Math.max(topH, 132) - MAP_LOCATE_CLEARANCE)}
        presentation={presentation}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
      >
        <FavoritesBar
          items={favorites}
          leadingAction={
            <FavChip
              testID="map-nearby-list"
              icon="format-list-bulleted"
              iconTone="ink.600"
              label={t('map.nearby_list')}
              speech={tSpeech('map.nearby_list')}
              onPress={() => openNearby()}
            />
          }
        />
      </Sheet>

      <MapView
        scene={scene}
        center={center}
        recenterKey={recenterKey}
        onDragStart={onDragStart}
        onDragEnd={finishMapDrag}
        satellite={satellite}
        onAvailabilityChange={handleMapAvailability}
        summary={favorites.length > 0 ? t('map.a11y.home', { n: favorites.length }) : undefined}
        onShowList={() => openNearby()}
        overlayInsetTop={Math.max(topH, MAP_TOP_CLEARANCE)}
        overlayInsetBottom={mapUncovered ? 0 : sheetTargetHeight || sheetH}
        onlineMapBottomInset={mapUncovered ? 0 : onlineMapInset}
        hideZoomControls
        keepScreenPositionOnResize
        style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      />
    </View>
  );
}
