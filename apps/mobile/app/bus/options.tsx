import type {
  ConstraintKey,
  TransitJourney,
  TransitPlan,
  TransitPlansResponse,
} from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { ApiError } from '../../src/api/client.ts';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import {
  invalidateTransitComparison,
  rememberTransitFilter,
  rememberedTransitFilter,
  requestTransitComparison,
  transitTripKey,
  type TransitFilter,
} from '../../src/features/bus/plans-cache.ts';
import { BusPlanCard } from '../../src/features/bus/BusPlanCard.tsx';
import { PlanPreview } from '../../src/features/bus/PlanPreview.tsx';
import { MobilityCallButton } from '../../src/features/routes/components.tsx';
import { estimateOfflineSubway } from '../../src/features/bus/offline-subway.ts';
import {
  meetsLowFloorPlanConstraints,
  useLowFloorPlanConfirmation,
} from '../../src/features/bus/low-floor-plans.ts';
import { TransitJourneyCard } from '../../src/features/bus/TransitJourneyCard.tsx';
import { busSession, useBusSession } from '../../src/features/bus/session.ts';
import { isOffline } from '../../src/features/offline/fallback.ts';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { Note } from '../../src/ui/Guidance.tsx';
import { kakaoTransitUrl } from '../../src/features/routes/handoff.ts';
import { resolveOrigin } from '../../src/features/routes/request.ts';
import { isJinjuTransitArea } from '../../src/features/region/transit-area.ts';
import { hasTripCoordinates, useTrip } from '../../src/features/search/stores.ts';
import {
  routeRequestOptions,
  setBusLowFloorPreference,
  useRoutingSettings,
  withExtraConstraints,
  wheelchairMode,
} from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { Chip } from '../../src/ui/Chip.tsx';
import { DemoNetworkNote } from '../../src/ui/DemoNetworkNote.tsx';
import { LinkRow, SectionCard, ToggleRow } from '../../src/ui/ListRow.tsx';

type BusLoad =
  { kind: 'loading' | 'error' | 'no_origin' } | { kind: 'ready'; response: TransitPlansResponse };
type JourneyFailure = 'offline' | 'unavailable' | 'error';
type JourneyLoad =
  | { kind: 'loading' }
  | { kind: JourneyFailure; estimate: TransitJourney | null }
  | { kind: 'ready'; journeys: TransitJourney[]; estimate: TransitJourney | null };
type Point = { lat: number; lng: number };
type Lookup = { key: string; origin: Point | null; bus: BusLoad; journeys: JourneyLoad };

const LOADING = { kind: 'loading' } as const;
const NO_CONSTRAINTS: readonly ConstraintKey[] = [];
const FILTERS = [
  ['ALL', 'transit.compare.all', 'all'],
  ['BUS', 'transit.compare.bus', 'bus'],
  ['SUBWAY', 'transit.compare.subway', 'subway'],
  ['BUS_AND_SUBWAY', 'transit.compare.mixed', 'mixed'],
] as const satisfies readonly (readonly [TransitFilter, CopyKey, string])[];

