import type { Place } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, scaledFontSize, size, space, typeRole } from '@modu/ui';
import { DEFAULT_MAP_CENTER } from '@modu/ui/map';
import { AppText, Button, fontFamilyFor, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import * as Location from 'expo-location';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { InfoBox, Section } from '../src/features/onboarding/Scaffold.tsx';
import { Icon, type IconName } from '../src/ui/Icon.tsx';
import { IconTile } from '../src/ui/ListRow.tsx';
import { PlaceSearchInput } from '../src/features/search/PlaceSearchInput.tsx';
import {
  PlaceVoiceButton,
  PlaceVoiceStatus,
  usePlaceVoiceInput,
} from '../src/features/search/PlaceVoiceInput.tsx';
import {
  currentLocation,
  distanceParts,
  SEARCH_DEBOUNCE_MS,
  searchPlaces,
  shouldSearch,
} from '../src/features/search/places.ts';
import {
  favoritesStore,
  hasTripCoordinates,
  tripStore,
  useFavorites,
  type FavoriteLabel,
  type TripPoint,
} from '../src/features/search/stores.ts';
import { tripResultPath } from '../src/features/search/trip-navigation.ts';
import { reportDraft } from '../src/features/report/draft.ts';
import { announce } from '../src/platform/a11y.ts';
import { mapCenterFromParams } from '../src/features/map/geo.ts';
import { selectMapPlace } from '../src/features/map/viewport.ts';
import {
  useHere,
  useLocationSettingsRetry,
  type LocationRequestStatus,
} from '../src/features/map/here.ts';
import { rememberRouteOrigin, startOriginWarmup } from '../src/features/routes/request.ts';
import { isJinjuTransitArea } from '../src/features/region/transit-area.ts';
import { searchOfflineSubwayStations } from '../src/features/stations/subway.ts';

type Field = 'origin' | 'destination' | 'favorite' | 'report';
type State =
  | { kind: 'loading' }
  | { kind: 'results'; q: string; items: Place[]; offline: boolean }
  | { kind: 'error'; q: string };

function distanceText(p: Place, speech: boolean): string | null {
  const d = distanceParts(p.distance_m);
  return d ? (speech ? tSpeech(d.key, d.params) : t(d.key, d.params)) : null;
}

export default function SearchScreen() {
  const screenFocused = useIsFocused();
  const scale = useTextScale();
  const large = useIsLargeLayout();
  const { width } = useWindowDimensions();
  const compact = width < 360 || scale === 'XLARGE' || large;
  const params = useLocalSearchParams<{
    field?: string;
    label?: string;
    next?: string;
    mode?: string;
    source?: string;
    centerLat?: string;
    centerLng?: string;
  }>();
  const field: Field =
    params.field === 'origin' || params.field === 'favorite' || params.field === 'report'
      ? params.field
      : 'destination';
  const favoriteLabel: FavoriteLabel =
    params.label === 'HOME' || params.label === 'WORK' ? params.label : 'CUSTOM';
  const transitMap = field === 'destination' && params.source === 'transit-map';
  const [transitCenter] = useState(() =>
    transitMap ? mapCenterFromParams(params.centerLat, params.centerLng) : undefined,
  );
  const [q, setQ] = useState('');
  const submittedQuery = useRef<string | null>(null);
  const changeQuery = (value: string) => {
    submittedQuery.current = null;
    setQ(value);
  };
  const voice = usePlaceVoiceInput(changeQuery);
  const voiceEnabled = field === 'origin' || field === 'destination';
  const voiceLabel = t(field === 'origin' ? 'search.voice.origin' : 'search.voice.destination');
  const [focused, setFocused] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [location, setLocation] = useState<LocationRequestStatus>('idle');
  const locationRequest = useRef<symbol | null>(null);
  const [originFixed] = useState(() => {
    const o = tripStore.getState().origin;
    return !transitMap && o?.kind === 'place' && hasTripCoordinates(o);
  });
  const here = useHere(0, !originFixed && !transitCenter);
  useEffect(() => {
    if (here.kind === 'ok') rememberRouteOrigin(here);
  }, [here]);
  useEffect(
    () =>
      field === 'destination' && !originFixed && !transitMap ? startOriginWarmup() : undefined,
    [field, originFixed, transitMap],
  );
  const hereLat = here.kind === 'ok' ? Math.round(here.lat * 1000) / 1000 : null;
  const hereLng = here.kind === 'ok' ? Math.round(here.lng * 1000) / 1000 : null;
  const origin = tripStore.getState().origin;
  const searchOrigin =
    transitCenter ??
    (!transitMap && origin?.kind === 'place' && hasTripCoordinates(origin)
      ? origin
      : here.kind === 'ok'
        ? here
        : here.kind === 'locating'
          ? here.previous
          : undefined);
  const inJinju = isJinjuTransitArea(searchOrigin);
  const { items: favorites } = useFavorites();
  const announcedFor = useRef<string | null>(null);
  const active = shouldSearch(q);
  const subway =
    !inJinju &&
    (params.next === 'subway' || params.mode === 'subway') &&
    (field === 'origin' || field === 'destination');
  const railMatches = useMemo(
    () =>
      subway && active ? searchOfflineSubwayStations(q, searchOrigin ?? DEFAULT_MAP_CENTER) : [],
    [active, q, searchOrigin, subway],
  );

  useEffect(() => {
    if (field !== 'origin') return;
    let alive = true;
    void Location.getForegroundPermissionsAsync().then(
      (p) => {
        if (alive && locationRequest.current === null && p.status === 'denied' && !p.canAskAgain)
          setLocation('denied');
      },
      () => {},
    );
    return () => {
      alive = false;
      locationRequest.current = null;
    };
  }, [field]);

  const choose = async (point: TripPoint & { address: string; lat: number; lng: number }) => {
    voice.clear();
    if (field === 'origin') locationRequest.current = null;
    if (field === 'report') {
      reportDraft.update({
        location: {
          lat: point.lat,
          lng: point.lng,
          accuracy_m: 10,
          source: 'MAP_PICK',
          name: point.name,
        },
      });
      router.back();
      return;
    }
    if (field === 'favorite') {
      const ok = await favoritesStore.add({
        label: favoriteLabel,
        name: point.name,
        address: point.address,
        lat: point.lat,
        lng: point.lng,
      });
      announce(t(ok ? 'search.favorite_added' : 'search.favorite_full'));
      if (ok) router.back();
      return;
    }
    const nextMode =
      params.next === 'subway' && (inJinju || isJinjuTransitArea(point)) ? 'transit' : params.next;
    const next = field === 'destination' ? tripResultPath(nextMode) : null;
    tripStore.setField(field, point, { skipIfUnchanged: !next });
    if (next) {
      if (!tripStore.getState().origin) {
        tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
      }
      router.replace(next);
      return;
    }
    if (transitMap) selectMapPlace(point);
    router.back();
  };

  const chooseOnlyResult = (places: readonly Place[]) => {
    if (places.length + railMatches.length !== 1) return false;
    const result = railMatches[0] ?? places[0];
    if (!result) return false;
    const { name, address, lat, lng } = result;
    void choose({ kind: 'place', name, address: address ?? '', lat, lng });
    return true;
  };
  const completeTransitSubmit = useEffectEvent((searched: string, places: readonly Place[]) => {
    if (submittedQuery.current !== searched) return false;
    submittedQuery.current = null;
    return chooseOnlyResult(places);
  });

  useEffect(() => {
    if (!screenFocused || !active) return undefined;
    const controller = new AbortController();
    const origin = tripStore.getState().origin;
    const near =
      transitCenter ??
      (!transitMap && origin?.kind === 'place' && hasTripCoordinates(origin)
        ? { lat: origin.lat, lng: origin.lng }
        : hereLat !== null && hereLng !== null
          ? { lat: hereLat, lng: hereLng }
          : undefined);
    const timer = setTimeout(() => {
      setState({ kind: 'loading' });
      searchPlaces(q, near, undefined, controller.signal).then(
        ({ items, offline }) => {
          if (controller.signal.aborted) return;
          const places = items.filter(
            (item) => !railMatches.some((station) => station.name === item.name),
          );
          if (completeTransitSubmit(q, places)) return;
          setState({ kind: 'results', q, items: places, offline });
          if (announcedFor.current === q) return;
          announcedFor.current = q;
          const count = places.length + railMatches.length;
          const result = count
            ? t('search.results', { n: count })
            : t(offline ? 'search.offline.no_results' : 'search.no_results');
          announce(offline && count ? `${t('search.offline.results')}. ${result}` : result);
        },
        () => {
          if (controller.signal.aborted) return;
          if (completeTransitSubmit(q, [])) return;
          setState({ kind: 'error', q });
          announce(
            railMatches.length
              ? t('search.results', { n: railMatches.length })
              : t('place.search_failed'),
          );
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, active, hereLat, hereLng, railMatches, screenFocused, transitCenter, transitMap]);

  const locationDenied = t(
    Platform.OS === 'web' ? 'map.location.web_denied' : 'search.current_location_denied',
  );
  const pickCurrent = async () => {
    if (locationRequest.current !== null) return;
    voice.clear();
    const request = Symbol();
    locationRequest.current = request;
    setLocation('locating');
    announce(t('map.location.locating'));
    const r = await currentLocation();
    if (locationRequest.current !== request) return;
    locationRequest.current = null;
    if (r.status === 'denied') {
      setLocation('denied');
      announce(locationDenied);
      return;
    }
    if (r.status !== 'granted') {
      const servicesDisabled = r.reason === 'services-disabled';
      setLocation(servicesDisabled ? 'services-disabled' : 'failed');
      announce(
        t(servicesDisabled ? 'map.location.services_disabled' : 'search.current_location_failed'),
      );
      return;
    }
    tripStore.setField('origin', {
      kind: 'current',
      name: t('search.current_location'),
      ...r.position,
    });
    rememberRouteOrigin(r.fix);
    router.back();
  };
  const openLocationSettings = useLocationSettingsRetry(location, () => {
    if (field === 'origin') void pickCurrent();
  });

  const addFavorite = async (p: Place) => {
    const ok = await favoritesStore.add({
      label: 'CUSTOM',
      name: p.name,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
    });
    announce(t(ok ? 'search.favorite_added' : 'search.favorite_full'));
  };

  const shown = active && state && (state.kind === 'loading' || state.q === q) ? state : null;
  const submit = () => {
    if (!transitMap || !active) return;
    if (shown?.kind === 'results') chooseOnlyResult(shown.items);
    else if (shown?.kind === 'error') chooseOnlyResult([]);
    else submittedQuery.current = q;
  };

  return (
    <SearchLayout
      title={t(`search.title.${field}`)}
      compact={compact}
      input={
        <PlaceSearchInput
          testID="search-input"
          autoFocus
          value={q}
          onChangeText={(value) => {
            voice.clear();
            changeQuery(value);
          }}
          placeholder={t(voiceEnabled ? 'search.placeholder' : 'search.input_label')}
          placeholderTextColor={colorAt('ink.600')}
          accessibilityLabel={`${t(`search.title.${field}`)}, ${t('search.input_label')}`}
          accessibilityHint={
            voiceEnabled
              ? t('search.voice.input_hint', { label: voiceLabel })
              : t('search.dictation')
          }
          returnKeyType="search"
          onSubmitEditing={transitMap ? submit : undefined}
          autoCorrect={false}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={
            {
              flex: 1,
              minWidth: 0,
              minHeight: size['touch-min-android-dp'],
              color: colorAt('ink.900'),
              fontFamily: fontFamilyFor(600),
              fontSize: scaledFontSize(typeRole('body').size, scale),
              outlineStyle: 'none',
            } as object
          }
        />
      }
      focused={focused}
      onClear={
        q
          ? () => {
              voice.clear();
              changeQuery('');
            }
          : undefined
      }
      voiceButton={
        voiceEnabled ? (
          <PlaceVoiceButton voice={voice} testID="search-voice" label={voiceLabel} />
        ) : undefined
      }
    >
      {voiceEnabled ? <PlaceVoiceStatus voice={voice} testID="search-voice-status" /> : null}
      {!active ? (
        <>
          {q.trim() ? <AppText tone="ink.600">{t('search.min_chars')}</AppText> : null}
          {field === 'origin' ? (
            <View style={{ gap: space['2'] }}>
              <Button
                testID="use-current-location"
                variant="secondary"
                label={t('search.current_location')}
                disabled={location === 'locating'}
                onPress={() => void pickCurrent()}
              />
              {location === 'locating' ? (
                <AppText testID="search-location-status" tone="ink.600">
                  {t('map.location.locating')}
                </AppText>
              ) : null}
              {location === 'denied' ? (
                <InfoBox testID="location-denied" text={locationDenied} />
              ) : null}
              {location === 'failed' || location === 'services-disabled' ? (
                <AppText tone="ink.600">
                  {t(
                    location === 'services-disabled'
                      ? 'map.location.services_disabled'
                      : 'search.current_location_failed',
                  )}
                </AppText>
              ) : null}
              {openLocationSettings ? (
                <Button
                  testID="search-open-location-settings"
                  variant="secondary"
                  label={t('map.location.open_settings')}
                  onPress={() =>
                    void openLocationSettings().catch(() =>
                      announce(
                        location === 'services-disabled'
                          ? t('map.location.services_disabled')
                          : locationDenied,
                      ),
                    )
                  }
                />
              ) : null}
            </View>
          ) : null}
          {field !== 'favorite' && favorites.length ? (
            <Section title={t('search.favorites')}>
              {favorites.map((f) => (
                <ResultRow
                  key={f.id}
                  testID={`favorite-${f.id}`}
                  name={f.label === 'CUSTOM' ? f.name : `${t(`fav.label.${f.label}`)}, ${f.name}`}
                  address={f.address}
                  onPress={() => void choose({ kind: 'place', ...f })}
                />
              ))}
            </Section>
          ) : null}
        </>
      ) : null}

      {railMatches.length > 0 ? (
        <Section title={t('transit.compare.subway')}>
          {railMatches.map(({ id, name, address, lat, lng, lines }) => (
            <ResultRow
              key={id}
              testID={`search-subway-${id}`}
              name={name}
              address={lines.join(', ')}
              icon="subway-variant"
              onPress={() => void choose({ kind: 'place', name, address: address ?? '', lat, lng })}
            />
          ))}
        </Section>
      ) : null}

      {shown?.kind === 'loading' && railMatches.length === 0 ? (
        <AppText tone="ink.600">{t('search.searching')}</AppText>
      ) : null}

      {shown?.kind === 'error' && railMatches.length === 0 ? (
        <View style={{ gap: space['3'] }}>
          <InfoBox testID="search-error" text={t('place.search_failed')} />
          {favorites.length && field !== 'favorite' ? (
            <Section title={t('search.favorites')}>
              {favorites.map((f) => (
                <ResultRow
                  key={f.id}
                  name={f.name}
                  address={f.address}
                  onPress={() => void choose({ kind: 'place', ...f })}
                />
              ))}
            </Section>
          ) : null}
        </View>
      ) : null}

      {shown?.kind === 'results' && shown.offline && shown.items.length > 0 ? (
        <AppText testID="search-offline" tone="ink.600">
          {t('search.offline.results')}
        </AppText>
      ) : null}
      {shown?.kind === 'results' ? (
        shown.items.length === 0 ? (
          railMatches.length === 0 ? (
            <AppText testID="search-empty">
              {t(shown.offline ? 'search.offline.no_results' : 'search.no_results')}
            </AppText>
          ) : null
        ) : (
          <Section>
            {shown.items.map((p) => (
              <ResultRow
                key={p.place_id}
                testID={`result-${p.place_id}`}
                name={p.name}
                address={p.address}
                distance={distanceText(p, false)}
                distanceSpeech={distanceText(p, true)}
                outOfArea={!p.in_service_area}
                onPress={() =>
                  void choose({
                    kind: 'place',
                    name: p.name,
                    address: p.address,
                    lat: p.lat,
                    lng: p.lng,
                  })
                }
                onAddFavorite={field === 'favorite' ? undefined : () => void addFavorite(p)}
              />
            ))}
          </Section>
        )
      ) : null}
    </SearchLayout>
  );
}

function SearchLayout(props: {
  title: string;
  compact: boolean;
  input: ReactNode;
  focused?: boolean;
  onClear?: () => void;
  voiceButton?: ReactNode;
  children: ReactNode;
}) {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space['2'],
          paddingHorizontal: space['3'],
          paddingTop: space['2'],
        }}
      >
        <Pressable
          testID="search-back"
          accessibilityRole="button"
          accessibilityLabel={t('search.back')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/map'))}
          style={{
            width: size['touch-min-android-dp'],
            height: size['touch-min-android-dp'],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="arrow-left" size={28} />
        </Pressable>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: size['search-field'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: space[props.compact ? '1' : '2'],
            paddingLeft: space[props.compact ? '3' : '4'],
            paddingRight: space['1'],
            borderRadius: radius.pill,
            borderWidth: 2,
            borderColor: colorAt(props.focused ? 'focus.ring' : 'line.control'),
            backgroundColor: colorAt('surface.card'),
          }}
        >
          {!props.compact ? <Icon name="magnify" tone="ink.600" /> : null}
          {props.input}
          {props.onClear ? (
            <Pressable
              testID="search-clear"
              accessibilityRole="button"
              accessibilityLabel={t('search.clear_input')}
              onPress={props.onClear}
              style={{
                width: size['touch-min-android-dp'],
                height: size['touch-min-android-dp'],
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="close-circle" tone="ink.600" />
            </Pressable>
          ) : null}
          {props.voiceButton}
        </View>
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: space['5'], paddingTop: space['3'], gap: space['4'] }}
      >
        <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={props.title}>
          <AppText variant="title">{props.title}</AppText>
        </View>
        {props.children}
      </ScrollView>
    </SafeAreaView>
  );
}

function ResultRow(props: {
  testID?: string;
  name: string;
  address: string;
  distance?: string | null;
  distanceSpeech?: string | null;
  outOfArea?: boolean;
  icon?: IconName;
  onPress: () => void;
  onAddFavorite?: () => void;
}) {
  const speech = [
    props.name,
    props.address,
    props.outOfArea ? t('search.out_of_area') : null,
    props.distanceSpeech,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        paddingRight: props.onAddFavorite ? space['2'] : 0,
        borderBottomWidth: 1,
        borderBottomColor: colorAt('line.divider'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <Pressable
        testID={props.testID}
        accessibilityRole="button"
        accessibilityLabel={speech}
        onPress={props.onPress}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: size['touch-min-android-dp'],
          padding: space['3'],
          gap: space['3'],
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: radius.control,
          backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
        })}
      >
        <IconTile icon={props.icon ?? 'map-marker'} tone={props.icon ? 'blue' : 'neutral'} />
        <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
          <AppText variant="headline">{props.name}</AppText>
          {props.address ? (
            <AppText variant="label" tone="ink.600">
              {props.address}
            </AppText>
          ) : null}
          {props.distance || props.outOfArea ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
              {props.distance ? (
                <AppText variant="label" tone="ink.600" style={{ fontVariant: ['tabular-nums'] }}>
                  {props.distance}
                </AppText>
              ) : null}
              {props.outOfArea ? (
                <AppText variant="label" tone="ink.600">
                  {t('search.out_of_area')}
                </AppText>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
      {props.onAddFavorite ? (
        <Pressable
          testID={props.testID ? `${props.testID}-favorite` : undefined}
          accessibilityRole="button"
          accessibilityLabel={`${t('search.add_favorite')}, ${props.name}`}
          onPress={props.onAddFavorite}
          style={({ pressed }) => ({
            width: size['touch-min-android-dp'],
            height: size['touch-min-android-dp'],
            borderRadius: radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colorAt('surface.sunken') : 'transparent',
          })}
        >
          <Icon name="star-outline" size={26} tone="brand.coral" />
        </Pressable>
      ) : null}
    </View>
  );
}
