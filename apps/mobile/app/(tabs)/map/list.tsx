import {
  FACILITY_NEARBY_RADIUS,
  FacilityInterest,
  type EnvTilesMetaResponse,
  type FacilitiesNearbyResponse,
  type StationsNearbyResponse,
} from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { DEFAULT_MAP_CENTER } from '@modu/ui/map';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { servingRouteSummary } from '../../../src/features/bus/serving-routes.ts';
import { isUnverified, statusText, typeName } from '../../../src/features/facilities/present.ts';
import {
  fetchEnvMeta,
  fetchNearbyFacilities,
  fetchNearbyBusBoard,
  isFacilityOutsideArea,
  MAX_FACILITY_LOCATION_ERROR_M,
} from '../../../src/features/map/api.ts';
import { envLayers, legendLines } from '../../../src/features/map/env-layers.ts';
import { LegendBody } from '../../../src/features/map/EnvLegendView.tsx';
import { distanceText, rowParts, type Point } from '../../../src/features/map/geo.ts';
import { useHere } from '../../../src/features/map/here.ts';
import { goToFavorite } from '../../../src/features/map/home.tsx';
import { STORED_BUS_FETCH_DATE } from '../../../src/features/offline/bus-stops.ts';
import { startReport } from '../../../src/features/report/start.ts';
import { tripStore, useFavorites } from '../../../src/features/search/stores.ts';
import { useSettings } from '../../../src/features/settings/index.ts';
import { fetchNearbyStations, stationSession } from '../../../src/features/stations/stations.ts';
import { routeLevelOf } from '../../../src/features/settings/schema.ts';
import { BackButton } from '../../../src/ui/BackButton.tsx';
import { Chip } from '../../../src/ui/Chip.tsx';
import { Icon, type IconName } from '../../../src/ui/Icon.tsx';

const MAX_STOPS = 5;
const MAX_FACILITIES = 10;

type Load<T> =
  { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'failed'; error: unknown };

