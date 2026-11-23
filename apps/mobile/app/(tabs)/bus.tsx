import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { DEFAULT_MAP_CENTER, type LatLng, type MapPress, type MapScene } from '@modu/ui/map';
import { AppText, Button } from '@modu/ui/native';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { arrivalEta } from '../../src/features/bus/arrival-estimate.ts';
import { useArrivalClock } from '../../src/features/bus/useArrivalClock.ts';
import { useNearbyArrivals } from '../../src/features/bus/useNearbyArrivals.ts';
import { MAX_FACILITY_LOCATION_ERROR_M } from '../../src/features/map/api.ts';
import { busStopsAtTap } from '../../src/features/map/bus-stop-tap.ts';
import { homeScene } from '../../src/features/map/favorites-scene.ts';
import { distanceText } from '../../src/features/map/geo.ts';
import { useHere } from '../../src/features/map/here.ts';
import { MapView } from '../../src/features/map/MapView.tsx';
import { useMapDragSheet } from '../../src/features/map/useMapDragSheet.ts';
import { rememberRouteOrigin } from '../../src/features/routes/request.ts';
import { tripStore, useTrip } from '../../src/features/search/stores.ts';
import { openTripPlanner } from '../../src/features/search/trip-navigation.ts';
import { useSettings, wheelchairMode } from '../../src/features/settings/index.ts';
import { stationSession } from '../../src/features/stations/stations.ts';
import { SubwayArrivals } from '../../src/features/stations/SubwayArrivals.tsx';
import {
  searchOfflineSubwayStations,
  searchSubwayStations,
  type SubwayStation,
} from '../../src/features/stations/subway.ts';
import { announce } from '../../src/platform/a11y.ts';
import { FloatButton } from '../../src/ui/FloatButton.tsx';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';
import { IconTile, LinkRow } from '../../src/ui/ListRow.tsx';
import { mapSearchRowStyle, RoundAction, SearchPill } from '../../src/ui/SearchPill.tsx';
import { Sheet, SheetSection } from '../../src/ui/Sheet.tsx';

type Board = ReturnType<typeof useNearbyArrivals>;
type Arrival = Board['arrivals'][number];
type TransitStop = Board['stops'][number] & { lines?: readonly string[] };
type TransitMode = 'bus' | 'subway';
type StopSelection = { returnExpanded: boolean; candidateIds?: string[] };
const MODES = [
  { value: 'bus', label: 'transit.compare.bus', icon: 'bus' },
  { value: 'subway', label: 'transit.compare.subway', icon: 'subway-variant' },
] as const;
const ARRIVALS_IN_PEEK = 2;
const MAP_TOP_CLEARANCE = 122;
const SHEET_DEFAULT_HEIGHT = 260;
const EMPTY_SUBWAY_STATIONS: SubwayStation[] = [];

