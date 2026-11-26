import type { WalkRoute, WalkRouteResponse } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { isJinjuPoint } from '@modu/nav-core';
import { colorAt, radius, size, space } from '@modu/ui';
import { EMPTY_SCENE } from '@modu/ui/map';
import { AppText, Button, ButtonRow, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import { router, useIsFocused } from 'expo-router';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, Pressable, Share, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../../src/api/client.ts';
import { withFavorites } from '../../src/features/map/favorites-scene.ts';
import { MapView, type MapFit } from '../../src/features/map/MapView.tsx';
import {
  locationProblemMessageKey,
  useHere,
  useLocationSettingsRetry,
} from '../../src/features/map/here.ts';
import { facilityFocus, useFacilityFocus } from '../../src/features/facilities/focus.ts';
import { facilityMapLayer } from '../../src/features/facilities/present.ts';
import {
  ActiveRouteProfile,
  NoRouteView,
  RouteCard,
  RouteConditionLegend,
  RouteTabs,
  SlopeStrip,
  ToolTile,
  type RouteTab,
} from '../../src/features/routes/components.tsx';
import {
  appliedConditions,
  candidateName,
  countText,
  fallbackPhrase,
  isRelaxed,
  needsNotice,
  NO_ROUTE_REASON_KEY,
  routeAtMapPress,
  routeScene,
  statusPhrase,
  summaryPhrase,
  timeDistance,
  violationsPhrase,
} from '../../src/features/routes/present.ts';
import { requestHeadingPermission } from '../../src/features/navigate/heading.ts';
import { RouteCarousel } from '../../src/features/routes/RouteCarousel.tsx';
import { routePreviewViewport } from '../../src/features/routes/preview-viewport.ts';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import {
  buildWalkRequest,
  calculateWalkRoutes,
  resolveOrigin,
  type Coord,
  type OriginFailureReason,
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
  routeProfileOf,
  tiredActive,
  useRoutingSettings,
  withExtraConstraints,
} from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { DemoNetworkNote } from '../../src/ui/DemoNetworkNote.tsx';
import { OFFLINE_POLICY_VERSION } from '../../src/features/offline/solver.ts';
import { backOrReplace } from '../../src/ui/BackButton.tsx';
import { floatSurface } from '../../src/ui/float.ts';
import { GuidanceModal, MAP_FILL } from '../../src/ui/Guidance.tsx';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';
import { Sheet } from '../../src/ui/Sheet.tsx';
import { choiceTabIndex, radioGroupKeys, tablistKeys } from '../../src/ui/web-choice-keys.ts';

const FACILITY_SHEET_RATIO = 0.55;
const INITIAL_SHEET_HEIGHT = 320;
const INITIAL_OVERVIEW_HEIGHT = 176;
const MAP_FIT_SETTLE_MS = 120;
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
  | { kind: 'location_unavailable'; reason: OriginFailureReason };

export default function RouteResult() {
  const focused = useIsFocused();
  const { origin, destination, companion } = useTrip();
  const { swap, swapping } = useTripSwap();
  const settings = useRoutingSettings();
  const screenReader = useScreenReaderEnabled();
  const { selectedRank } = useRouteSession();
  const largeLayout = useIsLargeLayout();
  const large = useTextScale() === 'XLARGE' || largeLayout;
  const [basicOverride, setBasicOverride] = useState<string | null>(null);
  const savedProfile = routeProfileOf(settings);
  const [result, setResult] = useState<{ key: string; load: Load } | null>(null);
  const [tabSelection, setTabSelection] = useState<{ value: RouteTab; requestKey: string } | null>(
    null,
  );
  const [retryState, setRetryState] = useState<{
    request: string;
    attempt: number;
    refreshOrigin: boolean;
  } | null>(null);
  const [notice, setNotice] = useState(false);
  const [noticed, setNoticed] = useState<readonly string[]>([]);
  const fails = useRef(0);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const listRef = useRef<ComponentRef<typeof View>>(null);
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const twoColumns = !large && windowWidth >= 360;
  const [expandedState, setExpanded] = useState<boolean | null>(null);
  const [measuredScreenH, setScreenH] = useState(0);
  const screenH = measuredScreenH || windowHeight;
  const [topH, setTopH] = useState(0);
  const [sheetH, setSheetH] = useState(INITIAL_SHEET_HEIGHT);
  const [overviewH, setOverviewH] = useState(INITIAL_OVERVIEW_HEIGHT);
  const measureSheet = useCallback((height: number) => setSheetH(Math.round(height)), []);

  const asked = useMemo(
    () => (settings ? withExtraConstraints(settings, companion) : null),
    [settings, companion],
  );
  const constraints = useMemo(() => asked?.constraints ?? [], [asked?.constraints]);
  const baseKey = JSON.stringify([
    origin,
    destination,
    savedProfile,
    asked?.constraints,
    settings?.preferences,
    settings?.accessibility.voice,
    settings?.wheelchair_width_cm,
    settings?.tired?.date,
    settings?.route_level,
    screenReader,
  ]);
  const profile = basicOverride === baseKey ? 'DEFAULT' : savedProfile;
  const requestBase = JSON.stringify([baseKey, profile]);
  const retryForRequest = retryState?.request === requestBase ? retryState : null;
  const attempt = retryForRequest?.attempt ?? 0;
  const requestKey = JSON.stringify([baseKey, profile, attempt]);

  const hasDestination = hasTripCoordinates(destination);
  useEffect(() => {
    if (titleRef.current) {
      AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    }
  }, []);

  const here = useHere(0, focused && !hasDestination);
  const load = useMemo<Load>(
    () =>
      !hasDestination
        ? { kind: 'need_destination' }
        : result?.key === requestKey
          ? result.load
          : { kind: 'loading' },
    [hasDestination, result, requestKey],
  );
  const retry = () =>
    setRetryState((previous) => ({
      request: requestBase,
      attempt: previous?.request === requestBase ? previous.attempt + 1 : 1,
      refreshOrigin: load.kind === 'location_unavailable',
    }));
  const locationStatus = load.kind === 'location_unavailable' ? load.reason : 'idle';
  const locationProblem = locationProblemMessageKey(locationStatus);
  const openLocationSettings = useLocationSettingsRetry(locationStatus, retry);

  useEffect(() => {
    if (!focused || !settings || screenReader === null) return undefined;
    if (result?.key === requestKey && result.load.kind === 'ready') return undefined;
    if (destination?.lat === undefined || destination.lng === undefined) return undefined;
    let alive = true;
    const controller = new AbortController();
    const key = requestKey;
    const setLoad = (next: Load) => setResult({ key, load: next });
    const dest: Coord = { lat: destination.lat, lng: destination.lng };
    const slow = setTimeout(() => announce(t('route.loading_long')), LOADING_ANNOUNCE_MS);
    void (async () => {
      const o = await resolveOrigin(origin, {
        refresh: retryForRequest?.refreshOrigin === true,
        signal: controller.signal,
      });
      if (!alive) return;
      if (o.status !== 'ok') {
        clearTimeout(slow);
        setLoad({ kind: 'location_unavailable', reason: o.reason });
        announce(t(locationProblemMessageKey(o.reason) ?? 'route.location_unavailable'));
        return;
      }
      const tripSettings = withExtraConstraints(settings, tripStore.getState().companion);
      const body = buildWalkRequest(o.origin, dest, tripSettings, screenReader, { profile });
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
            [
              offline ? t('route.offline.source') : null,
              first?.speech,
              summaryPhrase(res, profile)?.speech,
            ]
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
  }, [requestKey, focused]);

  const res = load.kind === 'ready' ? load.res : null;
  const routes = res?.routes ?? [];
  const selected = routes.find((r) => r.rank === selectedRank) ?? routes[0] ?? null;
  const selectedProfile = selected?.profiles?.[0] ?? profile;
  const facilitiesAvailable = !!selected && !res?.no_route_reason;
  const tab =
    facilitiesAvailable && tabSelection?.requestKey === requestKey ? tabSelection.value : 'info';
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

  const availableSheetH = Math.max(0, screenH - topH);
  const facilitySheetH = Math.min(Math.round(screenH * FACILITY_SHEET_RATIO), availableSheetH);
  const { collapsedLimit, padding } = routePreviewViewport(screenH, topH, sheetH);
  const picked = onFacilities ? focus.items.find((i) => i.facility_id === focus.selectedId) : null;
  const facilityRoute = onFacilities ? selected : null;
  const fitPoints = useMemo(() => {
    if (picked) {
      return [
        { lat: picked.lat - FOCUS_BOX_DEG, lng: picked.lng - FOCUS_BOX_DEG },
        { lat: picked.lat + FOCUS_BOX_DEG, lng: picked.lng + FOCUS_BOX_DEG },
      ];
    }
    if (!facilitiesAvailable || load.kind !== 'ready') return undefined;
    return routeBounds(
      load.origin,
      load.destination,
      facilityRoute ? [facilityRoute] : load.res.routes,
    );
  }, [picked, facilitiesAvailable, load, facilityRoute]);
  const fitToVisibleMap = !!fitPoints && (onFacilities || !expanded) && padding !== undefined;
  const fitTop = padding?.top;
  const fitBottom = padding?.bottom;
  const [fit, setFit] = useState<MapFit>();
  useEffect(() => {
    if (!fitPoints || !fitToVisibleMap || fitTop === undefined || fitBottom === undefined) {
      return undefined;
    }
    // The header and sheet can finish measuring in separate frames. Fit their final bounds once.
    const timer = setTimeout(() => {
      setFit((previous) =>
        previous?.points === fitPoints &&
        previous.padding?.top === fitTop &&
        previous.padding.bottom === fitBottom
          ? previous
          : {
              points: fitPoints,
              padding: { top: fitTop, right: space['5'], bottom: fitBottom, left: space['5'] },
            },
      );
    }, MAP_FIT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [fitPoints, fitToVisibleMap, fitTop, fitBottom]);

  const changeTab = (next: RouteTab) => {
    setTabSelection({ value: next, requestKey });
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
  const goBack = () => backOrReplace('/map');

  const chooseProfile = () => router.push('/onboarding/route-type?mode=edit');
  const tryBasic = () => {
    fails.current = 0;
    setBasicOverride(baseKey);
    setNotice(false);
    setExpanded(null);
    setTabSelection(null);
    facilityFocus.reset();
  };

  const selectedSummary =
    res && selected
      ? {
          screen: timeDistance(selected).screen,
          speech: `${countText(res)}. ${[
            tSpeech(`route.profile.${selectedProfile}`),
            candidateName(selected).speech,
            statusPhrase(selected).speech,
            timeDistance(selected).speech,
          ].join(', ')}`,
        }
      : null;
  // A scaled or short viewport cannot show a complete card between the tabs and pinned actions.
  const headerSummary =
    !expanded && !onFacilities && (large || collapsedLimit < INITIAL_SHEET_HEIGHT)
      ? selectedSummary
      : null;

  const pickRoute = (rank: number) => {
    if (!selected || rank === selected.rank) return;
    const next = routes.find((route) => route.rank === rank);
    if (!next) return;
    routeSession.select(rank);
    announce(
      t('route.selected', { name: `${candidateName(next).speech}, ${timeDistance(next).speech}` }),
    );
  };
  const pickMapRoute = (id?: string) => {
    const route = id ? routes.find((r) => r.route_id === id) : undefined;
    if (route) pickRoute(route.rank);
  };
  const routeCard = (r: WalkRoute, onFocus?: () => void) => (
    <RouteCard
      route={r}
      routeProfile={r.profiles?.[0] ?? profile}
      total={routes.length}
      selected={r.rank === selected?.rank}
      constraints={constraints}
      preferences={settings?.preferences ?? []}
      today={load.kind === 'ready' ? load.today : undefined}
      compact={!expanded}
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
        <AppText accessibilityRole="alert">
          {t(locationProblem ?? 'route.location_unavailable')}
        </AppText>
        {openLocationSettings ? (
          <Button
            label={t('map.location.open_settings')}
            onPress={() => void openLocationSettings().catch(retry)}
          />
        ) : (
          <Button testID="route-location-retry" label={t('route.retry')} onPress={retry} />
        )}
        <Button
          variant="secondary"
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
        <Button testID="route-retry" label={t('route.retry')} onPress={retry} />
      </View>
    );
  } else if (res?.no_route_reason) {
    peek = (
      <NoRouteView
        reason={res.no_route_reason}
        origin={load.kind === 'ready' ? load.origin : undefined}
        onFindBus={() => openTripPlanner('transit')}
        onChangeConditions={chooseProfile}
        onChangeProfile={chooseProfile}
        onTryBasic={tryBasic}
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
          {expanded ? (
            <View
              testID="route-cards"
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}
            >
              {routes.map((route) => (
                <View
                  key={route.route_id}
                  style={{ width: !twoColumns || route.rank === 1 ? '100%' : '48%' }}
                >
                  {routeCard(route)}
                </View>
              ))}
            </View>
          ) : large ? (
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
      <View style={{ gap: space['2'], paddingBottom: insets.bottom }}>
        <RouteConditionLegend conditions={scene.routeConditions} blocked={scene.blocked} />
        <ButtonRow>
          {previewAction}
          <Button
            testID="route-start"
            label={t('route.start')}
            leadingIcon={(tone) => <Icon name="directions" size={20} tone={tone} />}
            onPress={startGuidance}
          />
        </ButtonRow>
      </View>
    ) : undefined;

  const offline = res?.policy_version === OFFLINE_POLICY_VERSION;
  const jinjuRoute = load.kind === 'ready' && isJinjuPoint(load.origin);
  const overview =
    !onFacilities || res?.demo_network || offline ? (
      <View style={{ gap: space['3'] }}>
        {onFacilities ? null : peek}
        {res?.demo_network ? <DemoNetworkNote testID="route-demo-network" /> : null}
        {offline ? (
          <AppText testID="route-offline-source" tone="ink.600" variant="label">
            {t(jinjuRoute ? 'route.offline.jinju_source' : 'route.offline.source')}
          </AppText>
        ) : null}
      </View>
    ) : null;

  return (
    <View
      style={{ flex: 1, backgroundColor: colorAt('surface.map-base') }}
      onLayout={(e) => setScreenH(Math.round(e.nativeEvent.layout.height))}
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
        fit={
          fitToVisibleMap &&
          fit?.points === fitPoints &&
          fit?.padding?.top === fitTop &&
          fit?.padding?.bottom === fitBottom
            ? fit
            : undefined
        }
        preserveCamera={!!fitPoints}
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
        onRoutePress={pickMapRoute}
        onMapPress={(press) => pickMapRoute(routeAtMapPress(scene.routes, press))}
        overlayInsetBottom={sheetH}
        hideZoomControls
      />

      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        onLayout={(e) => setTopH(Math.round(e.nativeEvent.layout.height))}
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
              {...tablistKeys}
              style={{
                flexDirection: 'row',
                padding: 2,
                gap: 2,
                borderRadius: radius.pill,
                backgroundColor: colorAt('surface.chip'),
              }}
            >
              <ModeTab testID="route-mode-walk" icon="walk" label={t('trip.mode.walk')} selected />
              <ModeTab
                testID="route-mode-bus"
                icon="bus"
                label={t('trip.mode.transit')}
                selected={false}
                onPress={() => openTripPlanner('transit')}
              />
            </View>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'flex-end',
                gap: space['2'],
                marginLeft: 'auto',
              }}
            >
              <IconAction
                testID="route-applied"
                icon="tune-variant"
                label={`${t('route.applied.change')}, ${applied}`}
                visibleLabel={large || windowWidth >= 440 ? t('route.applied.label') : undefined}
                count={constraints.length}
                onPress={chooseProfile}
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
              ? headerSummary
                ? `${countText(res)} · ${headerSummary.screen}`
                : countText(res)
              : hasDestination
                ? t(`route.profile.${profile}`)
                : t('route.title')
        }
        expanded={expanded}
        onExpandedChange={setExpanded}
        bodyKey={`${tab}:${expanded}`}
        onTargetHeightChange={measureSheet}
        initialCollapsedHeight={INITIAL_SHEET_HEIGHT}
        maxHeight={onFacilities ? facilitySheetH : availableSheetH}
        {...(selected && !onFacilities
          ? { maxCollapsedHeight: collapsedLimit, expandedBodyMinHeight: availableSheetH }
          : {})}
        collapsedBodyHeight={onFacilities || headerSummary ? 0 : overviewH + space['1']}
        peek={
          <>
            <RouteTabs value={tab} onChange={changeTab} facilitiesDisabled={!facilitiesAvailable} />
            {selected && !onFacilities && expanded ? (
              <ActiveRouteProfile profile={selectedProfile} onChange={chooseProfile} />
            ) : null}
            {onFacilities ? (
              <RouteConditionLegend conditions={scene.routeConditions} blocked={scene.blocked} />
            ) : null}
          </>
        }
        footer={footer}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
      >
        {overview && !headerSummary ? (
          <View
            onLayout={
              expanded ? undefined : (e) => setOverviewH(Math.ceil(e.nativeEvent.layout.height))
            }
          >
            {overview}
          </View>
        ) : null}
        {tab === 'facilities' && res && selected ? (
          <FacilitiesPanel
            route={selected}
            interests={settings?.facility_interests ?? []}
            constraints={constraints}
            level={res.level}
          />
        ) : null}

        {expanded && tab === 'info' && res && selected ? (
          <>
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

function routeBounds(origin: Coord, destination: Coord, routes: readonly WalkRoute[]): Coord[] {
  const southwest = {
    lat: Math.min(origin.lat, destination.lat),
    lng: Math.min(origin.lng, destination.lng),
  };
  const northeast = {
    lat: Math.max(origin.lat, destination.lat),
    lng: Math.max(origin.lng, destination.lng),
  };
  for (const route of routes) {
    for (const [lng, lat] of route.geometry.coordinates) {
      southwest.lat = Math.min(southwest.lat, lat);
      southwest.lng = Math.min(southwest.lng, lng);
      northeast.lat = Math.max(northeast.lat, lat);
      northeast.lng = Math.max(northeast.lng, lng);
    }
  }
  return southwest.lat === northeast.lat && southwest.lng === northeast.lng
    ? [southwest]
    : [southwest, northeast];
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
  onPress?: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      aria-selected={props.selected}
      {...choiceTabIndex(props.selected)}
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
  visibleLabel?: string;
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
        minHeight: 48,
        minWidth: 48,
        ...(props.visibleLabel
          ? { flexDirection: 'row', flexShrink: 1, gap: space['2'], paddingHorizontal: space['3'] }
          : { width: 48, height: 48 }),
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colorAt(
          pressed ? 'surface.sunken' : props.count ? 'surface.selected' : 'surface.chip',
        ),
      })}
    >
      <Icon name={props.icon} size={22} tone={props.count ? 'brand.route' : 'ink.600'} />
      {props.visibleLabel ? (
        <AppText variant="label" weight={600} style={{ flexShrink: 1 }}>
          {props.visibleLabel}
        </AppText>
      ) : null}
      {props.count ? (
        <View
          style={{
            ...(props.visibleLabel ? {} : { position: 'absolute', top: 4, right: 4 }),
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