function useLoad<T>(key: string | null, fn: () => Promise<T>, refresh = 0): [Load<T>, () => void] {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; request: string; load: Load<T> } | null>(null);
  const k = key === null ? null : `${key}:${attempt}:${refresh}`;
  useEffect(() => {
    if (k === null || key === null) return undefined;
    let alive = true;
    fn().then(
      (data) => alive && setState({ key, request: k, load: { kind: 'ready', data } }),
      (error: unknown) => alive && setState({ key, request: k, load: { kind: 'failed', error } }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  const loaded =
    state?.key === key && (state.request === k || state.load.kind === 'ready') ? state.load : null;
  return [loaded ?? { kind: 'loading' }, () => setAttempt((n) => n + 1)];
}

export default function NearbyList() {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const [locateAttempt, setLocateAttempt] = useState(0);
  const here = useHere(locateAttempt);
  const { settings } = useSettings();
  const { items: favorites } = useFavorites();
  const layers = useMemo(() => envLayers(settings?.preferences ?? []), [settings?.preferences]);
  const { focus, filter } = useLocalSearchParams<{ focus?: string; filter?: string }>();
  const focusedInterest = FacilityInterest.options.find((interest) => interest === focus);
  const interests = focusedInterest ? [focusedInterest] : (settings?.facility_interests ?? []);
  const wantStops = interests.includes('BUS_STOP') || filter === 'stops';
  const facInterests = interests.filter((i) => i !== 'BUS_STOP');
  const fix = here.kind === 'ok' ? here : here.kind === 'locating' ? here.previous : undefined;
  const point: Point | null = fix ? { lat: fix.lat, lng: fix.lng } : null;
  const pointRevision = here.kind === 'locating' ? (here.previousAttempt ?? 0) : locateAttempt;
  const facilityLocationTooUncertain =
    fix?.accuracyM !== undefined &&
    fix.accuracyM !== null &&
    fix.accuracyM > MAX_FACILITY_LOCATION_ERROR_M;
  const pointKey = point ? `${point.lat.toFixed(5)},${point.lng.toFixed(5)}` : null;
  const stopsAtCurrentLocation = point !== null && !facilityLocationTooUncertain;
  const stopsCenter = stopsAtCurrentLocation ? point : DEFAULT_MAP_CENTER;
  const center = point
    ? { type: 'Point' as const, coordinates: [point.lng, point.lat] as [number, number] }
    : null;

  const [meta, retryMeta] = useLoad<EnvTilesMetaResponse>(layers.length > 0 ? 'meta' : null, () =>
    fetchEnvMeta(),
  );
  const [stops, retryStops] = useLoad(
    wantStops ? `stops:${stopsAtCurrentLocation ? pointKey : 'suwon-map'}` : null,
    () => fetchNearbyBusBoard(stopsCenter),
    pointRevision,
  );
  const [facilities, retryFacilities] = useLoad<FacilitiesNearbyResponse>(
    facInterests.length > 0 && pointKey && !facilityLocationTooUncertain
      ? `fac:${pointKey}:${facInterests.join(',')}:${(settings?.constraints ?? []).join(',')}:${routeLevelOf(settings)}`
      : null,
    async () => {
      const req = {
        center: center!,
        interests: facInterests,
        constraints: settings?.constraints ?? [],
        level: routeLevelOf(settings),
      };
      const near = await fetchNearbyFacilities({
        ...req,
        radius_m: FACILITY_NEARBY_RADIUS.default,
      });
      return near.items.length > 0
        ? near
        : fetchNearbyFacilities({ ...req, radius_m: FACILITY_NEARBY_RADIUS.max });
    },
    pointRevision,
  );

  const [stations] = useLoad<StationsNearbyResponse>(
    pointKey && !focusedInterest ? `stn:${pointKey}` : null,
    () => fetchNearbyStations(point!),
    pointRevision,
  );
  const stationData = stations.kind === 'ready' ? stations.data : null;
  useEffect(() => {
    if (stationData) stationSession.put(stationData.items);
  }, [stationData]);
  const stationItems = stationData?.items ?? [];

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  const goTo = (name: string, lat: number, lng: number) => {
    tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
    tripStore.setField('destination', { kind: 'place', name, lat, lng });
    router.push('/routes');
  };
  const needLocation = here.kind === 'denied' || here.kind === 'unavailable';
  const locationIssue =
    here.kind === 'denied'
      ? Platform.OS === 'web'
        ? 'map.list.web_permission'
        : 'map.list.need_location'
      : here.kind === 'unavailable' && here.reason === 'services-disabled'
        ? 'map.location.services_disabled'
        : 'map.location.unavailable';

  const groups: Group[] = [
    ...(favorites.length > 0 ? (['favorites'] as const) : []),
    ...(wantStops ? (['stops'] as const) : []),
    ...(facInterests.length > 0 ? (['facilities'] as const) : []),
    ...(stationItems.length > 0 ? (['stations'] as const) : []),
  ];
  const [picked, setPicked] = useState<Group | 'all'>(
    filter === 'stops' || filter === 'facilities' || filter === 'favorites' || filter === 'stations'
      ? filter
      : 'all',
  );
  const shown = (g: Group) => picked === 'all' || picked === g;
  const facilityOutsideArea =
    facilities.kind === 'failed' && isFacilityOutsideArea(facilities.error);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}>
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['5'] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <BackButton testID="list-back" fallback="/map" />
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={t('map.list.title')}
            style={{ flex: 1 }}
          >
            <AppText variant="title">{t('map.list.title')}</AppText>
          </View>
        </View>

        <View
          testID="list-here"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space['3'],
            padding: space['3'],
            paddingLeft: space['4'],
            borderRadius: radius.card,
            backgroundColor: colorAt('surface.card'),
            borderWidth: 1,
            borderColor: colorAt('line.card'),
          }}
        >
          <Icon name="crosshairs-gps" tone="brand.route" />
          <View style={{ flex: 1 }}>
            {here.kind === 'locating' ? (
              <AppText tone="ink.600">{t('map.location.locating')}</AppText>
            ) : here.kind === 'ok' ? (
              <AppText accessibilityLabel={tSpeech('map.list.here', { m: here.accuracyM ?? 0 })}>
                {t('map.list.here', { m: here.accuracyM ?? 0 })}
              </AppText>
            ) : (
              <View style={{ gap: space['2'] }}>
                <AppText tone="ink.600">{t(locationIssue)}</AppText>
                {Platform.OS !== 'web' ? (
                  <Button
                    variant="secondary"
                    label={t('map.location.open_settings')}
                    onPress={() => void Linking.openSettings()}
                  />
                ) : null}
              </View>
            )}
          </View>
          <Pressable
            testID="list-relocate"
            accessibilityRole="button"
            accessibilityLabel={t('map.list.relocate')}
            onPress={() => setLocateAttempt((n) => n + 1)}
            style={({ pressed }) => ({
              width: size['touch-min-android-dp'],
              height: size['touch-min-android-dp'],
              borderRadius: radius.pill,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.sunken'),
            })}
          >
            <Icon name="refresh" tone="ink.900" />
          </Pressable>
        </View>

        {groups.length > 1 ? (
          <ScrollView
            horizontal
            testID="list-filter"
            accessibilityRole="tablist"
            accessibilityLabel={t('map.list.filter')}
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: space['2'] }}
          >
            {(['all', ...groups] as const).map((g) => (
              <Chip
                key={g}
                role="tab"
                testID={`list-filter-${g}`}
                label={t(`map.list.filter.${g}`)}
                selected={picked === g}
                onPress={() => setPicked(g)}
              />
            ))}
          </ScrollView>
        ) : null}

        {layers.length > 0 && picked === 'all' ? (
          <Area title={t('map.list.env')} testID="list-env">
            {meta.kind === 'loading' ? (
              <AppText tone="ink.600">{t('map.list.loading')}</AppText>
            ) : meta.kind === 'failed' ? (
              <Retry text={t('env.failed')} onRetry={retryMeta} />
            ) : (
              <View
                style={{
                  padding: space['4'],
                  borderRadius: radius.card,
                  borderWidth: 1,
                  borderColor: colorAt('line.card'),
                  backgroundColor: colorAt('surface.card'),
                }}
              >
                <LegendBody lines={legendLines(layers, meta.data)} noteTestID="list-env-note" />
              </View>
            )}
          </Area>
        ) : null}

        {favorites.length > 0 && shown('favorites') ? (
          <Area title={t('map.list.favorites')} testID="list-favorites">
            {favorites.map((f) => {
              const name =
                f.label === 'CUSTOM' ? f.name : `${t(`fav.label.${f.label}`)}, ${f.name}`;
              const parts = point
                ? rowParts(name, point, { lat: f.lat, lng: f.lng })
                : { name, meta: null, speech: name };
              return (
                <Row
                  key={f.id}
                  testID={`list-fav-${f.id}`}
                  icon="star"
                  tone="brand.coral"
                  parts={parts}
                  onGo={() => goToFavorite(f)}
                />
              );
            })}
          </Area>
        ) : null}

        {wantStops && shown('stops') ? (
          <Area title={t('map.list.stops')} testID="list-stops">
            {!stopsAtCurrentLocation ? (
              <AppText variant="label" tone="ink.600">
                {t('bus.home.map_base')}
              </AppText>
            ) : null}
            {stops.kind === 'loading' ? (
              <AppText tone="ink.600">{t('map.list.loading')}</AppText>
            ) : stops.kind === 'failed' ? (
              <Retry text={t('map.list.failed')} onRetry={retryStops} />
            ) : stops.data.items.length === 0 ? (
              <AppText tone="ink.600">{t('map.list.stops_none')}</AppText>
            ) : (
              stops.data.items.slice(0, MAX_STOPS).map((st) => {
                const lines = servingRouteSummary(st.routeNumbers);
                const distance = distanceText(st.distance_m);
                const parts = stopsAtCurrentLocation
                  ? rowParts(st.name, stopsCenter, { lat: st.lat, lng: st.lng }, st.distance_m)
                  : { name: st.name, meta: distance, speech: `${st.name}, ${distance.speech}` };
                return (
                  <Row
                    key={st.station_id}
                    testID={`list-stop-${st.station_id}`}
                    icon="bus-stop"
                    tone="ink.600"
                    parts={parts}
                    {...(lines ? { tag: { screen: lines, speech: lines } } : {})}
                    onGo={() => goTo(st.name, st.lat, st.lng)}
                  />
                );
              })
            )}
            {stops.kind === 'ready' && stops.data.items.some((item) => item.routeNumbers) ? (
              <AppText variant="caption" tone="ink.600">
                {t('bus.home.serving_source', { date: STORED_BUS_FETCH_DATE })}
              </AppText>
            ) : null}
          </Area>
        ) : null}

        {facInterests.length > 0 && shown('facilities') ? (
          <Area title={t('map.list.facilities')} testID="list-facilities">
            {facilityLocationTooUncertain || facilityOutsideArea || (!point && needLocation) ? (
              <View style={{ gap: space['2'] }}>
                {point ? (
                  <AppText tone="ink.600">
                    {t(
                      facilityLocationTooUncertain
                        ? 'map.facilities.location_uncertain'
                        : 'map.facilities.coverage',
                    )}
                  </AppText>
                ) : null}
                <Button
                  testID="list-suwon-facilities"
                  variant="secondary"
                  label={t('map.facilities.suwon')}
                  onPress={() =>
                    router.push({
                      pathname: '/search-map',
                      params: { tab: 'discover', area: 'suwon' },
                    })
                  }
                />
              </View>
            ) : !point ? (
              <AppText tone="ink.600">{t('map.list.loading')}</AppText>
            ) : facilities.kind === 'loading' ? (
              <AppText tone="ink.600">{t('map.list.loading')}</AppText>
            ) : facilities.kind === 'failed' ? (
              <Retry text={t('map.list.failed')} onRetry={retryFacilities} />
            ) : facilities.data.items.length === 0 ? (
              <AppText tone="ink.600">{t('map.list.facilities_none')}</AppText>
            ) : (
              facilities.data.items
                .slice(0, MAX_FACILITIES)
                .map((f) => (
                  <Row
                    key={f.facility_id}
                    testID={`list-fac-${f.facility_id}`}
                    icon={FACILITY_ICON[f.type] ?? 'map-marker'}
                    tone={isUnverified(f) ? 'ink.600' : 'brand.route-ink'}
                    tag={isUnverified(f) ? statusText(f) : undefined}
                    parts={rowParts(
                      `${f.name}, ${typeName(f)}`,
                      point,
                      { lat: f.lat, lng: f.lng },
                      f.distance_m,
                    )}
                    onGo={() => goTo(f.name, f.lat, f.lng)}
                  />
                ))
            )}
          </Area>
        ) : null}

        {point && stationItems.length > 0 && shown('stations') ? (
          <Area title={t('station.list')} testID="list-stations">
            {stationItems.map((st) => (
              <Row
                key={st.station_id}
                testID={`list-station-${st.station_id}`}
                icon="subway-variant"
                tone="brand.route"
                tag={
                  st.lines.length > 0
                    ? {
                        screen: st.lines.join(', '),
                        speech: t('station.lines', { lines: st.lines.join(', ') }),
                      }
                    : undefined
                }
                parts={rowParts(st.name, point, { lat: st.lat, lng: st.lng }, st.distance_m)}
                action={{ label: t('station.guide'), icon: 'information-outline' }}
                onGo={() => router.push(`/station/${st.station_id}`)}
              />
            ))}
          </Area>
        ) : null}

        <Button testID="list-report" label={t('map.list.report')} onPress={startReport} />
      </ScrollView>
    </SafeAreaView>
  );
}