export default function BusHome() {
  const { settings } = useSettings();
  const { destination } = useTrip();
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<TransitMode>('bus');
  const [locateAttempt, setLocateAttempt] = useState(0);
  const [recenterKey, setRecenterKey] = useState(0);
  const [stopSearchCenter, setStopSearchCenter] = useState<LatLng>();
  const [stationId, setStationId] = useState<string>();
  const [stopSelection, setStopSelection] = useState<StopSelection>();
  const [subwayStationId, setSubwayStationId] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [lowFloorFilter, setLowFloorFilter] = useState(false);
  const wheelchair = wheelchairMode(settings);
  const lowFloorOnly = wheelchair || lowFloorFilter;
  const [screenHeight, setScreenHeight] = useState(640);
  const [sheetHeight, setSheetHeight] = useState(SHEET_DEFAULT_HEIGHT);
  const [arrivalPreviewHeight, setArrivalPreviewHeight] = useState(0);
  const arrivalPreviewLimit = screenHeight < 720 ? 1 : ARRIVALS_IN_PEEK;
  useFocusEffect(
    useCallback(() => {
      setActive(true);
      return () => setActive(false);
    }, []),
  );

  const here = useHere(locateAttempt, active);
  const fix = here.kind === 'ok' ? here : here.kind === 'locating' ? here.previous : undefined;
  const me = useMemo(() => (fix ? { lat: fix.lat, lng: fix.lng } : undefined), [fix]);
  const subway = mode === 'subway';
  const railMe =
    typeof fix?.accuracyM === 'number' && fix.accuracyM > MAX_FACILITY_LOCATION_ERROR_M
      ? undefined
      : me;
  const mapLocation = railMe;
  const railCenter = railMe ?? DEFAULT_MAP_CENTER;
  const busCenter = stopSearchCenter ?? mapLocation ?? DEFAULT_MAP_CENTER;
  const stopDistanceBasis = stopSearchCenter
    ? t('bus.home.map_center')
    : mapLocation
      ? ''
      : t('bus.home.map_base');
  const board = useNearbyArrivals({
    center: busCenter,
    stationId,
    active: active && !subway,
  });
  const loadingBoard =
    !subway && (board.stopsStatus === 'loading' || board.arrivalsStatus === 'loading');

  const { presentation, mapUncovered, onDragStart, onDragEnd } = useMapDragSheet(loadingBoard);
  const mapInset = mapUncovered ? 0 : sheetHeight;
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
  const [railResult, setRailResult] = useState<{
    center: typeof railCenter;
    stations: SubwayStation[];
  }>();
  const offlineStations = useMemo(
    () => (subway ? searchOfflineSubwayStations('', railCenter) : EMPTY_SUBWAY_STATIONS),
    [railCenter, subway],
  );
  useEffect(() => {
    if (!active || !subway) return undefined;
    const request = new AbortController();
    void searchSubwayStations('', railCenter, request.signal).then(
      (stations) => {
        if (!request.signal.aborted) setRailResult({ center: railCenter, stations });
      },
      () => undefined,
    );
    return () => request.abort();
  }, [active, railCenter, subway]);
  const railStations = railResult?.center === railCenter ? railResult.stations : offlineStations;
  const railStation =
    railStations.find((station) => station.id === subwayStationId) ?? railStations[0];
  const railStops = useMemo(
    () => railStations.map((station) => ({ ...station, distanceM: station.distance_m })),
    [railStations],
  );
  const stops: readonly TransitStop[] = subway ? railStops : board.stops;
  const choosingStop = stopSelection !== undefined;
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
    const base = homeScene([], mapLocation);
    if (!subway) return base;
    return {
      ...base,
      markers: [
        ...base.markers,
        ...railStops.map((stop) => ({
          id: stop.id,
          kind: stop.id === railStation?.id ? ('END' as const) : ('POINT' as const),
          position: { lat: stop.lat, lng: stop.lng },
          label: stop.name,
          interactive: true,
        })),
      ],
    };
  }, [mapLocation, railStation?.id, railStops, subway]);

  const selectStation = (id: string) => {
    const stop = stops.find((item) => item.id === id);
    if (!stop) return;
    if (subway) setSubwayStationId(id);
    else setStationId(id);
    setRecenterKey((value) => value + 1);
    setStopSelection(undefined);
    setExpanded(subway || expanded);
    announce(stop.name);
  };
  const toggleStopSelection = () => {
    if (stopSelection) {
      setExpanded(stopSelection.returnExpanded);
      setStopSelection(undefined);
    } else {
      setStopSelection({ returnExpanded: expanded });
      setExpanded(true);
    }
  };
  const handleMapPress = (press: MapPress) => {
    if (!active || subway || mapUncovered) return;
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
    setRecenterKey((value) => value + 1);
    setStopSelection(undefined);
    setExpanded(next === 'subway');
  };
  const pickDestination = () =>
    router.push(subway ? '/search?field=destination&mode=subway' : '/search?field=destination');
  const searchStations = () => router.push({ pathname: '/search-map', params: { tab: 'subway' } });
  const walkToStation = () => {
    if (!railStation) return;
    if (fix && railMe) rememberRouteOrigin(fix);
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
      if (stopSelection) {
        setExpanded(stopSelection.returnExpanded);
        setStopSelection(undefined);
      }
      if (subway) return;
      setStopSearchCenter(center);
      setStationId(undefined);
    },
    [onDragEnd, stopSelection, subway],
  );
  const locate = () => {
    setStopSearchCenter(undefined);
    setStationId(undefined);
    if (stopSelection) setExpanded(stopSelection.returnExpanded);
    setStopSelection(undefined);
    setSubwayStationId(undefined);
    setRecenterKey((value) => value + 1);
    setLocateAttempt((value) => value + 1);
  };
  const locateProblem =
    locateAttempt > 0 && (here.kind === 'denied' || here.kind === 'unavailable');
  const locationText = t(
    here.kind === 'denied'
      ? Platform.OS === 'web'
        ? 'map.location.web_denied'
        : 'map.location.denied'
      : 'search.current_location_failed',
  );

  return (
    <View
      testID="transit-home"
      style={{ flex: 1, overflow: 'hidden', backgroundColor: colorAt('surface.map-base') }}
      onLayout={(event) => setScreenHeight(event.nativeEvent.layout.height)}
    >
      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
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
            label={destination?.name ?? t('bus.home.destination')}
            accessibilityLabel={`${t('trip.destination')}, ${destination?.name ?? t('bus.home.destination')}`}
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
              if (fix && mapLocation) rememberRouteOrigin(fix);
              openTripPlanner(subway ? 'subway' : 'transit');
            }}
          />
        </View>
        <View
          pointerEvents="box-none"
          style={{ alignItems: 'flex-end', paddingHorizontal: space['4'], gap: space['2'] }}
        >
          <FloatButton
            testID="bus-home-locate"
            icon="crosshairs-gps"
            label={t('home.locate')}
            accessibilityLabel={tSpeech('home.locate')}
            busy={here.kind === 'locating'}
            onPress={locate}
          />
          {locateProblem ? (
            <AppText
              variant="label"
              accessibilityLiveRegion="polite"
              style={{
                padding: space['2'],
                borderRadius: radius.inner,
                backgroundColor: colorAt('surface.card'),
              }}
            >
              {locationText}
            </AppText>
          ) : null}
        </View>
      </SafeAreaView>

      <MapView
        scene={scene}
        center={stationCenter ?? (subway ? railCenter : busCenter)}
        recenterKey={recenterKey}
        onMarkerPress={subway ? selectStation : undefined}
        onMapPress={handleMapPress}
        onDragStart={onDragStart}
        onDragEnd={handleDragEnd}
        summary={t(subway ? 'station.nearby' : 'bus.nearby_stops.speech')}
        overlayInsetTop={MAP_TOP_CLEARANCE}
        overlayInsetBottom={mapInset}
        onlineMapBottomInset={mapInset}
        hideZoomControls={mapUncovered}
        keepScreenPositionOnResize
        style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      />

      <Sheet
        testID="bus-home-sheet"
        title={t('bus.title')}
        expanded={expanded}
        onExpandedChange={(next) => {
          setExpanded(next);
          if (!next) setStopSelection(undefined);
        }}
        collapsedBodyHeight={subway ? 0 : arrivalPreviewHeight}
        bodyKey={choosingStop ? 'stop-selection' : mode}
        onCollapsedHeight={setSheetHeight}
        maxHeight={Math.max(0, screenHeight - 88)}
        presentation={presentation}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
        peek={
          <View style={{ gap: space['2'] }}>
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
                        selected ? 'surface.selected' : pressed ? 'surface.sunken' : 'surface.chip',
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
            {subway ? (
              <SubwayPreview
                station={railStation}
                fromLocation={!!railMe}
                onSelect={toggleStopSelection}
                expanded={choosingStop}
              />
            ) : (
              <BusStopControls
                station={board.station}
                lowFloorOnly={lowFloorOnly}
                wheelchair={wheelchair}
                onLowFloorChange={setLowFloorFilter}
                distanceBasis={stopDistanceBasis}
                onSelect={toggleStopSelection}
                choosingStop={choosingStop}
              />
            )}
          </View>
        }
        footer={
          subway ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
              <View style={{ flex: 1, minWidth: 120 }}>
                <Button
                  testID="subway-home-search"
                  label={t('station.search')}
                  variant={railStation ? 'secondary' : 'primary'}
                  onPress={searchStations}
                />
              </View>
              {railStation ? (
                <View style={{ flex: 1, minWidth: 144 }}>
                  <Button
                    testID="subway-home-directions"
                    label={t('station.go')}
                    onPress={walkToStation}
                  />
                </View>
              ) : null}
            </View>
          ) : (
            <Button
              testID="bus-recognize-open"
              label={t('bus.recognize.title')}
              labelSuffix={t('bus.recognize.entry')}
              onPress={() => router.push('/bus/recognize')}
            />
          )
        }
      >
        {subway && railStation && !choosingStop ? (
          <SubwayArrivals station={railStation} active={active && expanded} />
        ) : null}
        {!subway && !choosingStop ? (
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
              arrivals={expanded ? arrivals : arrivals.slice(0, arrivalPreviewLimit)}
              active={active}
              lowFloorOnly={lowFloorOnly}
            />
          </View>
        ) : null}
        {choosingStop && stopChoices.length > 0 ? (
          <SheetSection title={t(subway ? 'station.select' : 'bus.home.stop_select')}>
            {!subway && stopDistanceBasis ? (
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
                const distance = distanceText(stop.distanceM);
                const lines = stop.lines?.join(', ');
                const code = stop.stopCode
                  ? t('bus.home.stop_number', { number: stop.stopCode })
                  : '';
                return (
                  <Pressable
                    key={stop.id}
                    testID={`${mode}-home-stop-${stop.id}`}
                    accessibilityRole="radio"
                    accessibilityLabel={[
                      stop.name,
                      code,
                      lines,
                      subway ? '' : stopDistanceBasis,
                      distance.speech,
                    ]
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
                    <View style={{ flex: 1 }}>
                      <AppText variant="label" weight={selected ? 700 : 500}>
                        {stop.name}
                      </AppText>
                      {code || lines ? (
                        <AppText variant="caption" tone="ink.600">
                          {[code, lines].filter(Boolean).join(' · ')}
                        </AppText>
                      ) : null}
                    </View>
                    <AppText variant="label" tone="ink.600">
                      {distance.screen}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </SheetSection>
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
          <AppText testID="subway-home-access" variant="label" tone="ink.600">
            {t('transit.compare.subway_access_note')}
          </AppText>
        ) : null}
      </Sheet>
    </View>
  );
}

function SubwayPreview({
  station,
  fromLocation,
  onSelect,
  expanded,
}: {
  station?: SubwayStation;
  fromLocation: boolean;
  onSelect: () => void;
  expanded: boolean;
}) {
  if (!station) {
    return <TransitNotice icon="subway-variant" text={t('station.nearby_empty')} />;
  }
  const distance = distanceText(station.distance_m);
  const basis = fromLocation ? '' : t('bus.home.map_base');
  const details = [...station.lines, basis, distance.screen].filter(Boolean).join(' · ');
  const speech = [t('station.select'), station.name, ...station.lines, basis, distance.speech]
    .filter(Boolean)
    .join(', ');
  return (
    <StopPicker
      testID="subway-nearby-stations"
      icon="subway-variant"
      name={station.name}
      meta={details}
      speech={speech}
      expanded={expanded}
      onSelect={onSelect}
    />
  );
}

function BusStopControls({
  station,
  lowFloorOnly,
  wheelchair,
  onLowFloorChange,
  distanceBasis,
  onSelect,
  choosingStop,
}: {
  station: Board['station'];
  lowFloorOnly: boolean;
  wheelchair: boolean;
  onLowFloorChange: (value: boolean) => void;
  distanceBasis: string;
  onSelect: () => void;
  choosingStop: boolean;
}) {
  if (!station) return null;
  const distance = distanceText(station.distanceM);
  const code = station.stopCode ? t('bus.home.stop_number', { number: station.stopCode }) : '';
  const label = t('bus.home.stop_select');
  return (
    <>
      <StopPicker
        testID="bus-nearby-stops"
        icon="bus-stop"
        name={station.name}
        actionLabel={label}
        meta={code || [distanceBasis, distance.screen].filter(Boolean).join(' · ')}
        speech={[label, station.name, code, distanceBasis, distance.speech]
          .filter(Boolean)
          .join(', ')}
        expanded={choosingStop}
        onSelect={onSelect}
      />
      {!choosingStop ? (
        <Pressable
          testID="bus-low-floor-filter"
          accessibilityRole="switch"
          accessibilityState={{ checked: lowFloorOnly, disabled: wheelchair }}
          aria-checked={lowFloorOnly}
          aria-disabled={wheelchair}
          disabled={wheelchair}
          onPress={() => onLowFloorChange(!lowFloorOnly)}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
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
            name={lowFloorOnly ? 'check' : 'wheelchair-accessibility'}
            size={20}
            tone={lowFloorOnly ? 'brand.route' : 'ink.600'}
          />
          <AppText variant="label" weight={600} style={{ flexShrink: 1 }}>
            {t(wheelchair ? 'bus.home.low_floor_required' : 'bus.home.low_floor_only')}
          </AppText>
        </Pressable>
      ) : null}
    </>
  );
}

function BusArrivalList({
  board,
  arrivals,
  active,
  lowFloorOnly,
}: {
  board: Board;
  arrivals: readonly Arrival[];
  active: boolean;
  lowFloorOnly: boolean;
}) {
  const { station, arrivalsStatus, stopsStatus, refresh } = board;
  const visible = arrivalsStatus === 'live' && arrivals.length > 0;
  let status = t('bus.home.arrival_loading');
  if (stopsStatus === 'error') status = t('bus.home.stop_error');
  else if (!station)
    status = t(stopsStatus === 'ready' ? 'bus.home.stop_empty' : 'bus.home.stop_loading');
  else if (arrivalsStatus === 'unavailable' || arrivalsStatus === 'offline')
    status = t('bus.home.arrival_unavailable');
  else if (arrivalsStatus === 'error') status = t('bus.home.arrival_error');
  else if (arrivalsStatus === 'none' || arrivalsStatus === 'live')
    status = t(lowFloorOnly ? 'bus.home.low_floor_arrival_unknown' : 'bus.home.arrival_none');

  const retry =
    stopsStatus === 'error' || arrivalsStatus === 'error' || arrivalsStatus === 'unavailable';
  return (
    <SheetSection title={t('bus.home.arrivals')} testID="bus-home-arrivals">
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
    </SheetSection>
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
          style={({ pressed }) => ({
            minWidth: size['touch-min-android-dp'],
            minHeight: size['touch-min-android-dp'],
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: radius.inner,
            backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
          })}
        >
          <Icon name="refresh" size={20} tone="brand.route-ink" />
        </Pressable>
      ) : null}
    </View>
  );
}

