import { PLACE_QUERY_MAX, type Place } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { isJinjuPoint } from '@modu/nav-core';
import { colorAt, radius, scaledFontSize, size, space, typeRole } from '@modu/ui';
import {
  DEFAULT_MAP_CENTER,
  EMPTY_SCENE,
  type LatLng,
  type MapPress,
  type MapScene,
} from '@modu/ui/map';
import { AppText, Button, fontFamilyFor, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { announce } from '../../platform/a11y.ts';
import { Chip } from '../../ui/Chip.tsx';
import { floatSurface, pill } from '../../ui/float.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { IconTile } from '../../ui/ListRow.tsx';
import { searchPillStyle } from '../../ui/SearchPill.tsx';
import { choiceTabIndex, tablistKeys } from '../../ui/web-choice-keys.ts';
import { busStopsAtTap } from '../bus/bus-stop-tap.ts';
import { BusRouteSearch } from '../bus/BusRouteSearch.tsx';
import { interestName } from '../facilities/present.ts';
import { isJinjuTransitArea } from '../region/transit-area.ts';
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
import { SubwayLineLabels } from '../stations/SubwayLineLabels.tsx';
import { isFacilityOutsideArea, MAX_FACILITY_LOCATION_ERROR_M } from './api.ts';
import { distanceM, mapCenterFromParams } from './geo.ts';
import { selectMapPlace } from './viewport.ts';
import {
  locationProblemMessageKey,
  locationRequestStatus,
  useHere,
  useLocationSettingsRetry,
  type HereFix,
} from './here.ts';
import { homeScene } from './favorites-scene.ts';
import { useLastMapArea } from './last-map-area.ts';
import { locationAccuracy, useLocationAnnouncement } from './location-accuracy.ts';
import { INTEREST_ICON } from './interest-icons.ts';
import { MAP_LOCATE_CLEARANCE, MapLocateButton } from './MapLocateButton.tsx';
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
const JINJU_FACILITY_FILTERS = [...FACILITY_FILTERS, 'OVERPASS'] as const;
const EMPTY_RESULTS: MapSearchResult[] = [];
const facilityFilterName = (filter: MapFacilityFilter) => {
  if (filter === 'ALL') return t('map.list.filter.all');
  if (filter === 'OVERPASS') return t('fac.type.overpass');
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
  const large = useIsLargeLayout();
  const { width } = useWindowDimensions();
  const compact = width < 360 || scale === 'XLARGE' || large;
  const params = useLocalSearchParams<{
    tab?: string;
    source?: string;
    centerLat?: string;
    centerLng?: string;
  }>();
  const returnTo = params.source === 'transit-map' ? '/(tabs)/bus' : '/map';
  const { items: favorites } = useFavorites();
  const [query, setQuery] = useState('');
  const submittedPlaceQuery = useRef<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const [mapHeight, setMapHeight] = useState(0);
  const [selectedTab, setTab] = useState<Tab>(
    () => TABS.find(({ id }) => id === params.tab)?.id ?? 'places',
  );
  const [enteredCenter, setEnteredCenter] = useState(() =>
    mapCenterFromParams(params.centerLat, params.centerLng),
  );
  const [browsePoint, setBrowsePoint] = useState<(LatLng & { name?: string }) | undefined>(
    enteredCenter,
  );
  const [requestedFacilityFilter, setFacilityFilter] = useState<MapFacilityFilter>('ALL');
  const [list, setList] = useState<boolean>();
  const [tapStopIds, setTapStopIds] = useState<string[]>();
  const [selection, setSelection] = useState<string>();
  const [locateAttempt, setLocateAttempt] = useState(0);
  const pendingRecenter = useRef<'requested' | 'refining' | false>(false);
  const location = useHere(locateAttempt, screenFocused, true, locateAttempt > 0);
  const displayedFix =
    location.kind === 'ok'
      ? location
      : location.kind === 'locating'
        ? location.previous
        : undefined;
  const lastArea = useLastMapArea(displayedFix?.mapDisplayOnly ? displayedFix.at : undefined);
  const here = displayedFix?.mapDisplayOnly ? undefined : displayedFix;
  const precision = locationAccuracy(displayedFix);
  const markerState = displayedFix?.mapDisplayOnly
    ? 'historical'
    : precision
      ? 'approximate'
      : 'current';
  const [searchOrigin, setSearchOrigin] = useState<HereFix>();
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
  const [places, setPlaces] = useState<{ key: string; result: Load<Place> }>();
  const [nearby, setNearby] = useState<{ key: string; result: Load<MapSearchResult> }>();
  const previousStopLandmark = useEffectEvent(() =>
    nearby?.key.startsWith('stops:') && 'items' in nearby.result
      ? nearby.result.landmark
      : undefined,
  );
  const keyword = query.trim();
  const active = shouldSearch(keyword);
  // Keep the search origin stable while results are being read or GPS jitters at rest.
  if (
    here !== searchOrigin &&
    (!here ||
      !searchOrigin ||
      (here.accuracyM !== null &&
        here.accuracyM <= MAX_FACILITY_LOCATION_ERROR_M &&
        (searchOrigin.accuracyM === null ||
          searchOrigin.accuracyM > MAX_FACILITY_LOCATION_ERROR_M)) ||
      (!active && distanceM(here, searchOrigin) >= 100))
  ) {
    setSearchOrigin(here);
  }
  const regionCenter = browsePoint ?? enteredCenter ?? here;
  const subwayAvailable = !isJinjuTransitArea(regionCenter);
  const tab = !subwayAvailable && selectedTab === 'subway' ? 'places' : selectedTab;
  if (tab !== selectedTab) {
    setTab(tab);
    setSelection(undefined);
    setList(undefined);
  }
  const subway = tab === 'subway';
  const stops = tab === 'stops';
  const searchMapPlaces = tab === 'places' || tab === 'discover';
  const currentCenter = useMemo(
    () => (searchOrigin ? { lat: searchOrigin.lat, lng: searchOrigin.lng } : undefined),
    [searchOrigin],
  );
  const searchCenter = enteredCenter ?? currentCenter;
  const lookupCenter = browsePoint ?? searchCenter ?? DEFAULT_MAP_CENTER;

  const placeKey = JSON.stringify([keyword, searchCenter?.lat, searchCenter?.lng, attempt]);
  const placeLoad = active && places?.key === placeKey ? places.result : undefined;
  const matchedPlace = placeLoad && 'items' in placeLoad ? placeLoad.items[0] : undefined;
  const jinjuFacilities = isJinjuPoint(browsePoint ?? matchedPlace ?? lookupCenter);
  const facilityFilter =
    !jinjuFacilities && requestedFacilityFilter === 'OVERPASS' ? 'ALL' : requestedFacilityFilter;
  const usingMapCenter = !!browsePoint || !!enteredCenter || !here;
  const showPlaceDistance = !usingMapCenter;
  const nearbyKeyword = subway || stops ? keyword : '';
  const locationTooUncertain =
    tab === 'discover' &&
    facilityFilter !== 'OVERPASS' &&
    !keyword &&
    !usingMapCenter &&
    here !== undefined &&
    (here.accuracyM === null || here.accuracyM > MAX_FACILITY_LOCATION_ERROR_M);
  const nearbyCenter =
    locationTooUncertain || (nearbyKeyword && !active)
      ? undefined
      : keyword && searchMapPlaces
        ? tab === 'discover'
          ? (browsePoint ?? matchedPlace)
          : matchedPlace
        : lookupCenter;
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
      ? browsePoint
        ? browsePoint.name
        : matchedPlace?.name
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
    return mapLoad.items.map((item) =>
      'place_id' in item ? placeResult(item, showPlaceDistance) : item,
    );
  }, [mapLoad, showPlaceDistance, tab]);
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
  const showingList = tab === 'bus' || (list ?? (tab === 'places' && active));
  const preview = showingList ? undefined : chosen;
  const previewGuide = preview?.stationGuide;
  const previewSaved =
    preview &&
    favorites.some(
      (favorite) =>
        favorite.name === preview.name &&
        favorite.lat === preview.lat &&
        favorite.lng === preview.lng,
    );
  const center = camera.center ?? lookupCenter;
  const bottomInset = tab === 'bus' ? 0 : footerHeight;
  const footerMaxHeight =
    mapHeight > 0
      ? Math.max(0, mapHeight - headerHeight - MAP_LOCATE_CLEARANCE - space['2'])
      : undefined;

  const scene = useMemo<MapScene>(() => {
    const currentLocation = homeScene(
      [],
      lastArea.expired ? undefined : displayedFix,
      markerState,
    ).markers;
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
  }, [displayedFix, lastArea.expired, markerState, mapResults, selection, stalePins, tab]);
  const framing = useMemo(() => {
    const lead = listedResults[0];
    if (!lead) return undefined;
    const points =
      tab === 'discover' && facilityFilter === 'OVERPASS'
        ? listedResults
        : listedResults.filter((item) => distanceM(lead, item) <= FIT_DISTANCE_M);
    const coordinates = points.map(({ lat, lng }) => `${lat},${lng}`).sort();
    const key =
      tab === 'places' ? `places:${lead.lat},${lead.lng}` : `${tab}:${coordinates.join(';')}`;
    return { lead, points, key };
  }, [facilityFilter, listedResults, tab]);
  // A refresh with the same map extents should also preserve the user's pan and zoom.
  if (framing && !focused && !showingList && !camera.pinned && camera.framed !== framing.key) {
    const top = Math.max(46, headerHeight + space['5']);
    const { key, lead, points } = framing;
    const fitResults = tab !== 'places' && points.length > 1;
    if (
      !fitResults ||
      (headerHeight > 0 && bottomInset > 0 && mapHeight - bottomInset >= top + 120)
    ) {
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
    pendingRecenter.current = false;
    submittedPlaceQuery.current = null;
    setQuery(value);
    if (tab === 'places') setList(undefined);
    if (searchMapPlaces) {
      if (browsePoint) setEnteredCenter(browsePoint);
      setBrowsePoint(undefined);
    }
    setTapStopIds(undefined);
    setSelection(undefined);
    setCamera((prev) => ({
      ...prev,
      center: prev.center ?? searchCenter,
      fit: undefined,
      framed: undefined,
      pinned: false,
    }));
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
    pendingRecenter.current = false;
    submittedPlaceQuery.current = null;
    voice.clear();
    Keyboard.dismiss();
    setTab(next);
    setTapStopIds(undefined);
    setSelection(undefined);
    setList(undefined);
    setCamera((previous) => ({
      key: previous.key + 1,
      pinned: false,
    }));
  };
  const cancelSearch = () => {
    submittedPlaceQuery.current = null;
    if (router.canGoBack()) router.back();
    else router.replace(returnTo);
  };
  const chooseResult = (item: MapSearchResult) => {
    pendingRecenter.current = false;
    submittedPlaceQuery.current = null;
    voice.clear();
    Keyboard.dismiss();
    if (tab === 'places') {
      selectMapPlace(item);
      router.dismissTo(returnTo);
      announce(item.name);
      return;
    }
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
  const completeSubmittedPlaceSearch = useEffectEvent((searched: string, matches: Place[]) => {
    if (!screenFocused || tab !== 'places' || submittedPlaceQuery.current !== searched) return;
    submittedPlaceQuery.current = null;
    if (matches.length === 1) chooseResult(placeResult(matches[0]!, showPlaceDistance));
    else if (matches.length > 1) setList(true);
  });
  const submitSearch = () => {
    Keyboard.dismiss();
    if (tab !== 'places' || !active) return;
    if (!placeLoad) submittedPlaceQuery.current = keyword;
    else if (listedResults.length === 1) chooseResult(listedResults[0]!);
    else if (listedResults.length > 1) setList(true);
  };
  useEffect(() => {
    if (!screenFocused || !active || !searchMapPlaces) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchPlaces(keyword, searchCenter, undefined, controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return;
          setPlaces({ key: placeKey, result });
          completeSubmittedPlaceSearch(keyword, result.items);
        },
        () => {
          if (controller.signal.aborted) return;
          setPlaces({ key: placeKey, result: { error: true } });
          completeSubmittedPlaceSearch(keyword, []);
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, keyword, placeKey, screenFocused, searchCenter, searchMapPlaces]);
  const browseAroundMap = (point: LatLng) => {
    setBrowsePoint(point);
    setSelection(undefined);
    setCamera((prev) => ({ ...prev, center: point, pinned: true, fit: undefined }));
  };
  const handleMapDragEnd = (point: LatLng) => {
    pendingRecenter.current = false;
    if (tab === 'discover') browseAroundMap(point);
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
  const locate = () => {
    setTapStopIds(undefined);
    pendingRecenter.current = 'requested';
    setLocateAttempt((n) => n + 1);
  };
  useEffect(() => {
    if (!screenFocused) pendingRecenter.current = false;
    if (!pendingRecenter.current || location.kind !== 'ok' || location.mapDisplayOnly) return;
    const imprecise = !!locationAccuracy(location);
    if (pendingRecenter.current === 'refining' && imprecise) return;
    pendingRecenter.current = imprecise ? 'refining' : false;
    const point = { lat: location.lat, lng: location.lng };
    setBrowsePoint(undefined);
    setEnteredCenter(undefined);
    setSearchOrigin(location);
    setCamera((prev) => ({
      ...prev,
      key: prev.key + 1,
      pinned: true,
      center: point,
      fit: undefined,
      framed: undefined,
    }));
  }, [location, screenFocused]);
  const locationStatus = locateAttempt > 0 ? locationRequestStatus(location) : 'idle';
  const openLocationSettings = useLocationSettingsRetry(
    locationStatus,
    locate,
    Boolean(here?.approximatePermission),
  );
  const locationMessageKey =
    locationStatus === 'locating'
      ? 'map.location.locating'
      : locationProblemMessageKey(locationStatus);
  const locationMessage =
    lastArea.text ?? (locationMessageKey ? t(locationMessageKey) : precision?.screen);
  useLocationAnnouncement(
    screenFocused && locateAttempt > 0,
    locateAttempt,
    location.kind,
    lastArea.text ?? (locationMessageKey ? t(locationMessageKey) : precision?.speech),
    precision?.group,
  );
  const directions = (item: MapSearchResult) => {
    Keyboard.dismiss();
    selectMapPlace(item);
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
              onPress={cancelSearch}
              surface
            />
            <View
              testID="search-map-field"
              style={{
                ...searchPillStyle(),
                minWidth: 0,
                ...(compact ? { gap: space['1'], paddingLeft: space['3'] } : null),
                paddingRight: space['1'],
                borderWidth: 2,
                borderColor: colorAt('line.control'),
                ...(focused ? { borderColor: colorAt('focus.ring') } : null),
              }}
            >
              {!compact ? <Icon name="magnify" size={26} tone="ink.900" /> : null}
              <PlaceSearchInput
                testID="search-map-input"
                autoFocus={params.tab !== 'subway' && params.tab !== 'discover'}
                value={query}
                onChangeText={enterQuery}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onSubmitEditing={submitSearch}
                placeholder={t(subway ? 'search.map.subway_placeholder' : 'search.map.placeholder')}
                placeholderTextColor={colorAt('ink.600')}
                accessibilityLabel={t('search.map.title')}
                accessibilityHint={t('search.voice.input_hint')}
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
            </View>
            <PlaceVoiceButton
              voice={voice}
              testID="search-map-voice"
              iconOnly={compact || width < 400}
            />
          </View>
          <PlaceVoiceStatus voice={voice} testID="search-map-voice-status" />
          <View
            accessibilityRole="tablist"
            accessibilityLabel={t('search.map.title')}
            {...tablistKeys}
            style={{ flexDirection: 'row', flexWrap: compact ? 'wrap' : 'nowrap', gap: space['2'] }}
          >
            {TABS.filter(({ id }) => subwayAvailable || id !== 'subway').map(({ id, icon }) => (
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
                  ...(compact ? { flexBasis: '30%', flexGrow: 1 } : { flex: 1 }),
                  minWidth: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: space['1'],
                  paddingHorizontal: space['1'],
                  paddingVertical: space['1'],
                  backgroundColor: colorAt(
                    tab === id || pressed ? 'surface.selected' : 'surface.card',
                  ),
                  borderColor: colorAt(tab === id ? 'brand.route' : 'line.control'),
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
              {(jinjuFacilities ? JINJU_FACILITY_FILTERS : FACILITY_FILTERS).map((filter) => (
                <Chip
                  key={filter}
                  testID={`search-map-facility-${filter}`}
                  role="tab"
                  icon={
                    filter === 'ALL'
                      ? 'format-list-bulleted'
                      : filter === 'OVERPASS'
                        ? 'map-marker-path'
                        : INTEREST_ICON[filter]
                  }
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
          testID="search-map-canvas"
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
              overlayInsetBottom={bottomInset}
              onlineMapBottomInset={bottomInset}
              centerInVisibleArea={Boolean(
                camera.center && camera.center !== browsePoint && !camera.fit,
              )}
              hideZoomControls
              keepScreenPositionOnResize
              summary={t('search.map.title')}
              onMapPress={handleMapPress}
              onDragEnd={handleMapDragEnd}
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
                bottom: bottomInset + MAP_LOCATE_CLEARANCE + space['2'],
                left: space['4'],
                right: space['4'],
                gap: space['2'],
                alignItems: 'flex-end',
              }}
            >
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
            <MapLocateButton
              testID="search-map-location"
              sheetHeight={bottomInset}
              onPress={() => void locate()}
              busy={locationStatus === 'locating'}
            />
          </View>
          {showingList ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  top: headerHeight,
                  bottom: bottomInset,
                  backgroundColor: colorAt('surface.card'),
                },
              ]}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: space['4'] }}
              >
                {tab === 'bus' ? (
                  <BusRouteSearch query={keyword} center={lookupCenter} />
                ) : (
                  listResults.map((item) => (
                    <Pressable
                      key={item.id}
                      testID={`search-map-result-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={[item.name, ...(item.lines ?? []), item.detail]
                        .filter(Boolean)
                        .join(', ')}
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
                      <IconTile
                        icon={
                          subway
                            ? 'subway-variant'
                            : item.interest
                              ? INTEREST_ICON[item.interest]
                              : 'map-marker-outline'
                        }
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
                        <AppText variant="headline">{item.name}</AppText>
                        {item.lines?.length ? <SubwayLineLabels lines={item.lines} /> : null}
                        {item.detail ? (
                          <AppText variant="label" tone="ink.600">
                            {item.detail}
                          </AppText>
                        ) : null}
                      </View>
                      <Icon name="chevron-right" size={20} tone="ink.600" />
                    </Pressable>
                  ))
                )}
              </ScrollView>
            </View>
          ) : null}
        </View>

        {tab !== 'bus' ? (
          <View
            testID="search-map-footer"
            onLayout={(event) => {
              const height = Math.round(event.nativeEvent.layout.height);
              if (height === footerHeight) return;
              setFooterHeight(height);
              if (preview && tab === 'discover') {
                setCamera((previous) => ({ ...previous, key: previous.key + 1 }));
              }
            }}
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 4,
              maxHeight: footerMaxHeight,
              padding: space['3'],
              gap: space['2'],
              borderTopWidth: 1,
              borderColor: colorAt('line.card'),
              backgroundColor: colorAt('surface.card'),
            }}
          >
            {preview ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space['2'] }}>
                  <AppText
                    variant="headline"
                    accessibilityRole="header"
                    testID="search-map-selected"
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {preview.name}
                  </AppText>
                  {preview.directionsUnavailable ? null : (
                    <SearchIconButton
                      icon={previewSaved ? 'star' : 'star-outline'}
                      label={t(previewSaved ? 'search.favorite_added' : 'search.add_favorite')}
                      disabled={previewSaved}
                      onPress={() => void savePlace(preview)}
                    />
                  )}
                  <SearchIconButton
                    icon="close"
                    label={t('search.map.close_place')}
                    onPress={() => setSelection(undefined)}
                  />
                </View>
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  style={{ flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 0 }}
                  contentContainerStyle={{ gap: space['1'] }}
                >
                  {preview.lines?.length ? <SubwayLineLabels lines={preview.lines} /> : null}
                  {preview.detail ? <AppText tone="ink.600">{preview.detail}</AppText> : null}
                  {tab === 'discover' && facilityFilter === 'OVERPASS' ? (
                    <AppText tone="ink.600">{t('fac.overpass.entrance_unknown')}</AppText>
                  ) : null}
                </ScrollView>
                {preview.directionsUnavailable ? null : (
                  <Button
                    testID="search-map-directions"
                    label={t('search.map.directions')}
                    onPress={() => directions(preview)}
                  />
                )}
                {previewGuide && (
                  <Button
                    testID="search-map-station-guide"
                    variant="secondary"
                    label={t('station.guide')}
                    onPress={() => {
                      stationSession.put([previewGuide]);
                      router.push(`/station/${previewGuide.station_id}`);
                    }}
                  />
                )}
              </>
            ) : null}
            <View
              style={{
                flexDirection: compact ? 'column' : 'row',
                alignItems: compact ? 'stretch' : 'center',
                gap: space['2'],
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
                {landmark ? (
                  <AppText variant="label" weight={700}>
                    {t('search.map.near', { name: landmark })}
                  </AppText>
                ) : null}
                {(tab === 'discover' || subway || stops) && usingMapCenter && !landmark ? (
                  <AppText variant="caption" tone="ink.600">
                    {t('bus.home.map_center')}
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
              {locationTooUncertain ? (
                <Button
                  variant="secondary"
                  label={t('map.facilities.browse')}
                  onPress={() => browseAroundMap(center)}
                />
              ) : failed && !outsideArea ? (
                <Button variant="secondary" label={t('search.map.try_again')} onPress={retry} />
              ) : results.length || showingList ? (
                <Pressable
                  testID="search-map-toggle-list"
                  accessibilityRole="button"
                  onPress={() => {
                    Keyboard.dismiss();
                    setTapStopIds(undefined);
                    setList(!showingList);
                  }}
                  style={({ pressed }) => ({
                    ...pill(size['touch-min-android-dp'], false),
                    paddingHorizontal: space['3'],
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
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
