import { PLACE_QUERY_MAX, type Place } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, scaledFontSize, size, space, typeRole } from '@modu/ui';
import {
  DEFAULT_MAP_CENTER,
  EMPTY_SCENE,
  type LatLng,
  type MapPress,
  type MapScene,
} from '@modu/ui/map';
import { AppText, Button, fontFamilyFor, useTextScale } from '@modu/ui/native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { announce } from '../../platform/a11y.ts';
import { Chip } from '../../ui/Chip.tsx';
import { floatSurface, pill } from '../../ui/float.ts';
import { FloatButton } from '../../ui/FloatButton.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { searchPillStyle } from '../../ui/SearchPill.tsx';
import { choiceTabIndex, tablistKeys } from '../../ui/web-choice-keys.ts';
import { interestName } from '../facilities/present.ts';
import { rememberRouteOrigin } from '../routes/request.ts';
import { distanceParts, SEARCH_DEBOUNCE_MS, searchPlaces, shouldSearch } from '../search/places.ts';
import { PlaceSearchInput } from '../search/PlaceSearchInput.tsx';
import {
  PlaceVoiceButton,
  PlaceVoiceStatus,
  usePlaceVoiceInput,
} from '../search/PlaceVoiceInput.tsx';
import { favoritesStore, tripStore, useFavorites } from '../search/stores.ts';
import { stationSession } from '../stations/stations.ts';
import { isFacilityOutsideArea, MAX_FACILITY_LOCATION_ERROR_M } from './api.ts';
import { BusRouteSearch } from './BusRouteSearch.tsx';
import { busStopsAtTap } from './bus-stop-tap.ts';
import { distanceM } from './geo.ts';
import {
  locateOnce,
  useLocationSettingsRetry,
  type HereFix,
  type LocationRequestStatus,
} from './here.ts';
import { INTEREST_ICON } from './interest-icons.ts';
import { MapView, type MapFit } from './MapView.tsx';
import {
  MAP_FACILITY_INTERESTS,
  searchMapDiscover,
  searchMapStops,
  searchMapSubway,
  type MapFacilityFilter,
  type MapSearchResult,
  type StopSearchLandmark,
} from './map-search-results.ts';

const TABS = [
  { id: 'places', icon: 'map-marker-outline' },
  { id: 'discover', icon: 'compass-outline' },
  { id: 'bus', icon: 'bus' },
  { id: 'stops', icon: 'bus-stop' },
  { id: 'subway', icon: 'subway-variant' },
] as const satisfies readonly { id: string; icon: IconName }[];

type Tab = (typeof TABS)[number]['id'];
type Load<T> =
  | { items: T[]; offline?: boolean; landmark?: StopSearchLandmark }
  | { error: true; outsideArea?: boolean };
const FIT_DISTANCE_M = 5_000;
const NEARBY_STOP_LIST_LIMIT = 12;
const FACILITY_FILTERS = ['ALL', ...MAP_FACILITY_INTERESTS] as const;
const EMPTY_RESULTS: MapSearchResult[] = [];
const LOCATION_COPY = {
  locating: 'map.location.locating',
  denied: Platform.OS === 'web' ? 'map.location.web_denied' : 'map.location.denied',
  'services-disabled': 'map.location.services_disabled',
  failed: 'search.current_location_failed',
} as const;

const facilityFilterName = (filter: MapFacilityFilter) => {
  if (filter === 'ALL') return t('map.list.filter.all');
  return filter === 'COOLING_SHELTER' ? t('search.map.shelters') : interestName(filter);
};

const placeResult = (place: Place, showDistance: boolean): MapSearchResult => {
  const distance = showDistance ? distanceParts(place.distance_m) : null;
  return {
    id: place.place_id,
    name: place.name,
    detail: [place.address, distance && t(distance.key, distance.params)]
      .filter(Boolean)
      .join(' · '),
    address: place.address,
    lat: place.lat,
    lng: place.lng,
  };
};