function StopPicker({
  testID,
  icon,
  name,
  actionLabel,
  meta,
  speech,
  expanded,
  onSelect,
}: {
  testID: string;
  icon: IconName;
  name: string;
  actionLabel?: string;
  meta: string;
  speech: string;
  expanded: boolean;
  onSelect: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={speech}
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
      <IconTile icon={icon} />
      <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
        <AppText variant="label" weight={700}>
          {name}
        </AppText>
        <AppText variant="caption" tone="ink.600">
          {meta}
        </AppText>
      </View>
      {actionLabel ? (
        <AppText variant="caption" weight={700} tone="brand.route-ink">
          {actionLabel}
        </AppText>
      ) : null}
      <Icon name={expanded ? 'chevron-up' : 'chevron-down'} tone="brand.route-ink" />
    </Pressable>
  );
}

function lowFloorEta(arrival: Arrival): number | null {
  return arrival.low_floor_eta_seconds ?? (arrival.low_floor === true ? arrival.eta_seconds : null);
}

function ArrivalCards({
  arrivals,
  fetchedAt,
  running,
}: {
  arrivals: readonly Arrival[];
  fetchedAt: string | null | undefined;
  running: boolean;
}) {
  const capturedAt = fetchedAt ? Date.parse(fetchedAt) : NaN;
  const secondsAvailable = arrivals.some(
    (arrival) =>
      arrival.eta_precision === 'seconds' || arrival.low_floor_eta_precision === 'seconds',
  );
  const now = useArrivalClock(
    running && secondsAvailable && Number.isFinite(capturedAt),
    capturedAt,
  );
  const elapsed = Number.isFinite(capturedAt)
    ? Math.max(0, Math.floor((now - capturedAt) / 1000))
    : 0;
  return (
    <View style={{ gap: space['2'] }}>
      {arrivals.map((arrival) => (
        <ArrivalCard
          key={JSON.stringify([arrival.route_id, arrival.stop_sequence ?? arrival.direction])}
          arrival={arrival}
          elapsed={elapsed}
        />
      ))}
    </View>
  );
}

function ArrivalCard({ arrival, elapsed }: { arrival: Arrival; elapsed: number }) {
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
        <AppText variant="headline" style={{ fontVariant: ['tabular-nums'] }}>
          {route}
        </AppText>
        <View
          style={{
            maxWidth: '100%',
            borderRadius: radius.pill,
            backgroundColor: colorAt('surface.selected'),
            paddingHorizontal: space['2'],
            paddingVertical: space['1'],
          }}
        >
          <AppText
            variant="label"
            tone="brand.route-ink"
            weight={700}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {eta.screen}
          </AppText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space['3'] }}>
        {arrival.direction ? (
          <AppText variant="label" tone="ink.600" style={{ minWidth: 0, flexShrink: 1 }}>
            {arrival.direction}
          </AppText>
        ) : null}
        <AppText
          testID={`bus-arrival-floor-${arrival.route_id}`}
          variant="caption"
          tone={arrival.low_floor === true ? 'brand.route-ink' : 'ink.600'}
        >
          {floor}
        </AppText>
      </View>
      {next ? (
        <AppText variant="label" tone="brand.route-ink">
          {t('bus.home.low_floor_eta', { eta: next.screen })}
        </AppText>
      ) : null}
    </View>
  );
}