export default function BusOptions() {
  const { filter: initialFilter } = useLocalSearchParams<{ filter?: string }>();
  const entryFilter =
    initialFilter === 'bus' ? 'BUS' : initialFilter === 'subway' ? 'SUBWAY' : null;
  const { origin, destination, companion } = useTrip();
  const destLat = destination?.lat;
  const destLng = destination?.lng;
  const hasDestination = destLat !== undefined && destLng !== undefined;
  const routingSettings = useRoutingSettings();
  const settings = useMemo(
    () => routingSettings && withExtraConstraints(routingSettings, companion),
    [companion, routingSettings],
  );
  const constraints = settings?.constraints ?? NO_CONSTRAINTS;
  const wheelchair = wheelchairMode(settings);
  const focused = useIsFocused();
  const currentSelection = useRef<object | null>(null);
  const lowFloorOnly = wheelchair || Boolean(settings?.low_floor_only);
  const screenReader = useScreenReaderEnabled();
  const { full } = useBusSession();
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<{
    entryFilter: typeof entryFilter;
    filter: TransitFilter;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [failedHandoff, setFailedHandoff] = useState<string | null>(null);
  const options =
    settings && screenReader !== null ? routeRequestOptions(settings, screenReader) : null;
  const tripKey =
    options && hasDestination
      ? transitTripKey(origin, { lat: destLat, lng: destLng }, options)
      : null;
  const currentOrigin = origin?.kind === 'current' ? origin : null;
  const requestKey = JSON.stringify([tripKey, currentOrigin, attempt]);
  const current = lookup?.key === requestKey ? lookup : null;
  const tripOrigin = current?.origin ?? (hasTripCoordinates(origin) ? origin : null);
  const subwayAvailable =
    !isJinjuTransitArea(tripOrigin) &&
    !isJinjuTransitArea(hasDestination ? { lat: destLat, lng: destLng } : null);
  const requestedFilter =
    selectedFilter?.entryFilter === entryFilter
      ? selectedFilter.filter
      : (entryFilter ?? rememberedTransitFilter(tripKey, wheelchair ? 'SUBWAY' : 'ALL'));
  const filter = subwayAvailable ? requestedFilter : 'BUS';
  const searchEndpoint = (field: 'origin' | 'destination') =>
    router.navigate({
      pathname: '/search',
      params: filter === 'SUBWAY' ? { field, mode: 'subway' } : { field },
    });
  const setFilter = (next: TransitFilter) => {
    if (next !== filter) currentSelection.current = null;
    setSelectedFilter({ entryFilter, filter: next });
    if (tripKey) rememberTransitFilter(tripKey, next);
  };
  const retry = () => {
    if (!tripKey) return;
    currentSelection.current = null;
    invalidateTransitComparison(tripKey);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    if (!focused || !tripKey || !options || !hasDestination) return;
    if (current?.bus.kind === 'ready' && current.journeys.kind !== 'loading') return;
    let alive = true;
    const controller = new AbortController();
    const update = (patch: Partial<Omit<Lookup, 'key'>>) => {
      if (!alive) return;
      setLookup((previous) => ({
        ...(previous?.key === requestKey
          ? previous
          : { key: requestKey, origin: null, bus: LOADING, journeys: LOADING }),
        ...patch,
      }));
    };

    void (async () => {
      const dest = { lat: destLat, lng: destLng };
      const resolved = await resolveOrigin(origin, { signal: controller.signal });
      if (!alive) return;
      if (resolved.status !== 'ok')
        return update({ origin: null, bus: { kind: 'no_origin' }, journeys: LOADING });
      const start = resolved.origin;
      const estimate = () => estimateOfflineSubway({ origin: start, destination: dest });
      const localJourney = (kind: JourneyFailure): JourneyLoad => ({
        kind,
        estimate: estimate(),
      });
      const offline = await isOffline();
      if (!alive) return;
      if (offline)
        return update({ origin: start, bus: { kind: 'error' }, journeys: localJourney('offline') });
      update({ origin: start, bus: LOADING, journeys: LOADING });
      const requests = requestTransitComparison(tripKey, start, dest, options);

      const loadJourneys = async () => {
        try {
          const result = await requests.journeys;
          if (!alive) return;
          update({
            journeys:
              result.status === 'ok'
                ? {
                    kind: 'ready',
                    journeys: result.journeys,
                    estimate: result.journeys.some((journey) => journey.mode === 'SUBWAY')
                      ? null
                      : estimate(),
                  }
                : localJourney('unavailable'),
          });
        } catch (err) {
          if (!alive) return;
          update({
            journeys: localJourney(
              err instanceof ApiError && err.status === 404 ? 'unavailable' : 'error',
            ),
          });
        }
      };
      void loadJourneys();

      try {
        const response = await requests.plans;
        if (!alive) return;
        if (busSession.getState().response !== response) busSession.setResponse(response);
        update({ bus: { kind: 'ready', response } });
      } catch {
        update({ bus: { kind: 'error' } });
      }
    })();
    return () => {
      alive = false;
      controller.abort();
    };
    // Explicitly picking the current location again also retries an identical set of coordinates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, currentOrigin, focused]);

  const bus = current?.bus ?? LOADING;
  const journeys = current?.journeys ?? LOADING;
  const response = bus.kind === 'ready' ? bus.response : null;
  const showBus = filter === 'ALL' || filter === 'BUS';
  const checkLowFloor = lowFloorOnly && showBus && response?.source_mode === 'live';
  const confirmation = useLowFloorPlanConfirmation(
    checkLowFloor && focused ? response : null,
    constraints,
    `${requestKey}:${filter}`,
  );
  const selection = useMemo(
    () => ({ requestKey, response, filter, lowFloorOnly, constraints, focused, confirmation }),
    [requestKey, response, filter, lowFloorOnly, constraints, focused, confirmation],
  );
  useLayoutEffect(() => {
    currentSelection.current = selection;
    return () => {
      currentSelection.current = null;
    };
  }, [selection]);

  const selectPlan = (plan: TransitPlan) => {
    if (
      currentSelection.current !== selection ||
      !focused ||
      !showBus ||
      !response?.plans.includes(plan) ||
      busSession.getState().response !== response
    )
      return;
    if (lowFloorOnly) {
      const lease = confirmation?.plans.find((entry) => entry.plan === plan);
      if (
        !lease ||
        Date.now() >= lease.expiresAt ||
        !meetsLowFloorPlanConstraints(plan, constraints)
      )
        return;
    }
    busSession.select(plan.plan_id, lowFloorOnly);
    router.navigate('/bus/approach');
  };

  if (!hasDestination) {
    return (
      <Scaffold title={t('transit.compare.title')} backTo="/bus">
        <View style={{ gap: space['3'] }}>
          <AppText>{t('route.need_destination')}</AppText>
          <Button
            testID="bus-options-choose-destination"
            label={t('route.choose_destination')}
            onPress={() => searchEndpoint('destination')}
          />
        </View>
      </Scaffold>
    );
  }

  const busPlans = lowFloorOnly
    ? (confirmation?.plans ?? [])
    : (response?.plans.map((plan) => ({ plan })) ?? []);
  const lowFloorChecking =
    checkLowFloor && response.plans.length > 0 && (confirmation?.checking ?? true);
  const mixedLowFloor = filter === 'BUS_AND_SUBWAY' && lowFloorOnly;
  const showJourneys = filter !== 'BUS' && !mixedLowFloor;
  const busFallback = !lowFloorOnly && showBus && bus.kind !== 'loading' && busPlans.length === 0;
  const estimate =
    'estimate' in journeys && (filter === 'ALL' || filter === 'SUBWAY') ? journeys.estimate : null;
  const showProviderStatus = !usesDirectNativeApi && ((showJourneys && !estimate) || busFallback);
  const matchingJourneys =
    journeys.kind === 'ready'
      ? journeys.journeys.filter(
          (journey) =>
            (filter === 'ALL' || filter === journey.mode) &&
            (!lowFloorOnly || journey.mode === 'SUBWAY') &&
            (journey.mode !== 'BUS' || busFallback),
        )
      : [];
  const hasBusAlternative = matchingJourneys.some((journey) => journey.mode === 'BUS');
  const hasBusJourney = matchingJourneys.some((journey) => journey.mode !== 'SUBWAY');
  const hasSubwayJourney =
    estimate !== null || matchingJourneys.some((journey) => journey.mode !== 'BUS');
  const busError =
    showBus &&
    bus.kind === 'error' &&
    (lowFloorOnly || (journeys.kind !== 'loading' && !hasBusAlternative));
  const journeyError =
    showProviderStatus && journeys.kind === 'error' && ((showJourneys && !estimate) || !busError);
  const staleBusReference = showBus && response?.no_plan_reason === 'REFERENCE_DATA_STALE';
  const busNoPlan =
    showBus &&
    response?.no_plan_reason &&
    (usesDirectNativeApi ||
      staleBusReference ||
      (!lowFloorOnly &&
        (response.no_plan_reason === 'ACCESS_ALL_VIOLATE' ||
          (journeys.kind !== 'loading' && !hasBusAlternative))));
  const noMatchingJourney =
    showProviderStatus &&
    journeys.kind === 'ready' &&
    matchingJourneys.length === 0 &&
    !estimate &&
    (!showBus || (bus.kind !== 'loading' && !lowFloorOnly && busPlans.length === 0)) &&
    !busNoPlan &&
    !busError;
  const readyBusPlan = (busPlans.find(({ plan }) => plan.plan_id === full?.plan_id) ?? busPlans[0])
    ?.plan;
  const originName = origin?.name ?? t('search.current_location');
  const destinationName = destination?.name ?? t('trip.destination_empty');
  const noOrigin = bus.kind === 'no_origin';
  const handoffUrl =
    !lowFloorOnly &&
    showProviderStatus &&
    current?.origin &&
    journeys.kind !== 'offline' &&
    journeys.kind !== 'loading'
      ? kakaoTransitUrl(
          { ...current.origin, name: originName },
          { lat: destLat, lng: destLng, name: destinationName },
        )
      : null;

  return (
    <Scaffold title={t('transit.compare.title')} backTo="/bus">
      <View style={{ gap: space['3'] }}>
        <SectionCard testID="bus-trip">
          <LinkRow
            testID="bus-options-origin"
            icon="crosshairs-gps"
            iconTone="blue"
            title={t('trip.origin')}
            detail={originName}
            onPress={() => searchEndpoint('origin')}
          />
          <LinkRow
            testID="bus-options-destination"
            icon="map-marker-outline"
            iconTone="coral"
            title={t('trip.destination')}
            detail={destinationName}
            onPress={() => searchEndpoint('destination')}
          />
        </SectionCard>
        <View
          accessibilityRole="tablist"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}
        >
          <Chip
            testID="bus-mode-walk"
            icon="walk"
            label={t('trip.mode.walk')}
            role="tab"
            selected={false}
            onPress={() => router.dismissTo('/routes')}
          />
          <Chip
            testID="bus-mode-bus"
            icon="train-bus"
            label={t('trip.mode.transit')}
            role="tab"
            selected
            onPress={() => setFilter(subwayAvailable ? 'ALL' : 'BUS')}
          />
        </View>
        {subwayAvailable ? (
          <View
            testID="transit-filters"
            accessibilityRole="tablist"
            accessibilityLabel={t('transit.compare.filters')}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}
          >
            {FILTERS.map(([mode, label, id]) => (
              <Chip
                key={mode}
                testID={`transit-filter-${id}`}
                label={t(label)}
                role="tab"
                selected={filter === mode}
                onPress={() => setFilter(mode)}
              />
            ))}
          </View>
        ) : null}
        {showBus || (!usesDirectNativeApi && filter === 'BUS_AND_SUBWAY') ? (
          wheelchair ? (
            <AppText testID="transit-wheelchair-low-floor" variant="label" weight={700}>
              {t('bus.home.low_floor_required')}
            </AppText>
          ) : (
            <SectionCard>
              <ToggleRow
                testID="transit-plan-low-floor-filter"
                icon="bus"
                title={t('bus.home.low_floor_only')}
                value={lowFloorOnly}
                onChange={(next) => {
                  if (next === lowFloorOnly) return;
                  currentSelection.current = null;
                  void setBusLowFloorPreference(next).catch(() => announce(t('onb.save_failed')));
                }}
              />
            </SectionCard>
          )
        ) : null}
        {noOrigin ? (
          <>
            <AppText accessibilityRole="alert">{t('bus.origin_unavailable')}</AppText>
            <Button
              testID="bus-options-choose-origin"
              label={t('trip.origin_empty')}
              onPress={() => searchEndpoint('origin')}
            />
          </>
        ) : (
          <>
            {usesDirectNativeApi && filter === 'BUS_AND_SUBWAY' ? (
              <>
                <AppText testID="transit-native-coverage" variant="label" tone="ink.600">
                  {t('transit.compare.native_coverage')}
                </AppText>
                <Button
                  testID="transit-native-nearby"
                  variant="secondary"
                  label={t('transit.compare.native_nearby')}
                  onPress={() => router.dismissTo('/bus')}
                />
              </>
            ) : null}
            {showBus && bus.kind === 'loading' ? (
              <AppText>{t('bus.options.loading')}</AppText>
            ) : null}
            {showBus &&
            lowFloorOnly &&
            !busNoPlan &&
            bus.kind === 'ready' &&
            busPlans.length === 0 ? (
              <AppText testID="transit-low-floor-status" accessibilityLiveRegion="polite">
                {t(
                  lowFloorChecking
                    ? 'transit.compare.low_floor_checking'
                    : 'transit.compare.low_floor_empty',
                )}
              </AppText>
            ) : null}
            {!usesDirectNativeApi && mixedLowFloor ? (
              <AppText testID="transit-mixed-low-floor-status" accessibilityLiveRegion="polite">
                {t('transit.compare.mixed_low_floor_unavailable')}
              </AppText>
            ) : null}
            {showBus && response?.source_mode === 'mock' && busPlans.length > 0 ? (
              <Note testID="bus-mock-notice" icon="flask-outline" k="bus.mock_notice" />
            ) : null}
            {showBus && response?.demo_network && busPlans.length > 0 ? (
              <DemoNetworkNote testID="bus-demo-network" />
            ) : null}
            {busNoPlan ? (
              <>
                <AppText testID="bus-no-plan" accessibilityRole="alert">
                  {t(
                    usesDirectNativeApi && response.no_plan_reason === 'NO_DIRECT_ROUTE'
                      ? 'transit.compare.native_no_bus'
                      : (`bus.no_plan.${response.no_plan_reason}` as CopyKey),
                  )}
                </AppText>
                <MobilityCallButton testID="bus-mobility-call" origin={tripOrigin} />
              </>
            ) : null}
            {!lowFloorOnly && ((showBus && busPlans.length > 0) || hasBusJourney) ? (
              <AppText testID="transit-bus-low-floor-note" variant="label" tone="ink.600">
                {t('transit.compare.bus_low_floor_note')}
              </AppText>
            ) : null}
            {showBus && bus.kind === 'ready'
              ? busPlans.map(({ plan }) => (
                  <Fragment key={plan.plan_id}>
                    <BusPlanCard plan={plan} lowFloorOnly={lowFloorOnly} onSelect={selectPlan} />
                    {readyBusPlan === plan ? (
                      <View style={{ gap: space['2'] }}>
                        <AppText variant="headline" accessibilityRole="header">
                          {t('transit.compare.bus_preview')}
                        </AppText>
                        <PlanPreview
                          testID="bus-plan-preview"
                          plan={plan}
                          start={current?.origin ?? null}
                          dest={{ lat: destLat, lng: destLng }}
                        />
                      </View>
                    ) : null}
                  </Fragment>
                ))
              : null}
            {matchingJourneys.length > 0 || estimate ? (
              <>
                <AppText variant="label" tone="ink.600">
                  {t('transit.compare.access_note')}
                </AppText>
                {hasSubwayJourney ? (
                  <AppText testID="transit-subway-access-note" variant="label" tone="ink.600">
                    {t('transit.compare.subway_access_note')}
                  </AppText>
                ) : null}
                {matchingJourneys.map((journey) => (
                  <TransitJourneyCard
                    key={journey.id}
                    journey={journey}
                    originName={originName}
                    destinationName={destinationName}
                  />
                ))}
                {estimate ? (
                  <>
                    <AppText variant="label" tone="ink.600" testID="transit-subway-estimated">
                      {t('transit.compare.subway_estimated')}
                    </AppText>
                    <TransitJourneyCard
                      journey={estimate}
                      originName={originName}
                      destinationName={destinationName}
                    />
                  </>
                ) : null}
              </>
            ) : null}
            {showProviderStatus && journeys.kind === 'loading' ? (
              <AppText testID="transit-journeys-loading" accessibilityLiveRegion="polite">
                {t(showJourneys ? 'transit.compare.loading' : 'transit.compare.bus_loading')}
              </AppText>
            ) : null}
            {showProviderStatus &&
            journeys.kind === 'offline' &&
            !estimate &&
            busPlans.length === 0 ? (
              <AppText testID="transit-journeys-offline" accessibilityLiveRegion="polite">
                {t('transit.compare.failed')}
              </AppText>
            ) : null}
            {showProviderStatus && showJourneys && !estimate && journeys.kind === 'unavailable' ? (
              <AppText testID="transit-journeys-unavailable" accessibilityLiveRegion="polite">
                {t('transit.compare.unavailable')}
              </AppText>
            ) : null}
            {usesDirectNativeApi &&
            filter === 'SUBWAY' &&
            journeys.kind !== 'loading' &&
            !estimate ? (
              <AppText testID="transit-native-subway-empty" accessibilityLiveRegion="polite">
                {t('transit.compare.native_no_subway')}
              </AppText>
            ) : null}
            {noMatchingJourney ? (
              <AppText testID="transit-journeys-empty" accessibilityLiveRegion="polite">
                {t('transit.compare.empty')}
              </AppText>
            ) : null}
            {busError ? <AppText accessibilityRole="alert">{t('bus.error')}</AppText> : null}
            {journeyError ? (
              <AppText accessibilityRole="alert">{t('transit.compare.failed')}</AppText>
            ) : null}
            {busError || journeyError || staleBusReference ? (
              <Button testID="transit-options-retry" label={t('bus.retry')} onPress={retry} />
            ) : null}
            {handoffUrl ? (
              <Button
                testID="transit-handoff"
                variant="secondary"
                label={t('transit.compare.handoff')}
                onPress={() => {
                  setFailedHandoff(null);
                  void Linking.openURL(handoffUrl).catch(() => setFailedHandoff(requestKey));
                }}
              />
            ) : null}
            {handoffUrl && failedHandoff === requestKey ? (
              <AppText accessibilityRole="alert">{t('transit.compare.handoff_failed')}</AppText>
            ) : null}
          </>
        )}
      </View>
    </Scaffold>
  );
}
