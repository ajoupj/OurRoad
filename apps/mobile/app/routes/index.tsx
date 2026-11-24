import type { WalkRoute, WalkRouteRequestInput, WalkRouteResponse } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { EMPTY_SCENE } from '@modu/ui/map';
import { AppText, Button, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  Share,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../../src/api/client.ts';
import { withFavorites } from '../../src/features/map/favorites-scene.ts';
import { MapView } from '../../src/features/map/MapView.tsx';
import { useHere } from '../../src/features/map/here.ts';
import { facilityFocus, useFacilityFocus } from '../../src/features/facilities/focus.ts';
import { facilityMapLayer } from '../../src/features/facilities/present.ts';
import {
  NoRouteView,
  RouteCard,
  RouteTabs,
  SlopeStrip,
  ToolTile,
  type RouteTab,
} from '../../src/features/routes/components.tsx';
import {
  appliedConditions,
  countText,
  fallbackPhrase,
  isRelaxed,
  needsNotice,
  NO_ROUTE_REASON_KEY,
  rankLabel,
  routeScene,
  statusPhrase,
  summaryPhrase,
  timeDistance,
  violationsPhrase,
} from '../../src/features/routes/present.ts';
import { requestHeadingPermission } from '../../src/features/navigate/heading.ts';
import { RouteCarousel } from '../../src/features/routes/RouteCarousel.tsx';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import {
  buildWalkRequest,
  calculateWalkRoutes,
  resolveOrigin,
  type Coord,
} from '../../src/features/routes/request.ts';
import { FacilitiesPanel } from '../../src/features/facilities/FacilitiesPanel.tsx';
import { facilitySession } from '../../src/features/facilities/session.ts';
import { routeSession, useRouteSession } from '../../src/features/routes/session.ts';
import { shareMessage } from '../../src/features/routes/share-link.ts';
import {
  hasTripCoordinates,
  tripStore,
  useFavorites,
  useTrip,
} from '../../src/features/search/stores.ts';
import { openTripPlanner, useTripSwap } from '../../src/features/search/trip-navigation.ts';
import {
  localDay,
  tiredActive,
  useRoutingSettings,
  withExtraConstraints,
} from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { DemoNetworkNote } from '../../src/ui/DemoNetworkNote.tsx';
import { OFFLINE_POLICY_VERSION } from '../../src/features/offline/solver.ts';
import { floatSurface } from '../../src/ui/float.ts';
import { GuidanceModal, MAP_FILL } from '../../src/ui/Guidance.tsx';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';
import { Sheet } from '../../src/ui/Sheet.tsx';
import { radioGroupKeys } from '../../src/ui/web-choice-keys.ts';

const FACILITY_SHEET_RATIO = 0.55;
const ANDROID_INITIAL_SHEET_HEIGHT = 320;
const MAP_TOP_CLEARANCE = 200;
const FOCUS_BOX_DEG = 0.0013;
const FAILS_BEFORE_WAIT = 3;
const LOADING_ANNOUNCE_MS = 3_000;

type Load =
  | { kind: 'loading' }
  | {
      kind: 'ready';
      res: WalkRouteResponse;
      origin: Coord;
      destination: Coord;
      today: string;
    }
  | { kind: 'error'; reason: 'offline' | 'timeout' | 'failed'; fails: number }
  | { kind: 'need_destination' }
  | { kind: 'location_unavailable' };

export default function RouteResult() {
  const { origin, destination, companion } = useTrip();
  const { swap, swapping } = useTripSwap();
  const settings = useRoutingSettings();
  const screenReader = useScreenReaderEnabled();
  const { selectedRank } = useRouteSession();
  const largeLayout = useIsLargeLayout();
  const large = useTextScale() === 'XLARGE' || largeLayout;
  const [result, setResult] = useState<{ key: string; load: Load } | null>(null);
  const [tabSelection, setTabSelection] = useState<{
    value: RouteTab;
    destination: typeof destination;
  }>({
    value: 'info',
    destination,
  });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState(false);
  const [noticed, setNoticed] = useState<readonly string[]>([]);
  const fails = useRef(0);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const listRef = useRef<ComponentRef<typeof View>>(null);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const initialSheetHeight = Platform.OS === 'android' ? ANDROID_INITIAL_SHEET_HEIGHT : undefined;
  const [expandedState, setExpanded] = useState<boolean | null>(null);
  const [measuredScreenH, setScreenH] = useState(0);
  const screenH = measuredScreenH || windowHeight;
  const [topH, setTopH] = useState(0);
  const [sheetH, setSheetH] = useState(initialSheetHeight ?? 260);

  const asked = useMemo(
    () => (settings ? withExtraConstraints(settings, companion) : null),
    [settings, companion],
  );
  const constraints = useMemo(() => asked?.constraints ?? [], [asked?.constraints]);
  const baseKey = JSON.stringify([
    origin,
    destination,
    asked?.constraints,
    settings?.preferences,
    settings?.accessibility.voice,
    settings?.wheelchair_width_cm,
    settings?.tired?.date,
    settings?.route_level,
    screenReader,
  ]);
  const requestKey = JSON.stringify([baseKey, attempt]);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  const hasDestination = hasTripCoordinates(destination);
  const here = useHere(0, !hasDestination);
  const load = useMemo<Load>(
    () =>
      !hasDestination
        ? { kind: 'need_destination' }
        : result?.key === requestKey
          ? result.load
          : { kind: 'loading' },
    [hasDestination, result, requestKey],
  );

  useEffect(() => {
    if (!settings || screenReader === null) return undefined;
    if (destination?.lat === undefined || destination.lng === undefined) return undefined;
    let alive = true;
    const controller = new AbortController();
    const key = requestKey;
    const setLoad = (next: Load) => setResult({ key, load: next });
    const dest: Coord = { lat: destination.lat, lng: destination.lng };
    const slow = setTimeout(() => announce(t('route.loading_long')), LOADING_ANNOUNCE_MS);
    void (async () => {
      const o = await resolveOrigin(origin);
      if (!alive) return;
      if (o.status !== 'ok') {
        clearTimeout(slow);
        setLoad({ kind: 'location_unavailable' });
        announce(t('route.location_unavailable'));
        return;
      }
      const tripSettings = withExtraConstraints(settings, tripStore.getState().companion);
      const body: WalkRouteRequestInput = buildWalkRequest(
        o.origin,
        dest,
        tripSettings,
        screenReader,
      );
      try {
        const res = await calculateWalkRoutes(body, controller.signal);
        if (!alive) return;
        fails.current = 0;
        routeSession.setResponse(res, dest);
        facilitySession.reset();
        const today = new Date().toISOString().slice(0, 10);
        setLoad({ kind: 'ready', res, origin: o.origin, destination: dest, today });
        const offline = res.policy_version === OFFLINE_POLICY_VERSION;
        if (res.no_route_reason) {
          announce(`${t('route.no_route.title')}. ${t(NO_ROUTE_REASON_KEY[res.no_route_reason])}`);
        } else {
          const first = fallbackPhrase(res);
          announce(
            [offline ? t('route.offline.source') : null, first?.speech, summaryPhrase(res)?.speech]
              .filter(Boolean)
              .join(' '),
          );
        }
      } catch (e) {
        if (!alive) return;
        fails.current += 1;
        const reason =
          e instanceof ApiError && e.slug === 'network'
            ? 'offline'
            : e instanceof ApiError && e.slug === 'route-timeout'
              ? 'timeout'
              : 'failed';
        setLoad({ kind: 'error', reason, fails: fails.current });
        announce(errorText(reason, fails.current));
      } finally {
        clearTimeout(slow);
      }
    })();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(slow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const res = load.kind === 'ready' ? load.res : null;
  const routes = res?.routes ?? [];
  const selected = routes.find((r) => r.rank === selectedRank) ?? routes[0] ?? null;
  const facilitiesAvailable = !!selected && !res?.no_route_reason;
  const tab =
    facilitiesAvailable && tabSelection.destination === destination ? tabSelection.value : 'info';
  const selectedRelaxed = selected !== null && isRelaxed(selected);
  const fallbackLine = res ? fallbackPhrase(res) : null;
  const relaxedList = selected ? violationsPhrase(selected) : null;
  const startGuidance = () => {
    if (selected && needsNotice(selected) && !noticed.includes(selected.route_id)) {
      setNotice(true);
      announce(
        selectedRelaxed && relaxedList
          ? `${t('route.relaxed_notice.title')}. ${tSpeech('route.relaxed_notice.body', { list: relaxedList.speech })}`
          : `${t('route.unverified_notice.title')}. ${tSpeech('route.unverified_notice.body')}`,
      );
      return;
    }
    requestHeadingPermission();
    router.push('/navigate');
  };
  const { items: favorites } = useFavorites();
  const focus = useFacilityFocus();
  const onFacilities = tab === 'facilities';
  const expanded = expandedState ?? screenReader === true;
  const facilityLayer = useMemo(
    () => (onFacilities ? facilityMapLayer(focus.items, focus.selectedId) : null),
    [onFacilities, focus.items, focus.selectedId],
  );
  const scene = useMemo(() => {
    const base = withFavorites(
      load.kind === 'ready'
        ? routeScene(load.res, selected?.rank ?? 1, load.origin, load.destination)
        : EMPTY_SCENE,
      favorites,
    );
    if (!facilityLayer) return base;
    return {
      ...base,
      routes: base.routes.filter((r) => r.selected),
      markers: [...base.markers, ...facilityLayer.markers],
      dots: [...(base.dots ?? []), ...facilityLayer.dots],
    };
  }, [load, selected?.rank, favorites, facilityLayer]);

  const facilitySheetH = Math.round(screenH * FACILITY_SHEET_RATIO);
  const mapTop = topH || MAP_TOP_CLEARANCE;
  const mapBottom = onFacilities ? facilitySheetH : sheetH;
  const picked = onFacilities ? focus.items.find((i) => i.facility_id === focus.selectedId) : null;
  const fit = useMemo(
    () =>
      picked
        ? {
            points: [
              { lat: picked.lat - FOCUS_BOX_DEG, lng: picked.lng - FOCUS_BOX_DEG },
              { lat: picked.lat + FOCUS_BOX_DEG, lng: picked.lng + FOCUS_BOX_DEG },
            ],
            padding: { top: mapTop + 16, right: 40, bottom: mapBottom + 16, left: 40 },
          }
        : (onFacilities || !expanded) && selected && load.kind === 'ready'
          ? {
              points: [
                load.origin,
                ...selected.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
                load.destination,
              ],
              padding: { top: mapTop + 16, right: 40, bottom: mapBottom + 16, left: 40 },
            }
          : undefined,
    [picked, selected, load, mapTop, mapBottom, onFacilities, expanded],
  );

  const changeTab = (next: RouteTab) => {
    setTabSelection({ value: next, destination });
    if (next === 'facilities') setExpanded(true);
    else facilityFocus.reset();
    announce(
      t('route.tab.changed', {
        name: t(next === 'info' ? 'route.tab.info' : 'route.tab.facilities'),
      }),
    );
  };

  const fromName = origin?.name ?? t('search.current_location');
  const toName = destination?.name ?? '';
  const tired = tiredActive(settings, localDay(new Date()));
  const applied = [appliedConditions(constraints), tired ? t('tired.badge') : null]
    .filter(Boolean)
    .join(', ');
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/map'));

  const selectedSummary =
    res && selected
      ? {
          screen: timeDistance(selected).screen,
          speech: `${countText(res)}. ${[
            rankLabel(selected.rank),
            statusPhrase(selected).speech,
            timeDistance(selected).speech,
          ].join(', ')}`,
        }
      : null;

  const pickRoute = (rank: number) => {
    if (!selected || rank === selected.rank) return;
    routeSession.select(rank);
    announce(
      t('route.selected', {
        name:
          rank === 1 ? t('route.badge.recommended') : t('route.badge.alternative', { n: rank - 1 }),
      }),
    );
  };
  const routeCard = (r: WalkRoute, onFocus?: () => void) => (
    <RouteCard
      route={r}
      total={routes.length}
      selected={r.rank === selected?.rank}
      constraints={constraints}
      preferences={settings?.preferences ?? []}
      today={load.kind === 'ready' ? load.today : undefined}
      compact={large && !expanded}
      onSelect={() => pickRoute(r.rank)}
      {...(onFocus ? { onFocus } : {})}
    />
  );

  let peek: ReactNode = null;
  if (load.kind === 'loading') {
    peek = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <Icon name="map-search-outline" size={22} tone="ink.600" />
        <AppText testID="route-loading" tone="ink.600">
          {t('route.loading')}
        </AppText>
      </View>
    );
  } else if (load.kind === 'need_destination') {
    peek = (
      <View style={{ gap: space['3'] }}>
        <AppText>{t('route.need_destination')}</AppText>
        <Button
          label={t('route.choose_destination')}
          onPress={() => router.navigate('/search?field=destination')}
        />
      </View>
    );
  } else if (load.kind === 'location_unavailable') {
    peek = (
      <View testID="route-location-unavailable" style={{ gap: space['3'] }}>
        <AppText accessibilityRole="alert">{t('route.location_unavailable')}</AppText>
        <Button
          label={t('route.change_origin')}
          onPress={() => router.navigate('/search?field=origin')}
        />
      </View>
    );
  } else if (load.kind === 'error') {
    peek = (
      <View testID="route-error" style={{ gap: space['3'] }}>
        <AppText accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {errorText(load.reason, load.fails)}
        </AppText>
        <Button
          testID="route-retry"
          label={t('route.retry')}
          onPress={() => setAttempt((n) => n + 1)}
        />
      </View>
    );
  } else if (res?.no_route_reason) {
    peek = (
      <NoRouteView
        reason={res.no_route_reason}
        origin={load.kind === 'ready' ? load.origin : undefined}
        onFindBus={() => openTripPlanner('transit')}
        onChangeConditions={() => router.push('/onboarding/conditions?mode=edit')}
      />
    );
  } else if (selected && selectedSummary) {
    peek = (
      <>
        <View
          ref={listRef}
          testID="route-summary"
          accessibilityRole="radiogroup"
          accessibilityLabel={selectedSummary.speech}
          accessibilityLiveRegion="polite"
          {...radioGroupKeys}
        >
          {large ? (
            routeCard(selected)
          ) : (
            <RouteCarousel
              testID="route-cards"
              count={routes.length}
              index={Math.max(
                0,
                routes.findIndex((r) => r.rank === selected.rank),
              )}
              onIndex={(i) => {
                const r = routes[i];
                if (r) pickRoute(r.rank);
              }}
              renderItem={(i, onFocus) => {
                const r = routes[i];
                return r ? routeCard(r, onFocus) : null;
              }}
            />
          )}
        </View>
        {fallbackLine ? (
          <AppText
            testID="route-fallback"
            variant="label"
            tone={selectedRelaxed ? 'status.danger' : 'ink.600'}
            accessibilityLabel={fallbackLine.speech}
          >
            {fallbackLine.screen}
          </AppText>
        ) : null}
      </>
    );
  }

  const previewAction = (
    <Button
      testID="route-preview"
      variant="secondary"
      label={t('route.preview')}
      leadingIcon={(tone) => <Icon name="eye-outline" size={18} tone={tone} />}
      labelSuffix={t('route.practice.speech')}
      onPress={() => router.push('/navigate?practice=1')}
    />
  );
  const footer =
    tab === 'info' && selected ? (
      <View
        style={{
          flexDirection: large ? 'column' : 'row-reverse',
          gap: space['2'],
          paddingBottom: insets.bottom,
        }}
      >
        <View style={large ? undefined : { flex: 3 }}>
          <Button
            testID="route-start"
            label={t('route.start')}
            leadingIcon={(tone) => <Icon name="directions" size={20} tone={tone} />}
            onPress={startGuidance}
          />
        </View>
        {large ? null : <View style={{ flex: 2 }}>{previewAction}</View>}
      </View>
    ) : undefined;

  const offline = res?.policy_version === OFFLINE_POLICY_VERSION;
  const overview =
    !onFacilities || res?.demo_network || offline ? (
      <View style={{ gap: space['3'] }}>
        {onFacilities ? null : peek}
        {res?.demo_network ? <DemoNetworkNote testID="route-demo-network" /> : null}
        {offline ? (
          <AppText testID="route-offline-source" tone="ink.600" variant="label">
            {t('route.offline.source')}
          </AppText>
        ) : null}
      </View>
    ) : null;

  return (
    <View
      style={{ flex: 1, backgroundColor: colorAt('surface.map-base') }}
      onLayout={(e) => setScreenH(e.nativeEvent.layout.height)}
    >
      <View
        ref={titleRef}
        accessible
        accessibilityRole="header"
        accessibilityLabel={t('route.title')}
        style={{ position: 'absolute', top: 0, left: 0, width: 1, height: 1 }}
      />
      <MapView
        scene={scene}
        fit={fit}
        center={
          load.kind === 'ready'
            ? load.origin
            : !hasDestination && here.kind === 'ok'
              ? { lat: here.lat, lng: here.lng }
              : undefined
        }
        onShowList={() => {
          setExpanded(true);
          if (listRef.current) AccessibilityInfo.sendAccessibilityEvent(listRef.current, 'focus');
        }}
        style={MAP_FILL}
        overlayInsetTop={topH}
        onRoutePress={(id) => {
          const r = routes.find((x) => x.route_id === id);
          if (r) pickRoute(r.rank);
        }}
        overlayInsetBottom={mapBottom}
        hideZoomControls
      />

      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        onLayout={(e) => setTopH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3 }}
      >
        <View
          style={{
            ...floatSurface(),
            marginHorizontal: space['3'],
            marginTop: space['2'],
            borderRadius: radius.card,
            paddingBottom: space['2'],
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: space['1'],
            }}
          >
            <Pressable
              testID="route-back"
              accessibilityRole="button"
              accessibilityLabel={t('route.back')}
              onPress={goBack}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="arrow-left" size={26} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <TripLine
                testID="route-origin"
                icon="circle-outline"
                tone="brand.teal"
                caption={t('trip.origin')}
                value={fromName}
                onPress={() => router.navigate('/search?field=origin')}
              />
              <View style={{ height: 1, backgroundColor: colorAt('line.divider') }} />
              <TripLine
                testID="route-destination"
                icon="map-marker-outline"
                tone="brand.route-ink"
                caption={t('trip.destination')}
                value={toName || t('trip.destination_empty')}
                onPress={() => router.navigate('/search?field=destination')}
              />
            </View>
            <Pressable
              testID="route-swap"
              accessibilityRole="button"
              accessibilityLabel={t('trip.swap')}
              accessibilityState={{ disabled: swapping || !hasDestination, busy: swapping }}
              disabled={swapping || !hasDestination}
              onPress={() => void swap()}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="swap-vertical" size={26} tone="ink.600" />
            </Pressable>
          </View>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: space['2'],
              paddingHorizontal: space['2'],
              paddingTop: space['1'],
              borderTopWidth: 1,
              borderTopColor: colorAt('line.divider'),
              marginHorizontal: space['2'],
            }}
          >
            <View
              accessibilityRole="tablist"
              style={{
                flexDirection: 'row',
                padding: 2,
                gap: 2,
                borderRadius: radius.pill,
                backgroundColor: colorAt('surface.chip'),
              }}
            >
              <ModeTab
                testID="route-mode-walk"
                icon="walk"
                label={t('trip.mode.walk')}
                selected
                onPress={() => undefined}
              />
              <ModeTab
                testID="route-mode-bus"
                icon="bus"
                label={t('trip.mode.transit')}
                selected={false}
                onPress={() => openTripPlanner('transit')}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: space['2'], marginLeft: 'auto' }}>
              <IconAction
                testID="route-applied"
                icon="tune-variant"
                label={`${applied}, ${t('route.applied.change')}`}
                count={constraints.length}
                onPress={() => router.push('/onboarding/conditions?mode=edit')}
              />
              <IconAction
                testID="route-companion"
                icon="account-multiple-plus-outline"
                label={
                  companion.length
                    ? `${t('route.companion.count', { n: companion.length })}, ${t('route.companion.detail')}`
                    : `${t('route.companion')}, ${t('route.companion.detail')}`
                }
                count={companion.length}
                onPress={() => router.push('/routes/companion')}
              />
            </View>
          </View>
        </View>
      </SafeAreaView>

      <Sheet
        testID="route-sheet"
        title={
          onFacilities
            ? t('route.tab.facilities')
            : res && routes.length
              ? countText(res)
              : t('route.title')
        }
        expanded={expanded}
        onExpandedChange={setExpanded}
        onTargetHeightChange={setSheetH}
        initialCollapsedHeight={initialSheetHeight}
        maxHeight={Math.max(0, onFacilities ? facilitySheetH : screenH - topH)}
        peek={
          <>
            <RouteTabs value={tab} onChange={changeTab} facilitiesDisabled={!facilitiesAvailable} />
            {expanded ? null : overview}
          </>
        }
        footer={footer}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
      >
        {expanded ? overview : null}
        {tab === 'facilities' && res && selected ? (
          <FacilitiesPanel
            route={selected}
            interests={settings?.facility_interests ?? []}
            constraints={constraints}
            level={res.level}
          />
        ) : null}

        {tab === 'info' && res && selected ? (
          <>
            {large ? previewAction : null}
            {large && routes.length > 1 ? (
              <View style={{ gap: space['3'] }}>
                {routes
                  .filter((r) => r.rank !== selected.rank)
                  .map((r) => (
                    <View key={r.route_id}>{routeCard(r)}</View>
                  ))}
              </View>
            ) : null}
            <SlopeStrip route={selected} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
              <ToolTile
                testID="route-read-aloud"
                icon="volume-high"
                label={t('read.aloud')}
                speech={t('read.aloud.speech')}
                wide={large}
                onPress={() =>
                  guidanceOutput.previewVoice({
                    screen: selectedSummary?.screen ?? '',
                    speech: `${selectedSummary?.speech ?? ''}. ${applied}`,
                  })
                }
              />
              <ToolTile
                testID="route-sheet-open"
                icon="file-document-outline"
                label={t('sheet.open')}
                speech={t('sheet.open.speech')}
                wide={large}
                onPress={() => router.push('/routes/sheet')}
              />
              <ToolTile
                testID="route-share"
                icon="share-variant"
                label={t('share.route')}
                speech={t('share.route.speech')}
                wide={large}
                disabled={destination?.lat === undefined || destination.lng === undefined}
                onPress={() => {
                  if (destination?.lat === undefined || destination.lng === undefined) return;
                  const msg = shareMessage({
                    name: destination.name,
                    lat: destination.lat,
                    lng: destination.lng,
                  });
                  void Share.share({ message: msg }).catch(() => {});
                }}
              />
            </View>
            <View
              accessible
              accessibilityLabel={t('disclaimer.no_realtime_obstacle')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
            >
              <Icon name="eye-outline" size={20} tone="ink.600" />
              <AppText variant="label" tone="ink.600" testID="route-disclaimer" style={{ flex: 1 }}>
                {t('onb.start.obstacle_kw')}
              </AppText>
            </View>
          </>
        ) : null}
      </Sheet>
      {notice && selected && selectedRelaxed && relaxedList ? (
        <GuidanceModal
          testID="route-relaxed-notice"
          visible
          tone="alert"
          icon="alert-outline"
          title={t('route.relaxed_notice.title')}
          body={t('route.relaxed_notice.body', { list: relaxedList.screen })}
          primary={{
            testID: 'route-relaxed-start',
            label: t('route.relaxed_notice.start'),
            onPress: () => {
              requestHeadingPermission();
              setNoticed((ids) => [...ids, selected.route_id]);
              setNotice(false);
              router.push('/navigate');
            },
          }}
          secondary={{
            testID: 'route-relaxed-bus',
            label: t('route.relaxed_notice.bus'),
            onPress: () => {
              setNotice(false);
              openTripPlanner('transit');
            },
          }}
          onRequestClose={() => setNotice(false)}
        />
      ) : notice && selected ? (
        <GuidanceModal
          testID="route-unverified-notice"
          visible
          tone="info"
          icon="map-marker-path"
          title={t('route.unverified_notice.title')}
          body={t('route.unverified_notice.body')}
          primary={{
            testID: 'route-unverified-start',
            label: t('route.unverified_notice.start'),
            onPress: () => {
              requestHeadingPermission();
              setNoticed((ids) => [...ids, selected.route_id]);
              setNotice(false);
              router.push('/navigate');
            },
          }}
          secondary={{
            testID: 'route-unverified-back',
            label: t('route.unverified_notice.back'),
            onPress: () => setNotice(false),
          }}
          onRequestClose={() => setNotice(false)}
        />
      ) : null}
    </View>
  );
}