type Group = 'favorites' | 'stops' | 'facilities' | 'stations';

const FACILITY_ICON: Partial<Record<string, IconName>> = {
  REST_AREA: 'bench',
  SHELTER: 'home-thermometer-outline',
  TOILET_ACCESSIBLE: 'toilet',
  TOILET_PUBLIC: 'toilet',
  ELEVATOR: 'elevator',
  RAMP: 'slope-uphill',
  ACCESSIBLE_ENTRANCE: 'door-open',
  WHEELCHAIR_CHARGER: 'battery-charging',
};

function Area(props: { title?: string; testID: string; children: ReactNode }) {
  return (
    <View testID={props.testID} style={{ gap: space['2'] }}>
      {props.title ? (
        <AppText variant="label" weight={700} tone="ink.600" accessibilityRole="header">
          {props.title}
        </AppText>
      ) : null}
      {props.children}
    </View>
  );
}

function Row(props: {
  testID: string;
  icon: IconName;
  tone: string;
  parts: { name: string; meta: { screen: string; speech: string } | null; speech: string };
  tag?: { screen: string; speech: string };
  action?: { label: string; icon: IconName };
  onGo: () => void;
}) {
  const action = props.action ?? {
    label: t('map.list.directions'),
    icon: 'directions' as IconName,
  };
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={`${props.parts.speech}${props.tag ? `, ${props.tag.speech}` : ''}, ${action.label}`}
      onPress={props.onGo}
      style={({ pressed }) => ({
        minHeight: size['primary-action'],
        paddingVertical: space['3'],
        paddingHorizontal: space['4'],
        gap: space['3'],
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: colorAt('surface.sunken'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={props.icon} tone={props.tone} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="headline">{`${props.parts.name} `}</AppText>
        {props.tag ? (
          <AppText variant="label" tone="ink.600">
            {props.tag.screen}
          </AppText>
        ) : null}
        {props.parts.meta ? (
          <AppText variant="label" tone="ink.600">
            {props.parts.meta.speech}
          </AppText>
        ) : null}
      </View>
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: colorAt('surface.selected'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={action.icon} tone="brand.route" />
      </View>
    </Pressable>
  );
}

function Retry(props: { text: string; onRetry: () => void }) {
  return (
    <View style={{ gap: space['2'] }}>
      <AppText accessibilityRole="alert">{props.text}</AppText>
      <Button variant="secondary" label={t('map.list.retry')} onPress={props.onRetry} />
    </View>
  );
}
