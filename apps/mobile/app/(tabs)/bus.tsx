import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { DEFAULT_MAP_CENTER, type LatLng, type MapPress, type MapScene } from '@modu/ui/map';
import { AppText, Button, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import { router, useFocusEffect } from 'expo-router';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { arrivalEta, lowFloorEta } from '../../src/features/bus/arrival-estimate.ts';
import { busStopsAtTap } from '../../src/features/bus/bus-stop-tap.ts';
import { useArrivalClock } from '../../src/features/bus/useArrivalClock.ts';
import { useNearbyArrivals } from '../../src/features/bus/useNearbyArrivals.ts';
import { useStationVehicleMarkers } from '../../src/features/bus/useStationVehicleMarkers.ts';
import { VehicleInfoCard } from '../../src/features/bus/VehicleInfoCard.tsx';
import { MAX_FACILITY_LOCATION_ERROR_M } from '../../src/features/map/api.ts';
import { LocationFailureDetails } from '../../src/features/map/LocationFailureDetails.tsx';
import { homeScene } from '../../src/features/map/favorites-scene.ts';
import { useLastMapArea } from '../../src/features/map/last-map-area.ts';
import { distanceM, distanceText, mapCenterParams } from '../../src/features/map/geo.ts';
import {
  locationProblemMessageKey,
  locationRequestStatus,
  locationSettingsLabelKey,
  useHere,
  useLocationSettingsRetry,
  type HereFix,
} from '../../src/features/map/here.ts';
import { MAP_LOCATE_CLEARANCE, MapLocateButton } from '../../src/features/map/MapLocateButton.tsx';
import { MapView, type MapAvailability } from '../../src/features/map/MapView.tsx';
import { useMapDragSheet } from '../../src/features/map/useMapDragSheet.ts';
import {
  clearTransitViewport,
  setTransitViewport,
  useSelectedMapPlace,
  useTransitViewport,
} from '../../src/features/map/viewport.ts';
import { isJinjuTransitArea } from '../../src/features/region/transit-area.ts';
import { rememberRouteOrigin } from '../../src/features/routes/request.ts';
import { tripStore, useTrip } from '../../src/features/search/stores.ts';
import { openTripPlanner } from '../../src/features/search/trip-navigation.ts';
import {
  setBusLowFloorPreference,
  useSettings,
  wheelchairMode,
} from '../../src/features/settings/index.ts';
import { stationSession } from '../../src/features/stations/stations.ts';
import { SubwayArrivals } from '../../src/features/stations/SubwayArrivals.tsx';
import { SubwayLineLabels } from '../../src/features/stations/SubwayLineLabels.tsx';
import {
  searchOfflineSubwayStations,
  searchSubwayStations,
  type SubwayStation,
} from '../../src/features/stations/subway.ts';
import { useSubwayArrivals } from '../../src/features/stations/useSubwayArrivals.ts';
import { announce } from '../../src/platform/a11y.ts';
import { preferLocationFix } from '../../src/platform/location-quality.ts';
import {
  locationAccuracy,
  useLocationAnnouncement,
} from '../../src/features/map/location-accuracy.ts';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';
import { IconTile, LinkRow } from '../../src/ui/ListRow.tsx';
import { mapSearchRowStyle, RoundAction, SearchPill } from '../../src/ui/SearchPill.tsx';
import { Sheet } from '../../src/ui/Sheet.tsx';
import { spaceActivationKeys } from '../../src/ui/web-choice-keys.ts';

type Board = ReturnType<typeof useNearbyArrivals>;
type Arrival = Board['arrivals'][number];
type TransitStop = Board['stops'][number] & { lines?: readonly string[] };
type TransitMode = 'bus' | 'subway';
type TransitMapDrag = 'idle' | 'browse' | 'cancelled';
type StopSelection = { returnExpanded: boolean; candidateIds?: string[] };
type VehicleSelection = { id: string; returnExpanded: boolean; returnLowered: boolean };
const MODES = [
  { value: 'bus', label: 'transit.compare.bus', icon: 'bus' },
  { value: 'subway', label: 'transit.compare.subway', icon: 'subway-variant' },
] as const;
const ARRIVALS_IN_PEEK = 2;
const ARRIVAL_CARD_MIN_HEIGHT = size['primary-action'];
const MAP_TOP_CLEARANCE = 122;
const SHEET_DEFAULT_HEIGHT = 260;
const RAIL_STATION_REUSE_MS = 30_000;
const EMPTY_SUBWAY_STATIONS: SubwayStation[] = [];

function inaccurateFix(fix?: HereFix): boolean {
  return typeof fix?.accuracyM === 'number' && fix.accuracyM > MAX_FACILITY_LOCATION_ERROR_M;
}

export default function BusHome() {
  const { settings } = useSettings();
  const largeLayout = useIsLargeLayout();
  const stackStationActions = useTextScale() === 'XLARGE' || largeLayout;
  const { destination } = useTrip();
  const [active, setActive] = useState(false);
  const [selectedMode, setMode] = useState<TransitMode>('bus');
  const mapDrag = useRef<TransitMapDrag>('idle');
  const [browsingMap, setBrowsingMap] = useState(false);
  const changeMapDrag = useCallback((next: TransitMapDrag) => {
    mapDrag.current = next;
    setBrowsingMap(next === 'browse');
  }, []);
  const [locateAttempt, setLocateAttempt] = useState(0);
  const [fix, setFix] = useState<HereFix>();
  const [recenteredOnLocation, setRecenteredOnLocation] = useState(false);
  const [recenterKey, setRecenterKey] = useState(0);
  const viewport = useTransitViewport();
  const locateViewport = useRef<typeof viewport | undefined>(undefined);
  const { center: mapSearchCenter, stationId } = viewport;
  const placeRevision = useSelectedMapPlace()?.revision;
  const [seenPlaceRevision, setSeenPlaceRevision] = useState(placeRevision);
  const [stopSelection, setStopSelection] = useState<StopSelection>();
  const [vehicleSelection, setVehicleSelection] = useState<VehicleSelection>();
  const [subwayStationId, setSubwayStationId] = useState<string>();
  if (seenPlaceRevision !== placeRevision) {
    setSeenPlaceRevision(placeRevision);
    if (placeRevision !== undefined) {
      setStopSelection(undefined);
      setVehicleSelection(undefined);
      setSubwayStationId(undefined);
      setRecenterKey((value) => value + 1);
    }
  }
  const [expanded, setExpandedState] = useState(false);
  const [lowered, setLowered] = useState(false);
  const [loweredHeight, setLoweredHeight] = useState(0);
  const setExpanded = useCallback((next: boolean) => {
    setExpandedState(next);
    if (next) setLowered(false);
  }, []);
  const wheelchair = wheelchairMode(settings);
  const lowFloorOnly = wheelchair || Boolean(settings?.low_floor_only);
  const [screenHeight, setScreenHeight] = useState(640);
  const [topHeight, setTopHeight] = useState(0);
  const [sheetHeight, setSheetHeight] = useState(SHEET_DEFAULT_HEIGHT);
  const [sheetTargetHeight, setSheetTargetHeight] = useState(0);
  const [sheetMotion] = useState(() => new Animated.Value(SHEET_DEFAULT_HEIGHT));
  const [belowCollapsed, setBelowCollapsed] = useState(false);
  const wasBelowCollapsed = useRef(false);
  const [arrivalPreviewHeight, setArrivalPreviewHeight] = useState(0);
  const arrivalPreviewLimit = screenHeight < 720 ? 1 : ARRIVALS_IN_PEEK;
  const maxSheetHeight = Math.max(0, screenHeight - Math.max(topHeight, 88) - MAP_LOCATE_CLEARANCE);
  const searchAround = useCallback((center: LatLng & { name?: string }) => {
    setTransitViewport({ center });
    setSubwayStationId(undefined);
  }, []);
  useFocusEffect(
    useCallback(() => {
      setLocateAttempt(0);
      setActive(true);
      return () => {
        locateViewport.current = undefined;
        changeMapDrag('idle');
        setActive(false);
      };
    }, [changeMapDrag]),
  );

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const subscription = sheetMotion.addListener(({ value }) => {
      const below = value < sheetHeight - 0.5;
      if (wasBelowCollapsed.current === below) return;
      wasBelowCollapsed.current = below;
      setBelowCollapsed(below);
    });
    return () => sheetMotion.removeListener(subscription);
  }, [sheetHeight, sheetMotion]);

  const here = useHere(locateAttempt, active, true);
  const observedFix =
    here.kind === 'ok' ? here : here.kind === 'locating' ? here.previous : undefined;
  if (
    observedFix &&
    observedFix !== fix &&
    (preferLocationFix(fix, observedFix) ||
      (observedFix.at === fix?.at &&
        observedFix.accuracyM === fix.accuracyM &&
        ((fix.cached && !observedFix.cached) ||
          fix.approximatePermission !== observedFix.approximatePermission)))
  )
    setFix(observedFix);
  const lastArea = useLastMapArea(fix?.mapDisplayOnly ? fix.at : undefined);
  const precision = lastArea.expired ? undefined : locationAccuracy(fix);
  const markerState = fix?.mapDisplayOnly ? 'historical' : precision ? 'approximate' : 'current';
  const lat = lastArea.expired ? undefined : fix?.lat;
  const lng = lastArea.expired ? undefined : fix?.lng;
  const locationPoint = useMemo(
    () => (lat !== undefined && lng !== undefined ? { lat, lng } : undefined),
    [lat, lng],
  );
  const locationForLookup = fix?.mapDisplayOnly || inaccurateFix(fix) ? undefined : locationPoint;
  // A walking user's marker moves every fix; refresh the nearby board only after meaningful travel.
  const [boardLocation, setBoardLocation] = useState<LatLng>();
  if (
    locationForLookup
      ? !boardLocation || distanceM(locationForLookup, boardLocation) >= 50
      : boardLocation
  )
    setBoardLocation(locationForLookup);
  const knownCenter = mapSearchCenter ?? locationPoint;
  const nearbyCenter = knownCenter ?? DEFAULT_MAP_CENTER;
  // A coarse fix can center the map. Nearby lookups need a precise fix or a browsed center.
  const needsAccurateLocation =
    !mapSearchCenter && Boolean(fix?.mapDisplayOnly || inaccurateFix(fix));
  const lookupCenter =
    mapSearchCenter ??
    (locationForLookup && boardLocation) ??
    (needsAccurateLocation || here.kind === 'locating' ? undefined : DEFAULT_MAP_CENTER);
  const inJinju = isJinjuTransitArea(nearbyCenter);
  const subwayAvailable = !inJinju;
  const mode = subwayAvailable ? selectedMode : 'bus';
  if (selectedMode !== mode) {
    setMode(mode);
    setSubwayStationId(undefined);
    setStopSelection(undefined);
  }
  const subway = mode === 'subway';
  const stopDistanceBasis = mapSearchCenter || !locationForLookup ? t('bus.home.map_center') : '';
  const board = useNearbyArrivals({
    center: lookupCenter,
    stationId,
    active: active && !subway,
    arrivalsVisible: stopSelection === undefined && (!lowered || inJinju),
  });
  const loadingBoard =
    !subway && (board.stopsStatus === 'loading' || board.arrivalsStatus === 'loading');

  const { presentation, mapUncovered, onDragStart, onDragEnd } = useMapDragSheet(loadingBoard);
  const handleDragStart = useCallback(() => {
    locateViewport.current = undefined;
    changeMapDrag('browse');
    onDragStart();
  }, [changeMapDrag, onDragStart]);
  const handleMapAvailability = useCallback(
    (availability: MapAvailability) => {
      if (availability !== 'online') {
        changeMapDrag('idle');
        onDragEnd();
      }
    },
    [changeMapDrag, onDragEnd],
  );
  const visibleSheetHeight = lowered && loweredHeight > 0 ? loweredHeight : sheetHeight;
  const onlineSheetHeight =
    belowCollapsed && loweredHeight > 0 ? loweredHeight : visibleSheetHeight;
  const arrivals = useMemo(() => {
    if (!lowFloorOnly) return [...board.arrivals].sort((a, b) => a.eta_seconds - b.eta_seconds);
    return board.arrivals
      .flatMap((arrival): Arrival[] => {
        const eta = lowFloorEta(arrival);
        if (eta === null) return [];
        const { eta_precision, ...rest } = arrival;
        const precision =
          arrival.low_floor_eta_precision ??
          (arrival.low_floor === true ? eta_precision : undefined);
        return [
          {
            ...rest,
            eta_seconds: eta,
            low_floor: true,
            low_floor_eta_seconds: eta,
            ...(precision ? { eta_precision: precision } : {}),
          },
        ];
      })
      .sort((a, b) => a.eta_seconds - b.eta_seconds);
  }, [board.arrivals, lowFloorOnly]);
  const [lastVehicleStation, setLastVehicleStation] = useState<string>();
  const tracksVehicles = active && inJinju && !subway;
  const awaitingStops = board.stopsStatus === 'loading' || board.stopsStatus === 'error';
  const vehicleStation = tracksVehicles
    ? (board.station?.id ?? (awaitingStops ? lastVehicleStation : undefined))
    : undefined;
  if (lastVehicleStation !== vehicleStation) setLastVehicleStation(vehicleStation);
  const mapVehicles = useStationVehicleMarkers({
    stationId: vehicleStation,
    stationPoint: board.station,
    active: tracksVehicles,
    boardReady:
      board.station?.id === vehicleStation &&
      (board.arrivalsStatus === 'live' ||
        board.arrivalsStatus === 'none' ||
        board.arrivalsStatus === 'unavailable' ||
        board.arrivalsStatus === 'error'),
    arrivals: board.vehicleRouteArrivals,
    currentArrivals: board.arrivals,
    arrivalFetchedAt: board.arrivalFetchedAt,
    lowFloorOnly,
  });
  const vehicleMarkers = useMemo(() => mapVehicles.map(({ marker }) => marker), [mapVehicles]);
  const selectedVehicle = mapVehicles.find(({ marker }) => marker.id === vehicleSelection?.id);
  const vehiclePanel = !subway && !stopSelection ? selectedVehicle : undefined;
  const closeVehicleSelection = useCallback(() => {
    if (!vehicleSelection) return;
    setVehicleSelection(undefined);
    setExpanded(vehicleSelection.returnExpanded);
    setLowered(vehicleSelection.returnLowered);
  }, [setExpanded, vehicleSelection]);
  if (vehicleSelection && !selectedVehicle) closeVehicleSelection();
  // Keep the first sheet frame independent of rendering the remaining cards.
  const deferredExpanded = useDeferredValue(expanded);
  const showAllArrivals = expanded && deferredExpanded;
  const visibleArrivals = useMemo(
    () => (showAllArrivals ? arrivals : arrivals.slice(0, arrivalPreviewLimit)),
    [arrivalPreviewLimit, arrivals, showAllArrivals],
  );
  const [railResult, setRailResult] = useState<{
    center: LatLng;
    stations: SubwayStation[];
    fetchedAt: number;
  }>();
  const currentRailResult = railResult?.center === lookupCenter ? railResult : undefined;
  useEffect(() => {
    if (!active || !subway || !lookupCenter) return undefined;
    if (currentRailResult && Date.now() - currentRailResult.fetchedAt < RAIL_STATION_REUSE_MS)
      return undefined;
    const request = new AbortController();
    void searchSubwayStations('', lookupCenter, request.signal).then(
      (stations) => {
        if (!request.signal.aborted)
          setRailResult({ center: lookupCenter, stations, fetchedAt: Date.now() });
      },
      () => undefined,
    );
    return () => request.abort();
  }, [active, currentRailResult, lookupCenter, subway]);
  const railStations = useMemo(
    () =>
      currentRailResult?.stations ??
      (subway && lookupCenter
        ? searchOfflineSubwayStations('', lookupCenter)
        : EMPTY_SUBWAY_STATIONS),
    [currentRailResult, lookupCenter, subway],
  );
  const railStops = useMemo(
    () => railStations.map((station) => ({ ...station, distanceM: station.distance_m })),
    [railStations],
  );
  const railStation = railStops.find((station) => station.id === subwayStationId) ?? railStops[0];
  const stops: readonly TransitStop[] = subway ? railStops : board.stops;
  const choosingStop = stopSelection !== undefined;
  const showSubwayArrivals = subway && railStation !== undefined && !choosingStop;
  const subwayArrivalsActive = active && expanded && showSubwayArrivals;
  const { arrivals: subwayArrivals, retry: retrySubwayArrivals } = useSubwayArrivals(
    railStation,
    subwayArrivalsActive,
  );
  const stopChoices =
    stopSelection?.candidateIds?.flatMap((id) => {
      const stop = stops.find((item) => item.id === id);
      return stop ? [stop] : [];
    }) ?? stops;
  const station = subway ? railStation : board.station;
  const selectedId = subway ? subwayStationId : stationId;
  const stationCenter =
    station && station.id === selectedId ? { lat: station.lat, lng: station.lng } : undefined;
  const scene = useMemo<MapScene>(() => {
    const base = homeScene([], locationPoint, markerState);
    const markers = [...base.markers];
    if (mapSearchCenter?.name) {
      markers.push({
        id: 'search-place',
        kind: 'END',
        position: mapSearchCenter,
        label: mapSearchCenter.name,
      });
    }
    if (!subway) return { ...base, markers: [...markers, ...vehicleMarkers] };
    return {
      ...base,
      markers: [
        ...markers,
        ...railStops.map((stop) => ({
          id: stop.id,
          kind: stop.id === railStation?.id ? ('END' as const) : ('POINT' as const),
          position: { lat: stop.lat, lng: stop.lng },
          label: stop.name,
          interactive: true,
        })),
      ],
    };
  }, [
    locationPoint,
    markerState,
    mapSearchCenter,
    railStation?.id,
    railStops,
    subway,
    vehicleMarkers,
  ]);

  const selectStation = useCallback(
    (id: string) => {
      const stop = stops.find((item) => item.id === id);
      if (!stop) return;
      if (subway) setSubwayStationId(id);
      else
        setTransitViewport((previous) => ({
          center: previous.center ?? nearbyCenter,
          stationId: id,
        }));
      setRecenterKey((value) => value + 1);
      setStopSelection(undefined);
      setVehicleSelection(undefined);
      setExpanded(true);
      announce(stop.name);
    },
    [nearbyCenter, setExpanded, stops, subway],
  );
  const changeExpanded = useCallback(
    (next: boolean) => {
      setExpanded(next);
      if (!next) {
        setStopSelection(undefined);
        setVehicleSelection(undefined);
      }
    },
    [setExpanded],
  );
  const closeStopSelection = useCallback(() => {
    if (!stopSelection) return;
    setExpanded(stopSelection.returnExpanded);
    setStopSelection(undefined);
  }, [setExpanded, stopSelection]);
  const toggleStopSelection = () => {
    if (stopSelection) {
      closeStopSelection();
    } else {
      setStopSelection({ returnExpanded: vehicleSelection?.returnExpanded ?? expanded });
      setVehicleSelection(undefined);
      setExpanded(true);
    }
  };
  const selectVehicle = useCallback(
    (id: string) => {
      if (!active || mapUncovered) return;
      setVehicleSelection((previous) => ({
        id,
        returnExpanded: previous?.returnExpanded ?? stopSelection?.returnExpanded ?? expanded,
        returnLowered: previous?.returnLowered ?? lowered,
      }));
      setStopSelection(undefined);
      setExpanded(true);
    },
    [active, expanded, lowered, mapUncovered, setExpanded, stopSelection],
  );
  const handleMapPress = (press: MapPress) => {
    if (!active || mapUncovered) return;
    closeVehicleSelection();
    if (subway) {
      searchAround({ lat: press.lat, lng: press.lng });
      setStopSelection(undefined);
      setExpanded(true);
      setRecenterKey((value) => value + 1);
      return;
    }
    const matches = busStopsAtTap(press, board.stops);
    if (matches.length === 1) {
      selectStation(matches[0]!.id);
    } else if (matches.length > 1) {
      setStopSelection({
        returnExpanded: stopSelection?.returnExpanded ?? expanded,
        candidateIds: matches.map((stop) => stop.id),
      });
      setExpanded(true);
      announce(t('bus.home.stop_select'));
    }
  };
  const selectMode = (next: TransitMode) => {
    if (mode === next) return;
    setMode(next);
    setVehicleSelection(undefined);
    setRecenterKey((value) => value + 1);
    setStopSelection(undefined);
    setExpanded(next === 'subway');
  };
  const pickDestination = () =>
    router.push({
      pathname: '/search',
      params: {
        field: 'destination',
        source: 'transit-map',
        ...mapCenterParams(mapSearchCenter ?? (fix?.mapDisplayOnly ? undefined : locationPoint)),
        ...(subway ? { mode: 'subway' } : {}),
      },
    });
  const searchStations = () =>
    router.push({
      pathname: '/search-map',
      params: {
        tab: 'subway',
        source: 'transit-map',
        ...mapCenterParams(
          stationCenter ?? mapSearchCenter ?? (fix?.mapDisplayOnly ? undefined : locationPoint),
        ),
      },
    });
  const walkToStation = () => {
    if (!railStation) return;
    if (fix && locationForLookup) rememberRouteOrigin(fix);
    const { name, lat, lng } = railStation;
    tripStore.setField('destination', { kind: 'place', name, lat, lng });
    openTripPlanner('routes');
  };
  const openStationGuide = () => {
    const guide = railStation?.guide;
    if (!guide) return;
    stationSession.put([guide]);
    router.push(`/station/${guide.station_id}`);
  };
  const handleDragEnd = useCallback(
    (center: LatLng) => {
      onDragEnd();
      const drag = mapDrag.current;
      changeMapDrag('idle');
      if (drag === 'cancelled') setRecenterKey((value) => value + 1);
      if (drag !== 'browse') return;
      closeVehicleSelection();
      closeStopSelection();
      searchAround(center);
    },
    [changeMapDrag, closeStopSelection, closeVehicleSelection, onDragEnd, searchAround],
  );
  const locate = () => {
    if (mapDrag.current === 'browse') changeMapDrag('cancelled');
    onDragEnd();
    closeVehicleSelection();
    locateViewport.current = viewport;
    setLocateAttempt((attempt) => attempt + 1);
  };
  const recenterOnFix = useEffectEvent((cached: boolean) => {
    if (!locateViewport.current || mapDrag.current === 'browse') return;
    const cleared = clearTransitViewport(locateViewport.current);
    locateViewport.current = cached ? cleared : undefined;
    if (!cleared) return;
    closeStopSelection();
    closeVehicleSelection();
    setSubwayStationId(undefined);
    setRecenteredOnLocation(true);
    setRecenterKey((value) => value + 1);
  });
  useEffect(() => {
    if (!active || !locateAttempt) return;
    if (here.kind === 'ok') recenterOnFix(Boolean(here.cached));
    else if (
      here.kind === 'locating' &&
      here.previous?.cached &&
      here.previousAttempt === locateAttempt
    )
      recenterOnFix(true);
  }, [active, here, locateAttempt]);
  const reportStartupFailure = !mapSearchCenter && !fix && here.kind === 'unavailable';
  const status =
    active && (locateAttempt > 0 || reportStartupFailure) ? locationRequestStatus(here) : 'idle';
  const locationProblemKey = locationProblemMessageKey(status);
  const coarseGrant = Boolean(precision && fix?.approximatePermission && observedFix);
  const openLocationSettings = useLocationSettingsRetry(status, locate, coarseGrant);
  let locationText = locationProblemKey ? t(locationProblemKey) : undefined;
  if (observedFix?.mapDisplayOnly)
    locationText = [lastArea.text, precision?.screen].filter(Boolean).join(' ');
  else if (status === 'locating' && here.kind === 'locating') {
    locationText = t(here.previous?.cached ? 'map.location.recent' : 'map.location.locating');
  } else if (here.kind === 'ok') {
    if (precision) {
      locationText = [here.cached && t('map.location.recent'), precision.screen]
        .filter(Boolean)
        .join(' ');
    } else if (here.cached && locateAttempt > 0) {
      locationText = t('map.location.recent');
    }
  }
  const locationSpeech = precision
    ? locationText?.replace(precision.screen, precision.speech)
    : locationText;
  useLocationAnnouncement(
    active,
    locateAttempt,
    here.kind,
    locationSpeech,
    observedFix && precision && `${markerState}-${precision.group}`,
  );
  const centerOnLocation = recenteredOnLocation && !mapSearchCenter && locationPoint !== undefined;
  const stationActionsInPeek = stackStationActions;
  const stationActions =
    subway && !choosingStop ? (
      <View
        style={{
          flexDirection: stackStationActions ? 'column' : 'row',
          flexWrap: stackStationActions ? 'nowrap' : 'wrap',
          gap: space['2'],
        }}
      >
        <View style={{ flex: 1, minWidth: 120 }}>
          <Button
            testID="subway-home-search"
            label={t('station.search')}
            variant={railStation ? 'secondary' : 'primary'}
            leadingIcon={(tone) => <Icon name="magnify" size={20} tone={tone} />}
            onPress={searchStations}
          />
        </View>
        {railStation ? (
          <View style={{ flex: stackStationActions ? 1 : 1.25, minWidth: 176 }}>
            <Button
              testID="subway-home-directions"
              label={t('station.go')}
              leadingIcon={(tone) => <Icon name="directions" size={20} tone={tone} />}
              onPress={walkToStation}
            />
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <View
      testID="transit-home"
      style={{ flex: 1, overflow: 'hidden', backgroundColor: colorAt('surface.map-base') }}
      onLayout={(event) => setScreenHeight(event.nativeEvent.layout.height)}
    >
      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        onLayout={(event) => setTopHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 5,
          gap: space['2'],
        }}
      >
        <View style={mapSearchRowStyle}>
          <SearchPill
            testID="bus-destination"
            label={mapSearchCenter?.name ?? destination?.name ?? t('bus.home.destination')}
            accessibilityLabel={`${t('trip.destination')}, ${mapSearchCenter?.name ?? destination?.name ?? t('bus.home.destination')}`}
            wrapLabel={stackStationActions}
            onPress={pickDestination}
          />
          <RoundAction
            testID="bus-find"
            icon="directions"
            label={t('home.route')}
            accessibilityLabel={
              subway ? t('station.find_route') : `${t('bus.find')}, ${tSpeech('bus.search_scope')}`
            }
            onPress={() => {
              if (fix && locationForLookup) rememberRouteOrigin(fix);
              openTripPlanner(subway ? 'subway' : 'transit');
            }}
          />
        </View>
        {locationText ? (
          <View
            pointerEvents="box-none"
            style={{ alignItems: 'flex-end', paddingHorizontal: space['4'] }}
          >
            <View
              style={{
                padding: space['2'],
                borderRadius: radius.inner,
                backgroundColor: colorAt('surface.card'),
                gap: space['1'],
              }}
            >
              <AppText
                variant="label"
                accessibilityLabel={locationSpeech}
                accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
              >
                {locationText}
              </AppText>
              {openLocationSettings ? (
                <Button
                  testID="bus-open-location-settings"
                  variant="secondary"
                  label={t(locationSettingsLabelKey(status, coarseGrant))}
                  onPress={() => void openLocationSettings().catch(() => announce(locationText))}
                />
              ) : null}
              <LocationFailureDetails here={here} />
            </View>
          </View>
        ) : null}
      </SafeAreaView>

      <MapLocateButton
        testID="bus-home-locate"
        sheetHeight={sheetMotion}
        sheetHiddenProgress={presentation.progress}
        busy={locateAttempt > 0 && here.kind === 'locating'}
        onPress={locate}
      />

      <MapView
        scene={scene}
        center={stationCenter ?? nearbyCenter}
        recenterKey={recenterKey}
        onMarkerPress={subway ? selectStation : selectVehicle}
        onMapPress={handleMapPress}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onAvailabilityChange={handleMapAvailability}
        summary={[
          t(subway ? 'station.nearby' : 'bus.nearby_stops.speech'),
          ...(vehicleMarkers.length ? [t('bus.vehicles.live', { n: vehicleMarkers.length })] : []),
          ...(mapVehicles.some((vehicle) => vehicle.estimated)
            ? [t('bus.vehicles.estimated_note')]
            : []),
        ].join(' ')}
        overlayInsetTop={Math.max(MAP_TOP_CLEARANCE, topHeight)}
        overlayInsetBottom={mapUncovered ? 0 : sheetTargetHeight || visibleSheetHeight}
        onlineMapBottomInset={mapUncovered ? 0 : onlineSheetHeight}
        centerInVisibleArea={!stationCenter && (Boolean(mapSearchCenter?.name) || centerOnLocation)}
        preserveCamera={browsingMap || (lastArea.expired && !mapSearchCenter && !stationCenter)}
        hideZoomControls
        keepScreenPositionOnResize
        style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      />
      <Sheet
        testID="bus-home-sheet"
        title={t('bus.title')}
        expanded={expanded}
        onExpandedChange={changeExpanded}
        lowered={lowered}
        onLoweredChange={setLowered}
        onLoweredHeight={setLoweredHeight}
        initialCollapsedHeight={SHEET_DEFAULT_HEIGHT}
        collapsedBodyHeight={subway ? 0 : arrivalPreviewHeight}
        expandedBodyMinHeight={
          subway || choosingStop || vehiclePanel ? 0 : arrivals.length * ARRIVAL_CARD_MIN_HEIGHT
        }
        maxCollapsedHeight={maxSheetHeight - size['touch-min-android-dp']}
        bodyKey={choosingStop ? 'stop-selection' : (vehiclePanel?.marker.id ?? mode)}
        onCollapsedHeight={setSheetHeight}
        onTargetHeightChange={setSheetTargetHeight}
        animatedHeight={sheetMotion}
        maxHeight={maxSheetHeight}
        presentation={presentation}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
        peek={
          <View style={{ gap: space['2'] }}>
            {subwayAvailable ? (
              <View
                accessibilityRole="tablist"
                accessibilityLabel={t('transit.compare.filters')}
                style={{
                  flexDirection: 'row',
                  gap: space['1'],
                  padding: space['1'],
                  borderRadius: radius.control,
                  backgroundColor: colorAt('surface.chip'),
                }}
              >
                {MODES.map(({ value, label, icon }) => {
                  const selected = mode === value;
                  const tone = selected ? 'brand.route-ink' : 'ink.600';
                  return (
                    <Pressable
                      key={value}
                      testID={`transit-home-mode-${value}`}
                      accessibilityRole="tab"
                      accessibilityLabel={t(label)}
                      accessibilityState={{ selected }}
                      aria-selected={selected}
                      onPress={() => selectMode(value)}
                      style={({ pressed }) => ({
                        flex: 1,
                        minWidth: 0,
                        minHeight: size['touch-min-android-dp'],
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: space['2'],
                        paddingHorizontal: space['2'],
                        paddingVertical: space['1'],
                        borderRadius: radius.inner,
                        borderWidth: 1,
                        borderColor: colorAt(selected ? 'brand.route' : 'surface.chip'),
                        backgroundColor: colorAt(
                          selected
                            ? 'surface.selected'
                            : pressed
                              ? 'surface.sunken'
                              : 'surface.chip',
                        ),
                      })}
                    >
                      <Icon name={icon} size={20} tone={tone} />
                      <AppText variant="label" tone={tone} weight={selected ? 700 : 600}>
                        {t(label)}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <StopPicker
              mode={mode}
              station={station}
              locating={lookupCenter === undefined}
              needsAccurateLocation={needsAccurateLocation}
              distanceBasis={stopDistanceBasis}
              onSelect={toggleStopSelection}
              expanded={choosingStop}
            />
            {stationActionsInPeek ? stationActions : null}
            {!subway && !choosingStop && !vehiclePanel ? (
              <BusArrivalHeader
                lowFloorOnly={lowFloorOnly}
                wheelchair={wheelchair}
                onLowFloorChange={(next) =>
                  void setBusLowFloorPreference(next).catch(() => announce(t('onb.save_failed')))
                }
              />
            ) : null}
          </View>
        }
        footer={
          choosingStop ? undefined : subway ? (
            stationActionsInPeek ? undefined : (
              stationActions
            )
          ) : (
            <Button
              testID="bus-recognize-open"
              label={t('bus.recognize.title')}
              labelSuffix={t('bus.recognize.entry')}
              leadingIcon={(tone) => <Icon name="camera-outline" size={20} tone={tone} />}
              onPress={() => router.push('/bus/recognize')}
            />
          )
        }
      >
        {showSubwayArrivals ? (
          <SubwayArrivals
            key={railStation.id}
            stationLines={railStation.lines}
            arrivals={subwayArrivals}
            active={subwayArrivalsActive && !mapUncovered}
            onRetry={retrySubwayArrivals}
          />
        ) : null}
        {vehiclePanel ? (
          <VehicleInfoCard vehicle={vehiclePanel} onClose={closeVehicleSelection} />
        ) : null}
        {!subway && !choosingStop && !vehiclePanel ? (
          <View
            onLayout={(event) => {
              if (!expanded) {
                setArrivalPreviewHeight(
                  Math.ceil(event.nativeEvent.layout.height) + space['1'] + space['2'],
                );
              }
            }}
          >
            <BusArrivalList
              board={board}
              arrivals={visibleArrivals}
              active={active && !mapUncovered && !lowered}
              needsAccurateLocation={needsAccurateLocation}
              lowFloorOnly={lowFloorOnly}
            />
          </View>
        ) : null}
        {choosingStop && stopChoices.length > 0 ? (
          <View style={{ gap: space['2'] }}>
            {stopDistanceBasis ? (
              <AppText variant="caption" tone="ink.600">
                {stopDistanceBasis}
              </AppText>
            ) : null}
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t(subway ? 'station.select' : 'bus.home.stop_select')}
            >
              {stopChoices.map((stop) => {
                const selected = !stopSelection.candidateIds && station?.id === stop.id;
                const { distance, lines, code } = stopDetails(stop);
                const details = [code, !subway && lines].filter(Boolean).join(' · ');
                return (
                  <Pressable
                    key={stop.id}
                    testID={`${mode}-home-stop-${stop.id}`}
                    accessibilityRole="radio"
                    accessibilityLabel={[stop.name, code, lines, stopDistanceBasis, distance.speech]
                      .filter(Boolean)
                      .join(', ')}
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    onPress={() => selectStation(stop.id)}
                    style={({ pressed }) => ({
                      minHeight: size['touch-min-android-dp'],
                      padding: space['2'],
                      gap: space['2'],
                      flexDirection: 'row',
                      alignItems: 'center',
                      borderRadius: radius.inner,
                      backgroundColor: colorAt(
                        selected || pressed ? 'surface.selected' : 'surface.card',
                      ),
                    })}
                  >
                    <Icon
                      name={selected ? 'radiobox-marked' : 'radiobox-blank'}
                      size={22}
                      tone={selected ? 'brand.route-ink' : 'ink.600'}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
                      <AppText variant="label" weight={selected ? 700 : 500}>
                        {stop.name}
                      </AppText>
                      {subway && stop.lines?.length ? (
                        <SubwayLineLabels lines={stop.lines} />
                      ) : null}
                      {details ? (
                        <AppText variant="caption" tone="ink.600">
                          {details}
                        </AppText>
                      ) : null}
                    </View>
                    <AppText
                      variant="label"
                      tone="ink.600"
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {distance.screen}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        {subway && !choosingStop && railStation?.guide ? (
          <LinkRow
            icon="information-outline"
            title={t('station.guide')}
            detail={railStation.name}
            onPress={openStationGuide}
          />
        ) : null}
        {subway && !choosingStop && railStation ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space['2'] }}>
            <Icon name="wheelchair-accessibility" size={18} tone="ink.600" />
            <AppText
              testID="subway-home-access"
              variant="label"
              tone="ink.600"
              style={{ flex: 1, minWidth: 0 }}
            >
              {t('transit.compare.subway_access_note')}
            </AppText>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

function BusArrivalHeader({
  lowFloorOnly,
  wheelchair,
  onLowFloorChange,
}: {
  lowFloorOnly: boolean;
  wheelchair: boolean;
  onLowFloorChange: (value: boolean) => void;
}) {
  const filterLabel = t(wheelchair ? 'bus.home.low_floor_required' : 'bus.home.low_floor_only');
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: space['2'],
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'], flexShrink: 1 }}>
        <Icon name="bus-clock" size={20} tone="brand.route-ink" />
        <AppText variant="headline" accessibilityRole="header" style={{ flexShrink: 1 }}>
          {t('bus.home.arrivals')}
        </AppText>
      </View>
      <Pressable
        testID="bus-low-floor-filter"
        accessibilityRole="switch"
        accessibilityLabel={filterLabel}
        accessibilityState={{ checked: lowFloorOnly, disabled: wheelchair }}
        aria-checked={lowFloorOnly}
        aria-disabled={wheelchair}
        disabled={wheelchair}
        {...spaceActivationKeys}
        onPress={() => onLowFloorChange(!lowFloorOnly)}
        style={({ pressed }) => ({
          maxWidth: '100%',
          minHeight: size['touch-min-android-dp'],
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: colorAt(lowFloorOnly ? 'brand.route' : 'line.control'),
          backgroundColor: colorAt(
            lowFloorOnly ? 'surface.selected' : pressed ? 'surface.sunken' : 'surface.card',
          ),
          paddingHorizontal: space['3'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: space['2'],
        })}
      >
        <Icon
          name={lowFloorOnly ? 'check' : 'bus'}
          size={20}
          tone={lowFloorOnly ? 'brand.route' : 'ink.600'}
        />
        <AppText variant="label" weight={600} style={{ flexShrink: 1 }}>
          {filterLabel}
        </AppText>
      </Pressable>
    </View>
  );
}

function BusArrivalList({
  board,
  arrivals,
  active,
  needsAccurateLocation,
  lowFloorOnly,
}: {
  board: Board;
  arrivals: readonly Arrival[];
  active: boolean;
  needsAccurateLocation: boolean;
  lowFloorOnly: boolean;
}) {
  const { station, arrivalsStatus, stopsStatus, localStops, refresh } = board;
  const visible = arrivalsStatus === 'live' && arrivals.length > 0;
  let status = t('bus.home.arrival_loading');
  if (needsAccurateLocation) status = t('bus.home.select_lookup_area');
  else if (stopsStatus === 'error') status = t('bus.home.stop_error');
  else if (!station)
    status = t(stopsStatus === 'ready' ? 'bus.home.stop_empty' : 'bus.home.stop_loading');
  else if (arrivalsStatus === 'unconfigured') status = t('bus.home.arrival_unconfigured');
  else if (arrivalsStatus === 'unavailable' || arrivalsStatus === 'offline')
    status = t('bus.home.arrival_unavailable');
  else if (arrivalsStatus === 'error') status = t('bus.home.arrival_error');
  else if (arrivalsStatus === 'none' || arrivalsStatus === 'live')
    status = t(lowFloorOnly ? 'bus.home.low_floor_arrival_unknown' : 'bus.home.arrival_none');

  const retry =
    localStops ||
    stopsStatus === 'error' ||
    arrivalsStatus === 'error' ||
    arrivalsStatus === 'unavailable';
  return (
    <View testID="bus-home-arrivals" style={{ gap: space['2'] }}>
      {visible ? (
        <ArrivalCards arrivals={arrivals} fetchedAt={board.arrivalFetchedAt} running={active} />
      ) : (
        <TransitNotice
          testID="bus-arrivals-status"
          icon={stopsStatus === 'error' ? 'information-outline' : 'clock-outline'}
          text={status}
          onRetry={retry ? refresh : undefined}
        />
      )}
    </View>
  );
}

function TransitNotice({
  testID,
  icon,
  text,
  onRetry,
}: {
  testID?: string;
  icon: IconName;
  text: string;
  onRetry?: (() => void) | undefined;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        minHeight: size['touch-min-android-dp'],
        paddingLeft: space['3'],
        paddingRight: onRetry ? space['1'] : space['3'],
        borderRadius: radius.inner,
        backgroundColor: colorAt('surface.sunken'),
      }}
    >
      <Icon name={icon} size={18} tone="ink.600" />
      <AppText
        testID={testID}
        variant="label"
        tone="ink.600"
        accessibilityLiveRegion="polite"
        style={{ flex: 1, minWidth: 0, paddingVertical: space['2'] }}
      >
        {text}
      </AppText>
      {onRetry ? (
        <Pressable
          testID="bus-arrivals-retry"
          accessibilityRole="button"
          accessibilityLabel={t('bus.retry')}
          onPress={onRetry}
          style={{
            width: size['touch-min-android-dp'],
            height: size['touch-min-android-dp'],
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: radius.inner,
          }}
        >
          {({ pressed }) => (
            <View
              style={{
                width: space['8'],
                height: space['8'],
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.pill,
                backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
              }}
            >
              <Icon name="refresh" size={18} tone="brand.route-ink" />
            </View>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

function stopDetails(stop: TransitStop) {
  return {
    distance: distanceText(stop.distanceM),
    lines: stop.lines?.join(', '),
    code: stop.stopCode ? t('bus.home.stop_number', { number: stop.stopCode }) : '',
  };
}

function StopPicker({
  mode,
  station,
  locating,
  needsAccurateLocation,
  distanceBasis,
  expanded,
  onSelect,
}: {
  mode: TransitMode;
  station: TransitStop | null | undefined;
  locating: boolean;
  needsAccurateLocation: boolean;
  distanceBasis: string;
  expanded: boolean;
  onSelect: () => void;
}) {
  const subway = mode === 'subway';
  if (!station) {
    return subway ? (
      <TransitNotice
        icon="subway-variant"
        text={t(
          needsAccurateLocation
            ? 'bus.home.select_lookup_area'
            : locating
              ? 'map.location.locating'
              : 'station.nearby_empty',
        )}
      />
    ) : null;
  }
  const { distance, lines, code } = stopDetails(station);
  const actionLabel = t(subway ? 'station.select' : 'bus.home.stop_select');
  const meta = [distanceBasis, distance.screen, code].filter(Boolean).join(' · ');
  const speech = [actionLabel, station.name, code, lines, distanceBasis, distance.speech]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      testID={subway ? 'subway-nearby-stations' : 'bus-nearby-stops'}
      accessibilityRole="button"
      accessibilityLabel={expanded ? `${actionLabel}, ${t('bus.home.stop_close')}` : speech}
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={onSelect}
      style={({ pressed }) => ({
        minHeight: size['touch-min-android-dp'],
        padding: space['2'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt(expanded ? 'brand.route' : 'line.card'),
        backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
      })}
    >
      <IconTile icon={subway ? 'subway-variant' : 'bus-stop'} />
      <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
        <AppText variant="label" weight={700}>
          {expanded ? actionLabel : station.name}
        </AppText>
        {!expanded ? (
          <>
            {subway && station.lines?.length ? (
              <SubwayLineLabels lines={station.lines} />
            ) : lines ? (
              <AppText variant="label" tone="brand.route-ink">
                {lines}
              </AppText>
            ) : null}
            <AppText variant="caption" tone="ink.600">
              {meta}
            </AppText>
          </>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['1'] }}>
        <AppText variant="caption" weight={700} tone="brand.route-ink">
          {t(expanded ? 'bus.home.stop_close' : 'bus.home.stop_change')}
        </AppText>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} tone="brand.route-ink" />
      </View>
    </Pressable>
  );
}

function countdownSeconds(arrival: Arrival): number {
  return Math.max(
    arrival.eta_precision === 'seconds' ? arrival.eta_seconds : 0,
    arrival.low_floor !== true && arrival.low_floor_eta_precision === 'seconds'
      ? (lowFloorEta(arrival) ?? 0)
      : 0,
  );
}

const ArrivalCards = memo(function ArrivalCards({
  arrivals,
  fetchedAt,
  running,
}: {
  arrivals: readonly Arrival[];
  fetchedAt: string | null | undefined;
  running: boolean;
}) {
  const capturedAt = fetchedAt ? Date.parse(fetchedAt) : NaN;
  const { rows, longestCountdown } = useMemo(() => {
    const rows = arrivals.map((arrival) => ({ arrival, seconds: countdownSeconds(arrival) }));
    return { rows, longestCountdown: Math.max(0, ...rows.map(({ seconds }) => seconds)) };
  }, [arrivals]);
  const now = useArrivalClock(
    running && Number.isFinite(capturedAt) && longestCountdown > 0,
    capturedAt,
    capturedAt + longestCountdown * 1000,
  );
  const elapsed = Number.isFinite(capturedAt)
    ? Math.max(0, Math.floor((now - capturedAt) / 1000))
    : 0;
  return (
    <View style={{ gap: space['2'] }}>
      {rows.map(({ arrival, seconds }) => (
        <ArrivalCard
          key={JSON.stringify([arrival.route_id, arrival.stop_sequence ?? arrival.direction])}
          arrival={arrival}
          elapsed={Math.min(elapsed, seconds)}
        />
      ))}
    </View>
  );
});

const ArrivalCard = memo(function ArrivalCard({
  arrival,
  elapsed,
}: {
  arrival: Arrival;
  elapsed: number;
}) {
  const route = t('bus.home.route_number', { route: arrival.route_no });
  const eta = arrivalEta(arrival.eta_seconds, arrival.eta_precision, elapsed);
  const floor = t(
    arrival.low_floor === true
      ? 'bus.low_floor'
      : arrival.low_floor === false
        ? 'bus.low_floor_no'
        : 'bus.low_floor_unknown',
  );
  const nextLowFloor = lowFloorEta(arrival);
  const next =
    arrival.low_floor !== true && nextLowFloor !== null
      ? arrivalEta(nextLowFloor, arrival.low_floor_eta_precision, elapsed)
      : null;
  return (
    <View
      testID={`bus-arrival-${arrival.route_id}`}
      accessible
      accessibilityLabel={[
        route,
        arrival.direction,
        eta.speech,
        floor,
        next ? tSpeech('bus.home.low_floor_eta', { eta: next.speech }) : null,
      ]
        .filter(Boolean)
        .join(', ')}
      style={{
        minHeight: ARRIVAL_CARD_MIN_HEIGHT,
        gap: space['1'],
        paddingHorizontal: space['3'],
        paddingVertical: space['2'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: space['1'],
        }}
      >
        <AppText variant="headline" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>
          {route}
        </AppText>
        <View
          style={{
            maxWidth: '100%',
            borderRadius: radius.pill,
            backgroundColor: colorAt('surface.selected'),
            paddingHorizontal: space['2'],
            paddingVertical: space['1'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: space['1'],
          }}
        >
          <Icon name="clock-outline" size={16} tone="brand.route-ink" />
          <AppText
            variant="label"
            tone="brand.route-ink"
            weight={700}
            style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}
          >
            {eta.screen}
          </AppText>
        </View>
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: space['3'],
          rowGap: space['1'],
        }}
      >
        {arrival.direction ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['1'],
              maxWidth: '100%',
            }}
          >
            <Icon name="map-marker-outline" size={16} tone="ink.600" />
            <AppText variant="label" tone="ink.600" style={{ minWidth: 0, flexShrink: 1 }}>
              {arrival.direction}
            </AppText>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['1'] }}>
          {arrival.low_floor === true ? (
            <Icon name="wheelchair-accessibility" size={16} tone="brand.route-ink" />
          ) : null}
          <AppText
            testID={`bus-arrival-floor-${arrival.route_id}`}
            variant="caption"
            tone={arrival.low_floor === true ? 'brand.route-ink' : 'ink.600'}
            style={{ flexShrink: 1 }}
          >
            {floor}
          </AppText>
        </View>
      </View>
      {next ? (
        <AppText variant="label" tone="brand.route-ink">
          {t('bus.home.low_floor_eta', { eta: next.screen })}
        </AppText>
      ) : null}
    </View>
  );
});
