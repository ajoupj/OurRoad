import type { RouteStopsResponse } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button, ButtonRow } from '@modu/ui/native';
import { router, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { fetchRouteStops } from '../../src/features/bus/api.ts';
import { startRideSession, type RideSession, type RideView } from '../../src/features/bus/ride.ts';
import { itinerary } from '../../src/features/bus/itinerary.ts';
import { busWalks, rideScene, routePath, stopAt } from '../../src/features/bus/scene.ts';
import { busSession, hasNextLeg, useBusSession } from '../../src/features/bus/session.ts';
import { openTransitWalk, transitWalkGuidance } from '../../src/features/bus/walk-guidance.ts';
import { RouteBadge, TripTimeline } from '../../src/features/bus/TripParts.tsx';
import { useEarphoneReplay } from '../../src/features/device/useEarphoneReplay.ts';
import { MapView } from '../../src/features/map/MapView.tsx';
import { displayOf, useRoutingSettings } from '../../src/features/settings/index.ts';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import { tripStore, useTrip } from '../../src/features/search/stores.ts';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { announce } from '../../src/platform/a11y.ts';
import {
  GuidanceBanner,
  GuidanceModal,
  MAP_FILL,
  Note,
  ProgressBar,
  Tag,
} from '../../src/ui/Guidance.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { MapSheetScreen } from '../../src/ui/MapSheetScreen.tsx';
import { openCard } from '../../src/ui/show-card.ts';

type Dismissible = 'passed' | 'wrongWay' | 'lost';

export default function BusRide() {
  const { leg } = useBusSession();
  const [legAtStart] = useState(leg);
  if (leg !== legAtStart) return null;
  return <RideLeg />;
}

function RideLeg() {
  const navigation = useNavigation();
  const { selected, full, leg, riding, stops: cached, response } = useBusSession();
  const next = hasNextLeg({ full, leg }) ? (full?.transfer ?? null) : null;
  const [confirmed] = useState(riding);
  const [stops, setStops] = useState<RouteStopsResponse | null>(cached);
  const [failed, setFailed] = useState(false);
  const [stopsAttempt, setStopsAttempt] = useState(0);
  const [view, setView] = useState<RideView | null>(null);
  const [endedBeforeTracking, setEndedBeforeTracking] = useState(false);
  const [dismissed, setDismissed] = useState<Record<Dismissible, boolean>>({
    passed: false,
    wrongWay: false,
    lost: false,
  });
  const session = useRef<RideSession | null>(null);
  const leaving = useRef(false);
  const { origin, destination, companion } = useTrip();
  const settings = useRoutingSettings();
  useEarphoneReplay(
    confirmed && displayOf(settings).earphone_replay === true && selected !== null,
    () => {
      if (session.current && !leaving.current && view?.ride.state !== 'ENDED') {
        guidanceOutput.replay();
      }
    },
  );

  const clearBoarded = useCallback(() => {
    const current = busSession.getState();
    if (confirmed && current.riding && current.selected === selected) busSession.setRiding(false);
  }, [confirmed, selected]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('removed', clearBoarded);
    // Expo Router delivers the removal event after this screen unmounts.
    return () => queueMicrotask(unsubscribe);
  }, [navigation, clearBoarded]);

  useEffect(() => {
    if (!confirmed || stops || !selected || leaving.current) return;
    let alive = true;
    fetchRouteStops(selected.route_id)
      .then((s) => {
        if (!alive || leaving.current || busSession.getState().selected !== selected) return;
        busSession.setStops(s);
        setStops(s);
      })
      .catch(() => {
        if (alive && !leaving.current) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [confirmed, stops, selected, stopsAttempt]);

  const usable =
    !!selected &&
    !!stops &&
    stops.stops.some((x) => x.seq === selected.board_station.seq) &&
    stops.stops.some((x) => x.seq === selected.alight_station.seq) &&
    selected.alight_station.seq > selected.board_station.seq;

  useEffect(() => {
    if (!confirmed || !selected || !stops || !usable || leaving.current || endedBeforeTracking)
      return;
    guidanceOutput.stopAll();
    const s = startRideSession(
      { stops, boardSeq: selected.board_station.seq, alightSeq: selected.alight_station.seq },
      setView,
    );
    session.current = s;
    return () => {
      s.stop();
      session.current = null;
    };
  }, [confirmed, selected, stops, usable, endedBeforeTracking]);

  const ride = view?.ride ?? null;
  const seqNow = ride && ride.along !== null ? ride.seqNow : null;
  const meLat = view?.fix?.lat ?? null;
  const meLng = view?.fix?.lng ?? null;
  const startLat = leg === 1 && full ? full.alight_station.lat : (origin?.lat ?? null);
  const startLng = leg === 1 && full ? full.alight_station.lng : (origin?.lng ?? null);
  const destLat = destination?.lat ?? null;
  const destLng = destination?.lng ?? null;
  const walks = useMemo(() => {
    if (!selected) return null;
    const start = startLat !== null && startLng !== null ? { lat: startLat, lng: startLng } : null;
    const dest = destLat !== null && destLng !== null ? { lat: destLat, lng: destLng } : null;
    return { ...busWalks(selected, start, dest), dest: selected.transfer ? null : dest };
  }, [selected, startLat, startLng, destLat, destLng]);
  const built = useMemo(() => {
    if (!selected || !stops || !usable) return null;
    return rideScene({
      stops,
      boardSeq: selected.board_station.seq,
      alightSeq: selected.alight_station.seq,
      seqNow,
      me: meLat !== null && meLng !== null ? { lat: meLat, lng: meLng } : null,
      walks: { to: walks?.to ?? null, from: walks?.from ?? null },
      dest: walks?.dest ?? null,
    });
  }, [selected, stops, usable, seqNow, meLat, meLng, walks]);
  const fit = useMemo(
    () =>
      selected && stops && usable
        ? {
            points: [
              ...routePath(stops, selected.board_station.seq, selected.alight_station.seq),
              ...(walks?.from ?? []),
            ],
            padding: { top: 120, right: 40, bottom: 320, left: 40 },
          }
        : undefined,
    [selected, stops, usable, walks],
  );

  const cancel = () => {
    if (leaving.current) return;
    leaving.current = true;
    session.current?.stop();
    clearBoarded();
    if (router.canGoBack()) router.back();
    else router.replace('/bus/approach');
  };
  const end = () => {
    if (leaving.current) return;
    const active = session.current;
    if (active) active.end();
    else setEndedBeforeTracking(true);
    clearBoarded();
    announce(next ? t('bus.ride.ended_transfer', { route: next.route_no }) : t('bus.ride.ended'));
  };
  const toTransfer = () => {
    busSession.nextLeg();
    if (router.canGoBack()) router.back();
    else router.replace('/bus/approach');
  };
  const dismiss = (k: Dismissible) => setDismissed((d) => ({ ...d, [k]: true }));

  const ended = endedBeforeTracking || ride?.state === 'ENDED';
  if (!confirmed || !selected || (!ended && (failed || (stops && !usable)))) {
    return (
      <Scaffold title={t('bus.ride.title')} backTo="/bus">
        <AppText testID="ride-error" accessibilityRole="alert">
          {t('bus.ride.error')}
        </AppText>
        <AppText testID="ride-notice">{t('bus.ride.notice')}</AppText>
        {failed ? (
          <Button
            testID="ride-stops-retry"
            label={t('bus.retry')}
            onPress={() => {
              setFailed(false);
              setStopsAttempt((attempt) => attempt + 1);
            }}
          />
        ) : null}
        <Button
          variant="secondary"
          label={t('bus.ride.to_map')}
          onPress={() => router.replace('/map')}
        />
      </Scaffold>
    );
  }

  const geom = view?.geom ?? null;
  const alightName = selected.alight_station.name;
  const it = itinerary(selected, null);
  const destinationName = destination?.name ?? t('itin.destination');
  const egressWalk =
    ended && !next && selected.egress_status === null && response?.demo_network === false
      ? transitWalkGuidance('egress', selected.egress_walk, destination, settings, companion)
      : null;
  const canFindEgress =
    !egressWalk &&
    destination?.lat !== undefined &&
    destination.lng !== undefined &&
    (selected.egress_walk !== null || !it.walkFromVerified || it.walkFromMin > 0);
  const direction = geom
    ? (geom.stops.find((s) => s.seq === geom.board.seq + 1)?.name ?? alightName)
    : alightName;
  const total = selected.alight_station.seq - selected.board_station.seq;
  const left = view ? view.left : total;
  const nextSeq = Math.max(seqNow ?? selected.board_station.seq, selected.board_station.seq) + 1;
  const nextStop =
    stops && nextSeq < selected.alight_station.seq ? stopAt(stops, nextSeq) : undefined;

  let status: { key: CopyKey; params?: Record<string, string | number>; alert?: boolean } = {
    key: 'bus.ride.alert_info',
  };
  if (!ride) status = { key: 'bus.ride.loading' };
  else if (ended)
    status = next
      ? { key: 'bus.ride.ended_transfer', params: { route: next.route_no } }
      : { key: 'bus.ride.ended' };
  else if (view?.tracking === 'denied') status = { key: 'bus.ride.location_denied', alert: true };
  else if (ride.lost) status = { key: 'bus.ride.lost', alert: true };
  else if (ride.locating) status = { key: 'bus.ride.locating' };
  else if (ride.passed) status = { key: 'bus.ride.passed', alert: true };
  else if (ride.wrongWay) status = { key: 'bus.ride.wrong_way', alert: true };
  else if (ride.state === 'ALIGHT_NOW') status = { key: 'bus.alight_now', alert: true };
  else if (ride.state === 'NEXT_IS_ALIGHT')
    status = { key: 'bus.alight_next', params: { stop: alightName } };

  const live = !!ride && !ended && view?.tracking !== 'denied';
  const nowOpen = live && ride.state === 'ALIGHT_NOW' && !ride.locating && !ride.lost;
  const passedOpen = live && ride.passed && !dismissed.passed && !nowOpen;
  const wrongOpen = live && ride.wrongWay && !dismissed.wrongWay && !nowOpen && !passedOpen;
  const lostOpen = live && ride.lost && !dismissed.lost && !nowOpen;

  const banners =
    live && ((ride.state === 'NEXT_IS_ALIGHT' && !ride.locating) || ride.locating || ride.lost) ? (
      <>
        {ride.state === 'NEXT_IS_ALIGHT' && !ride.locating ? (
          <GuidanceBanner
            testID="ride-banner-next"
            tone="alert"
            icon="bell-ring-outline"
            alert
            text={t('bus.ride.banner.next', { stop: alightName })}
            speech={tSpeech('bus.ride.banner.next', { stop: alightName })}
          />
        ) : null}
        {ride.locating || ride.lost ? (
          <GuidanceBanner
            testID="ride-banner-locating"
            tone="info"
            icon="crosshairs-question"
            text={t(ride.lost ? 'bus.ride.lost' : 'bus.ride.locating')}
            speech={tSpeech(ride.lost ? 'bus.ride.lost' : 'bus.ride.locating')}
          />
        ) : null}
      </>
    ) : undefined;

  const peek = (
    <View testID="ride-card" style={{ gap: space['2'] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <RouteBadge routeNo={selected.route_no} />
        <AppText testID="ride-route" variant="label" tone="ink.600" style={{ flex: 1 }}>
          {t('bus.ride.route', { route: selected.route_no, direction })}
        </AppText>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <Icon name="map-marker-down" size={24} tone="brand.coral" />
        <AppText variant="headline" testID="ride-alight" style={{ flex: 1 }}>
          {t('bus.ride.alight_at', { stop: alightName })}
        </AppText>
      </View>
      {view && !ended ? (
        <>
          <ProgressBar
            testID="ride-progress"
            value={total - left}
            max={total}
            label={t('bus.ride.progress', { done: total - left, left })}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['3'] }}>
            <AppText testID="ride-left" weight={700}>
              {t('bus.ride.stops_left', { n: left })}
            </AppText>
            {nextStop && !ride?.locating ? (
              <AppText testID="ride-next" tone="ink.600">
                {`${t('bus.ride.next_stop')} ${nextStop.name}`}
              </AppText>
            ) : null}
          </View>
        </>
      ) : null}
      {ended && !next ? (
        <AppText testID="ride-egress-summary" weight={700}>
          {t(
            egressWalk
              ? 'bus.ride.egress_summary'
              : canFindEgress
                ? 'bus.ride.egress_find'
                : 'bus.ride.egress_destination',
            { destination: destinationName, min: it.walkFromMin },
          )}
        </AppText>
      ) : (
        <Note testID="ride-notice" icon="information-outline" k="bus.ride.notice" />
      )}
    </View>
  );

  return (
    <>
      <MapSheetScreen
        testID="bus-ride"
        initialSheetHeight={300}
        title={t('bus.ride.title')}
        backTo="/bus/approach"
        onBack={cancel}
        map={(inset) => (
          <MapView
            scene={built?.scene}
            fit={fit}
            center={meLat !== null && meLng !== null ? { lat: meLat, lng: meLng } : undefined}
            summary={t('bus.map.a11y.ride')}
            style={MAP_FILL}
            overlayInsetTop={inset.top}
            overlayInsetBottom={inset.bottom}
            hideZoomControls
          />
        )}
        top={banners}
        sheetTitle={t(`bus.state.${ended ? 'ENDED' : (ride?.state ?? 'BOARDED')}` as CopyKey)}
        peek={peek}
        footer={
          ended ? (
            next ? (
              <Button
                testID="ride-next-leg"
                label={t('bus.ride.to_transfer')}
                labelSuffix={t('itin.route', { route: next.route_no })}
                onPress={toTransfer}
              />
            ) : egressWalk ? (
              <Button
                testID="ride-walk-to-destination"
                label={t('bus.ride.walk_start')}
                onPress={() => openTransitWalk(egressWalk)}
              />
            ) : canFindEgress ? (
              <Button
                testID="ride-find-walk"
                label={t('bus.ride.find_walk')}
                onPress={() => {
                  tripStore.setField('origin', {
                    kind: 'current',
                    name: t('search.current_location'),
                  });
                  router.replace('/routes');
                }}
              />
            ) : (
              <Button
                testID="ride-to-map"
                label={t('bus.ride.to_map')}
                onPress={() => router.replace('/map')}
              />
            )
          ) : (
            <ButtonRow>
              <Button
                testID="ride-cancel"
                variant="secondary"
                label={t('bus.ride.cancel')}
                onPress={cancel}
              />
              <Button
                testID="ride-end"
                variant="secondary"
                label={t('bus.ride.end')}
                onPress={end}
              />
            </ButtonRow>
          )
        }
      >
        <AppText
          testID="ride-status"
          accessibilityRole={status.alert ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          accessibilityLabel={tSpeech(status.key, status.params)}
          weight={600}
        >
          {t(status.key, status.params)}
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
          <View accessible accessibilityLabel={tSpeech('bus.ride.confirmed')}>
            <Tag testID="ride-confirmed" icon="check-circle-outline" tone="ok">
              {t('bus.ride.confirmed')}
            </Tag>
          </View>
          {full?.transfer ? (
            <View
              testID="ride-leg"
              accessible
              accessibilityLabel={
                next
                  ? tSpeech('bus.leg.first', { route: next.route_no })
                  : tSpeech('bus.leg.second')
              }
            >
              <Tag icon="transit-transfer">
                {next ? t('bus.leg.first', { route: next.route_no }) : t('bus.leg.second')}
              </Tag>
            </View>
          ) : null}
          {view?.tracking === 'foreground' && !ended ? (
            <View accessible accessibilityLabel={tSpeech('bus.ride.screen_on')}>
              <Tag testID="ride-screen-on" icon="cellphone-screenshot">
                {t('bus.ride.screen_on')}
              </Tag>
            </View>
          ) : null}
        </View>
        <TripTimeline
          testID="ride-timeline"
          plan={selected}
          stops={stops?.stops ?? []}
          it={it}
          originName={
            leg === 1 && full ? full.alight_station.name : (origin?.name ?? t('itin.here'))
          }
          destinationName={destinationName}
          arrival={null}
          current={ended ? null : 'ride'}
          seqNow={seqNow}
        />
        {!ended ? (
          <Button
            testID="ride-show-driver"
            variant="secondary"
            label={t('card.driver.open')}
            onPress={() =>
              openCard({
                kind: 'driver',
                route: selected.route_no,
                stop: alightName,
                phase: 'ride',
              })
            }
          />
        ) : null}
      </MapSheetScreen>

      <GuidanceModal
        testID="ride-now"
        visible={nowOpen}
        big
        flash
        tone="alert"
        icon="bus-stop"
        title={t('bus.ride.now.title')}
        body={
          next
            ? t('bus.ride.now.body_transfer', { stop: alightName, route: next.route_no })
            : t('bus.ride.now.body', { stop: alightName })
        }
        primary={{ label: t('bus.ride.now.done'), onPress: end, testID: 'ride-now-done' }}
        secondary={{
          label: t('bus.ride.not_yet'),
          onPress: () => session.current?.notYet(),
          testID: 'ride-not-yet',
        }}
        onRequestClose={() => session.current?.notYet()}
      />
      <GuidanceModal
        testID="ride-passed"
        visible={passedOpen}
        tone="alert"
        icon="map-marker-alert-outline"
        title={t('bus.ride.passed.title')}
        body={t('bus.ride.passed')}
        primary={{ label: t('bus.ride.end'), onPress: end, testID: 'ride-passed-end' }}
        secondary={{
          label: t('bus.ride.keep'),
          onPress: () => dismiss('passed'),
          testID: 'ride-passed-keep',
        }}
        onRequestClose={() => dismiss('passed')}
      />
      <GuidanceModal
        testID="ride-wrong-way"
        visible={wrongOpen}
        tone="alert"
        icon="swap-horizontal"
        title={t('bus.ride.wrong_way.title')}
        body={t('bus.ride.wrong_way')}
        primary={{ label: t('bus.ride.cancel'), onPress: cancel, testID: 'ride-wrong-cancel' }}
        secondary={{
          label: t('bus.ride.keep'),
          onPress: () => dismiss('wrongWay'),
          testID: 'ride-wrong-keep',
        }}
        onRequestClose={() => dismiss('wrongWay')}
      />
      <GuidanceModal
        testID="ride-lost"
        visible={lostOpen}
        tone="info"
        icon="crosshairs-question"
        title={t('bus.ride.lost.title')}
        body={t('bus.ride.lost')}
        primary={{
          label: t('bus.ride.close'),
          onPress: () => dismiss('lost'),
          testID: 'ride-lost-close',
        }}
        onRequestClose={() => dismiss('lost')}
      />
    </>
  );
}