export function MapSearchScreen() {
  const screenFocused = useIsFocused();
  const scale = useTextScale();
  const params = useLocalSearchParams<{ tab?: string; area?: string }>();
  const { items: favorites } = useFavorites();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const [mapHeight, setMapHeight] = useState(0);
  const [tab, setTab] = useState<Tab>(() =>
    params.tab === 'subway' || params.tab === 'discover' ? params.tab : 'places',
  );
  const [browseSuwon, setBrowseSuwon] = useState(params.area === 'suwon');
  const [facilityFilter, setFacilityFilter] = useState<MapFacilityFilter>('ALL');
  const [list, setList] = useState(false);
  const [tapStopIds, setTapStopIds] = useState<string[]>();
  const [selection, setSelection] = useState<string>();
  const [here, setHere] = useState<HereFix>();
  const [locationStatus, setLocationStatus] = useState<LocationRequestStatus>('idle');
  const [camera, setCamera] = useState<{
    key: number;
    pinned: boolean;
    center?: LatLng;
    fit?: MapFit;
    framed?: string;
  }>({
    key: 0,
    pinned: false,
  });
  const [attempt, setAttempt] = useState(0);
  const [places, setPlaces] = useState<{ q: string; result: Load<Place> }>();
  const [nearby, setNearby] = useState<{ key: string; result: Load<MapSearchResult> }>();
  const previousStopLandmark = useEffectEvent(() =>
    nearby?.key.startsWith('stops:') && 'items' in nearby.result
      ? nearby.result.landmark
      : undefined,
  );
  const keyword = query.trim();
  const active = shouldSearch(keyword);
  const subway = tab === 'subway';
  const stops = tab === 'stops';
  const searchMapPlaces = tab === 'places' || tab === 'discover';
  const baseCenter = useMemo(
    () => (here ? { lat: here.lat, lng: here.lng } : DEFAULT_MAP_CENTER),
    [here],
  );

  useEffect(() => {
    let current = true;
    void locateOnce(false, { requestPermission: false }).then((result) => {
      if (current && result.kind === 'ok') setHere((previous) => previous ?? result);
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (!screenFocused || !active || !searchMapPlaces) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchPlaces(keyword, baseCenter, undefined, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) setPlaces({ q: keyword, result });
        },
        () => {
          if (!controller.signal.aborted) setPlaces({ q: keyword, result: { error: true } });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, attempt, baseCenter, keyword, screenFocused, searchMapPlaces]);

  const placeLoad = active && places?.q === keyword ? places.result : undefined;
  const matchedPlace = placeLoad && 'items' in placeLoad ? placeLoad.items[0] : undefined;
  const lookingInSuwon = tab === 'discover' && !keyword && (browseSuwon || !here);
  const subwayInSuwon =
    subway &&
    (browseSuwon ||
      !here ||
      (here.accuracyM !== null && here.accuracyM > MAX_FACILITY_LOCATION_ERROR_M));
  const nearbyKeyword = subway || stops ? keyword : '';
  const locationTooUncertain =
    tab === 'discover' &&
    !keyword &&
    !browseSuwon &&
    here?.accuracyM !== undefined &&
    here.accuracyM !== null &&
    here.accuracyM > MAX_FACILITY_LOCATION_ERROR_M;
  const browseCenter = lookingInSuwon || subwayInSuwon ? DEFAULT_MAP_CENTER : baseCenter;
  const nearbyCenter =
    locationTooUncertain || (nearbyKeyword && !active)
      ? undefined
      : keyword && searchMapPlaces
        ? matchedPlace
        : browseCenter;
  const nearbyScope = `${tab}:${tab === 'discover' ? facilityFilter : ''}:`;
  const nearbyKey =
    nearbyCenter && `${nearbyScope}${nearbyKeyword}:${nearbyCenter.lat}:${nearbyCenter.lng}`;

  useEffect(() => {
    if (!screenFocused || !nearbyCenter || !nearbyKey || tab === 'places' || tab === 'bus')
      return undefined;
    const controller = new AbortController();
    const loadNearby = () => {
      const request =
        tab === 'subway'
          ? searchMapSubway(nearbyKeyword, nearbyCenter, controller.signal).then((items) => ({
              items,
            }))
          : tab === 'stops'
            ? searchMapStops(nearbyKeyword, nearbyCenter, controller.signal, previousStopLandmark())
            : searchMapDiscover(nearbyCenter, facilityFilter, controller.signal).then((items) => ({
                items,
              }));
      void request.then(
        (result) => {
          if (!controller.signal.aborted) setNearby({ key: nearbyKey, result });
        },
        (error: unknown) => {
          if (!controller.signal.aborted)
            setNearby({
              key: nearbyKey,
              result: { error: true, outsideArea: isFacilityOutsideArea(error) },
            });
        },
      );
    };
    const timer = nearbyKeyword ? setTimeout(loadNearby, SEARCH_DEBOUNCE_MS) : undefined;
    if (!nearbyKeyword) loadNearby();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, facilityFilter, nearbyCenter, nearbyKey, nearbyKeyword, screenFocused, tab]);

  const nearbyLoad = nearby?.key === nearbyKey ? nearby?.result : undefined;
  const landmark =
    tab === 'discover'
      ? matchedPlace?.name
      : nearbyLoad && 'items' in nearbyLoad
        ? nearbyLoad.landmark?.name
        : undefined;
  const resolveError = placeLoad && 'error' in placeLoad ? placeLoad : undefined;
  const load =
    tab === 'places' ? placeLoad : subway || stops || nearbyCenter ? nearbyLoad : resolveError;
  const lastLoad =
    tab === 'places'
      ? places?.result
      : nearby?.key.startsWith(nearbyScope)
        ? nearby.result
        : undefined;
  // Keep the painted pins through the next search. The list and its actions use only current results.
  const mapLoad = load ?? (active ? lastLoad : undefined);
  const mapResults = useMemo(() => {
    if (tab === 'bus' || !mapLoad || !('items' in mapLoad)) return EMPTY_RESULTS;
    return mapLoad.items.map((item) => ('place_id' in item ? placeResult(item, !!here) : item));
  }, [here, mapLoad, tab]);
  const results = load ? mapResults : EMPTY_RESULTS;
  const stalePins = mapLoad !== load;
  const listedResults = useMemo(
    () => (tab === 'stops' ? results.slice(0, NEARBY_STOP_LIST_LIMIT) : results),
    [results, tab],
  );
  const listResults = tapStopIds
    ? tapStopIds.flatMap((id) => {
        const item = results.find((result) => result.id === id);
        return item ? [item] : [];
      })
    : listedResults;
  const chosen = results.find((item) => item.id === selection);
  const chosenGuide = chosen?.stationGuide;
  const chosenSaved =
    chosen &&
    favorites.some(
      (favorite) =>
        favorite.name === chosen.name && favorite.lat === chosen.lat && favorite.lng === chosen.lng,
    );
  const center = camera.center ?? baseCenter;
  const showingList = list || tab === 'bus';

  const scene = useMemo<MapScene>(() => {
    const currentLocation = here
      ? [{ id: 'me', kind: 'ME' as const, position: here, label: t('map.me') }]
      : [];
    if (tab === 'stops') return { ...EMPTY_SCENE, markers: currentLocation };
    return {
      ...EMPTY_SCENE,
      markers: [
        ...mapResults.map((item, index) => ({
          id: item.id,
          kind:
            !stalePins && (item.id === selection || (!selection && index === 0))
              ? ('END' as const)
              : ('POINT' as const),
          position: { lat: item.lat, lng: item.lng },
          label: item.name,
          interactive: !stalePins,
          muted: stalePins,
        })),
        ...currentLocation,
      ],
    };
  }, [here, mapResults, selection, stalePins, tab]);
  const framing = useMemo(() => {
    const lead = listedResults[0];
    if (!lead) return undefined;
    const points = listedResults.filter((item) => distanceM(lead, item) <= FIT_DISTANCE_M);
    const coordinates = points.map(({ lat, lng }) => `${lat},${lng}`).sort();
    const key =
      tab === 'places' ? `places:${lead.lat},${lead.lng}` : `${tab}:${coordinates.join(';')}`;
    return { lead, points, key };
  }, [listedResults, tab]);
  // A refresh with the same map extents should also preserve the user's pan and zoom.
  if (framing && !camera.pinned && camera.framed !== framing.key) {
    const top = Math.max(46, headerHeight + space['5']);
    const { key, lead, points } = framing;
    const fitResults = tab !== 'places' && points.length > 1;
    if (!fitResults || mapHeight >= top + 120) {
      setCamera({
        ...camera,
        key: camera.key + 1,
        framed: key,
        center: { lat: lead.lat, lng: lead.lng },
        fit: fitResults ? { points, padding: { top, right: 62, bottom: 54, left: 48 } } : undefined,
      });
    }
  }

  const resumeResultCamera = () =>
    setCamera((prev) => (prev.pinned ? { ...prev, pinned: false } : prev));

  const updateQuery = (value: string) => {
    if (value === query) return;
    setQuery(value);
    setTapStopIds(undefined);
    setSelection(undefined);
    setCamera((prev) => ({ ...prev, center: prev.center ?? baseCenter, pinned: false }));
  };
  const voice = usePlaceVoiceInput((value) => {
    updateQuery(value);
    setList(true);
  });
  const enterQuery = (value: string) => {
    voice.clear();
    updateQuery(value);
  };
  const chooseTab = (next: Tab) => {
    if (next === tab) return;
    voice.clear();
    Keyboard.dismiss();
    setTab(next);
    setTapStopIds(undefined);
    setSelection(undefined);
    setList(false);
    resumeResultCamera();
  };
  const chooseResult = (item: MapSearchResult) => {
    voice.clear();
    Keyboard.dismiss();
    setTapStopIds(undefined);
    setSelection(item.id);
    setList(false);
    setCamera((prev) => ({
      ...prev,
      key: prev.key + 1,
      pinned: true,
      center: { lat: item.lat, lng: item.lng },
      fit: undefined,
      framed: undefined,
    }));
    announce(item.name);
  };
  const handleMapPress = (press: MapPress) => {
    if (tab !== 'stops' || showingList) return;
    const matches = busStopsAtTap(press, results);
    if (matches.length === 1) {
      chooseResult(matches[0]!);
    } else if (matches.length > 1) {
      Keyboard.dismiss();
      setTapStopIds(matches.map((item) => item.id));
      setSelection(undefined);
      setList(true);
      announce(t('search.results', { n: matches.length }));
    }
  };
  const locate = async () => {
    setTapStopIds(undefined);
    setLocationStatus('locating');
    if (Platform.OS !== 'web') announce(t('map.location.locating'));
    const result = await locateOnce(true);
    if (result.kind === 'ok') {
      setBrowseSuwon(false);
      setHere(result);
      setLocationStatus('idle');
      setCamera((prev) => ({
        ...prev,
        key: prev.key + 1,
        pinned: true,
        center: { lat: result.lat, lng: result.lng },
        fit: undefined,
        framed: undefined,
      }));
      announce(t('home.locate.done'));
    } else {
      const status =
        result.kind === 'denied'
          ? 'denied'
          : result.reason === 'services-disabled'
            ? 'services-disabled'
            : 'failed';
      setLocationStatus(status);
      if (Platform.OS !== 'web') announce(t(LOCATION_COPY[status]));
    }
  };
  const openLocationSettings = useLocationSettingsRetry(locationStatus, () => void locate());
  const locationMessage = locationStatus === 'idle' ? undefined : t(LOCATION_COPY[locationStatus]);
  const directions = (item: MapSearchResult) => {
    Keyboard.dismiss();
    const origin = tripStore.getState().origin;
    if (here && origin?.kind !== 'place') rememberRouteOrigin(here);
    if (!origin) {
      tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
    }
    tripStore.setField('destination', {
      kind: 'place',
      name: item.name,
      address: item.address,
      lat: item.lat,
      lng: item.lng,
    });
    router.navigate('/routes');
  };
  const savePlace = async (item: MapSearchResult) => {
    const saved = await favoritesStore.add({
      label: 'CUSTOM',
      name: item.name,
      address: item.address ?? '',
      lat: item.lat,
      lng: item.lng,
    });
    announce(t(saved ? 'search.favorite_added' : 'search.favorite_full'));
  };
  const retry = () => {
    if (placeLoad && 'error' in placeLoad) setPlaces(undefined);
    if (nearbyLoad && 'error' in nearbyLoad) setNearby(undefined);
    setAttempt((value) => value + 1);
  };
  const failed = load && 'error' in load;
  const outsideArea = !!(load && 'error' in load && load.outsideArea);
  const showCoverageAction = tab === 'discover' && (outsideArea || locationTooUncertain);
  const waiting = tab === 'places' ? active : !!nearbyCenter || (!subway && active && !placeLoad);
  let status = t('search.map.empty_nearby');
  if (locationTooUncertain) {
    status = t('map.facilities.location_uncertain');
  } else if (outsideArea) {
    status = t('map.facilities.coverage');
  } else if (failed) {
    status = t(tab === 'places' || !nearbyCenter ? 'place.search_failed' : 'map.list.failed');
  } else if (listResults.length) {
    status = t('search.results', { n: listResults.length });
  } else if (!load && waiting) {
    status = t('search.searching');
  } else if (keyword && !active) {
    status = t('search.min_chars');
  } else if (subway) {
    status = t(keyword ? 'search.map.subway_empty_search' : 'search.map.subway_empty_nearby');
  } else if (tab === 'places') {
    if (!active) status = t('search.example');
    else
      status = t(
        load && 'offline' in load && load.offline
          ? 'search.offline.no_results'
          : 'search.no_results',
      );
  } else if (tab === 'discover' && facilityFilter !== 'ALL' && nearbyCenter) {
    status = t('search.map.empty_facility', { name: facilityFilterName(facilityFilter) });
  }

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.card') }}
    >
      <View style={{ flex: 1 }}>
        <View
          testID="search-map-header"
          pointerEvents="box-none"
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
          style={{
            paddingTop: space['2'],
            paddingHorizontal: space['4'],
            paddingBottom: space['2'],
            gap: space['2'],
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 5,
            ...(showingList ? { backgroundColor: colorAt('surface.card') } : null),
          }}
        >
          <View
            pointerEvents="box-none"
            style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
          >
            <SearchIconButton
              testID="search-map-back"
              icon="arrow-left"
              label={t('search.back')}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/map'))}
              surface
            />
            <View
              testID="search-map-field"
              style={{
                ...searchPillStyle(),
                minWidth: 0,
                paddingRight: space['1'],
                ...(focused ? { borderColor: colorAt('focus.ring') } : null),
              }}
            >
              <Icon name="magnify" size={26} tone="ink.900" />
              <PlaceSearchInput
                testID="search-map-input"
                autoFocus={params.tab !== 'subway'}
                value={query}
                onChangeText={enterQuery}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onSubmitEditing={Keyboard.dismiss}
                placeholder={t(subway ? 'search.map.subway_placeholder' : 'search.map.placeholder')}
                placeholderTextColor={colorAt('ink.600')}
                accessibilityLabel={t('search.map.title')}
                accessibilityHint={t('search.voice.input_hint', { label: t('search.voice.start') })}
                autoCorrect={false}
                returnKeyType="search"
                maxLength={PLACE_QUERY_MAX}
                style={
                  {
                    flex: 1,
                    minWidth: 0,
                    minHeight: size['search-field'] - 4,
                    color: colorAt('ink.900'),
                    fontFamily: fontFamilyFor(600),
                    fontSize: scaledFontSize(typeRole('body').size, scale),
                    outlineStyle: 'none',
                  } as object
                }
              />
              {query ? (
                <SearchIconButton
                  testID="search-map-clear"
                  icon="close"
                  label={t('search.clear_input')}
                  onPress={() => enterQuery('')}
                />
              ) : null}
              <PlaceVoiceButton
                voice={voice}
                testID="search-map-voice"
                label={t('search.voice.start')}
              />
            </View>
          </View>
          <PlaceVoiceStatus voice={voice} testID="search-map-voice-status" />
          <View
            accessibilityRole="tablist"
            accessibilityLabel={t('search.map.title')}
            {...tablistKeys}
            style={{ flexDirection: 'row', gap: space['1'] }}
          >
            {TABS.map(({ id, icon }) => (
              <Pressable
                key={id}
                testID={`search-map-tab-${id}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === id }}
                aria-selected={tab === id}
                {...choiceTabIndex(tab === id)}
                onPress={() => chooseTab(id)}
                style={({ pressed }) => ({
                  ...pill(size['touch-min-android-dp'], false),
                  flex: 1,
                  minWidth: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingVertical: space['1'],
                  backgroundColor: colorAt(
                    tab === id || pressed ? 'surface.selected' : 'surface.card',
                  ),
                  borderColor: colorAt(tab === id ? 'brand.route' : 'line.card'),
                })}
              >
                <Icon name={icon} size={18} tone={tab === id ? 'brand.route' : 'ink.600'} />
                <AppText
                  variant="label"
                  weight={tab === id ? 700 : 500}
                  tone={tab === id ? 'brand.route-ink' : 'ink.600'}
                  style={{ textAlign: 'center' }}
                >
                  {t(`search.map.${id}`)}
                </AppText>
              </Pressable>
            ))}
          </View>
          {tab === 'discover' ? (
            <View
              accessibilityRole="tablist"
              accessibilityLabel={t('fac.chips')}
              {...tablistKeys}
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['1'] }}
            >
              {FACILITY_FILTERS.map((filter) => (
                <Chip
                  key={filter}
                  testID={`search-map-facility-${filter}`}
                  role="tab"
                  label={facilityFilterName(filter)}
                  accessibilityLabel={
                    filter === 'COOLING_SHELTER'
                      ? tSpeech('fac.interest.COOLING_SHELTER')
                      : undefined
                  }
                  selected={facilityFilter === filter}
                  {...choiceTabIndex(facilityFilter === filter)}
                  onPress={() => {
                    if (filter === facilityFilter) return;
                    Keyboard.dismiss();
                    setFacilityFilter(filter);
                    setSelection(undefined);
                    resumeResultCamera();
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View
          style={[
            StyleSheet.absoluteFill,
            { zIndex: 0, backgroundColor: colorAt('surface.map-base') },
          ]}
          onLayout={(event) => setMapHeight(event.nativeEvent.layout.height)}
        >
          <View
            importantForAccessibility={showingList ? 'no-hide-descendants' : 'auto'}
            accessibilityElementsHidden={showingList}
            aria-hidden={showingList}
            style={
              {
                flex: 1,
                ...(Platform.OS === 'web' && showingList ? { visibility: 'hidden' } : {}),
              } as ViewStyle
            }
          >
            <MapView
              scene={scene}
              center={center}
              fit={camera.fit}
              recenterKey={camera.key}
              overlayInsetTop={headerHeight}
              overlayInsetBottom={tab === 'bus' ? 0 : footerHeight}
              onlineMapBottomInset={tab === 'bus' ? 0 : footerHeight}
              centerInVisibleArea={Boolean(camera.center && !camera.fit)}
              hideZoomControls
              keepScreenPositionOnResize
              summary={t('search.map.title')}
              onMapPress={handleMapPress}
              onMarkerPress={
                tab === 'stops'
                  ? undefined
                  : (id) => {
                      const item = results.find((result) => result.id === id);
                      if (item) chooseResult(item);
                    }
              }
              style={{ flex: 1 }}
            />
            <View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                top: headerHeight,
                left: space['4'],
                right: space['4'],
                gap: space['2'],
                alignItems: 'flex-end',
              }}
            >
              <FloatButton
                testID="search-map-location"
                icon="crosshairs-gps"
                label={t('home.locate')}
                accessibilityLabel={tSpeech('home.locate')}
                onPress={() => void locate()}
                busy={locationStatus === 'locating'}
              />
              {locationMessage ? (
                <View
                  style={{
                    padding: space['2'],
                    borderRadius: radius.inner,
                    backgroundColor: colorAt('surface.card'),
                    gap: space['1'],
                  }}
                >
                  <AppText
                    testID="search-map-location-status"
                    accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : undefined}
                    variant="label"
                    tone="ink.600"
                  >
                    {locationMessage}
                  </AppText>
                  {openLocationSettings ? (
                    <Button
                      testID="search-map-open-location-settings"
                      variant="secondary"
                      label={t('map.location.open_settings')}
                      onPress={() =>
                        void openLocationSettings().catch(() => announce(locationMessage))
                      }
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
          {showingList ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  top: headerHeight,
                  bottom: tab === 'bus' ? 0 : footerHeight,
                  backgroundColor: colorAt('surface.card'),
                },
              ]}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: space['4'] }}
              >
                {tab === 'bus' ? (
                  <BusRouteSearch query={keyword} center={baseCenter} />
                ) : (
                  listResults.map((item) => (
                    <Pressable
                      key={item.id}
                      testID={`search-map-result-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={[item.name, item.detail].filter(Boolean).join(', ')}
                      accessibilityHint={t('search.map.show_map')}
                      onPress={() => chooseResult(item)}
                      style={({ pressed }) => ({
                        minHeight: size['touch-min-android-dp'],
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space['3'],
                        paddingVertical: space['3'],
                        borderBottomWidth: 1,
                        borderColor: colorAt('line.divider'),
                        backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
                      })}
                    >
                      <Icon
                        name={
                          subway
                            ? 'subway-variant'
                            : item.interest
                              ? INTEREST_ICON[item.interest]
                              : 'map-marker-outline'
                        }
                        tone="brand.route-ink"
                      />
                      <View style={{ flex: 1 }}>
                        <AppText variant="headline">{item.name}</AppText>
                        {item.detail ? <AppText tone="ink.600">{item.detail}</AppText> : null}
                      </View>
                      <Icon name="chevron-right" tone="ink.600" />
                    </Pressable>
                  ))
                )}
              </ScrollView>
            </View>
          ) : null}
        </View>

        {tab !== 'bus' ? (
          <View
            onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 4,
              padding: space['3'],
              gap: space['2'],
              borderTopWidth: 1,
              borderColor: colorAt('line.card'),
              backgroundColor: colorAt('surface.card'),
            }}
          >
            {chosen && !showingList ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
                  <View style={{ flex: 1 }}>
                    <AppText
                      variant="headline"
                      accessibilityRole="header"
                      testID="search-map-selected"
                    >
                      {chosen.name}
                    </AppText>
                    {chosen.detail ? <AppText tone="ink.600">{chosen.detail}</AppText> : null}
                  </View>
                  <SearchIconButton
                    icon={chosenSaved ? 'star' : 'star-outline'}
                    label={t(chosenSaved ? 'search.favorite_added' : 'search.add_favorite')}
                    disabled={chosenSaved}
                    onPress={() => void savePlace(chosen)}
                  />
                  <SearchIconButton
                    icon="close"
                    label={t('search.map.close_place')}
                    onPress={() => setSelection(undefined)}
                  />
                </View>
                <Button
                  testID="search-map-directions"
                  label={t('search.map.directions')}
                  onPress={() => directions(chosen)}
                />
                {chosenGuide && (
                  <Button
                    testID="search-map-station-guide"
                    variant="secondary"
                    label={t('station.guide')}
                    onPress={() => {
                      stationSession.put([chosenGuide]);
                      router.push(`/station/${chosenGuide.station_id}`);
                    }}
                  />
                )}
              </>
            ) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
              <View style={{ flex: 1, gap: space['1'] }}>
                {landmark ? (
                  <AppText variant="label" weight={700}>
                    {t('search.map.near', { name: landmark })}
                  </AppText>
                ) : null}
                {lookingInSuwon || subwayInSuwon ? (
                  <AppText variant="caption" tone="ink.600">
                    {t('map.facilities.suwon_center')}
                  </AppText>
                ) : null}
                <AppText
                  variant="label"
                  tone="ink.600"
                  accessibilityLiveRegion="polite"
                  testID="search-map-status"
                >
                  {status}
                </AppText>
                {results.length > 0 && load && 'offline' in load && load.offline ? (
                  <AppText variant="caption" tone="ink.600">
                    {t('search.offline.results')}
                  </AppText>
                ) : null}
              </View>
              {showCoverageAction ? (
                <Button
                  variant="secondary"
                  label={t('map.facilities.suwon')}
                  onPress={() => {
                    updateQuery('');
                    setBrowseSuwon(true);
                  }}
                />
              ) : failed ? (
                <Button variant="secondary" label={t('search.map.try_again')} onPress={retry} />
              ) : results.length || showingList ? (
                <Pressable
                  testID="search-map-toggle-list"
                  accessibilityRole="button"
                  onPress={() => {
                    Keyboard.dismiss();
                    setTapStopIds(undefined);
                    setList((prev) => !prev);
                  }}
                  style={({ pressed }) => ({
                    ...pill(size['touch-min-android-dp'], false),
                    paddingHorizontal: space['3'],
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space['1'],
                    ...(pressed ? { backgroundColor: colorAt('surface.selected') } : null),
                  })}
                >
                  <Icon
                    name={showingList ? 'map-outline' : 'format-list-bulleted'}
                    size={20}
                    tone="brand.route-ink"
                  />
                  <AppText variant="label" weight={700} tone="brand.route-ink">
                    {t(showingList ? 'search.map.show_map' : 'search.map.show_list')}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function SearchIconButton({
  icon,
  label,
  onPress,
  testID,
  disabled,
  surface,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID?: string;
  disabled?: boolean;
  surface?: boolean;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...(surface ? floatSurface(false) : null),
        width: size['touch-min-android-dp'],
        height: size['touch-min-android-dp'],
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.pill,
        ...(pressed ? { backgroundColor: colorAt('surface.sunken') } : null),
      })}
    >
      <Icon name={icon} size={22} tone="ink.900" />
    </Pressable>
  );
}