function errorText(reason: 'offline' | 'timeout' | 'failed', fails: number): string {
  if (fails >= FAILS_BEFORE_WAIT) return t('route.failed_repeated');
  return t(reason === 'timeout' ? 'route.timeout' : 'route.failed');
}

function TripLine(props: {
  testID: string;
  icon: IconName;
  tone: string;
  caption: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={`${props.caption} ${props.value}`}
      accessibilityHint={t('route.header.change')}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minHeight: size['touch-min-android-dp'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        paddingHorizontal: space['2'],
        paddingVertical: space['1'],
        borderRadius: radius.inner,
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <Icon name={props.icon} size={18} tone={props.tone} />
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          columnGap: space['2'],
        }}
      >
        <AppText variant="caption" tone="ink.600">
          {props.caption}
        </AppText>
        <AppText variant="headline" style={{ flexShrink: 1, minWidth: 0 }}>
          {props.value}
        </AppText>
      </View>
    </Pressable>
  );
}

function ModeTab(props: {
  testID: string;
  icon: IconName;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      aria-selected={props.selected}
      onPress={props.onPress}
      style={{
        minHeight: 44,
        minWidth: 76,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: space['3'],
        borderRadius: radius.pill,
        backgroundColor: colorAt(props.selected ? 'surface.card' : 'surface.chip'),
      }}
    >
      <Icon name={props.icon} size={20} tone={props.selected ? 'brand.route' : 'ink.600'} />
      <AppText
        variant="label"
        weight={props.selected ? 700 : 500}
        tone={props.selected ? 'ink.900' : 'ink.600'}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}

function IconAction(props: {
  testID: string;
  icon: IconName;
  label: string;
  count: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colorAt(
          pressed ? 'surface.sunken' : props.count ? 'surface.selected' : 'surface.chip',
        ),
      })}
    >
      <Icon name={props.icon} size={22} tone={props.count ? 'brand.route' : 'ink.600'} />
      {props.count ? (
        <View
          style={{
            position: 'absolute',
            top: 4,
            right: 4,
            minWidth: 18,
            height: 18,
            borderRadius: 9,
            paddingHorizontal: 4,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colorAt('brand.route'),
          }}
        >
          <AppText variant="caption" weight={700} tone="ink.inverse">
            {String(props.count)}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}
