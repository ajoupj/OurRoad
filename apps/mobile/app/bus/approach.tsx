import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { fetchRouteStops } from '../../src/features/bus/api.ts';
import { etaText, itinerary } from '../../src/features/bus/itinerary.ts';
import { LOW_FLOOR_ARRIVAL_MAX_AGE_MS } from '../../src/features/bus/low-floor-plans.ts';
import { approachScene, busWalks, routePath } from '../../src/features/bus/scene.ts';
import { busSession, useBusSession } from '../../src/features/bus/session.ts';
import { RouteBadge, SegmentBar, TripTimeline } from '../../src/features/bus/TripParts.tsx';
import { startBusWatch, type BusWatchView } from '../../src/features/bus/watch.ts';
import { openTransitWalk, transitWalkGuidance } from '../../src/features/bus/walk-guidance.ts';
import {
  BusNumberCamera,
  busNumberCameraAvailable,
} from '../../src/features/device/BusNumberCamera.tsx';
import { VoiceButton } from '../../src/features/device/VoiceButton.tsx';
import type { VoiceCommand } from '../../src/features/device/voice-commands.ts';
import { useHere } from '../../src/features/map/here.ts';
import {
  displayOf,
  useRoutingSettings,
  wheelchairMode,
  withExtraConstraints,
} from '../../src/features/settings/index.ts';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import { voiceAvailable } from '../../src/platform/voice.ts';
import { MapView } from '../../src/features/map/MapView.tsx';
import { useTrip } from '../../src/features/search/stores.ts';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { announce } from '../../src/platform/a11y.ts';
import { GuidanceBanner, MAP_FILL, Note, Tag } from '../../src/ui/Guidance.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { ReadAloud } from '../../src/ui/ReadAloud.tsx';
import { MapSheetScreen } from '../../src/ui/MapSheetScreen.tsx';
import { openCard } from '../../src/ui/show-card.ts';

const FIT_PADDING = { top: 120, right: 40, bottom: 300, left: 40 };

export default function BusApproach() {
  const { full, leg } = useBusSession();
  return <ApproachLeg key={`${full?.plan_id ?? ''}-${leg}`} />;
}

function ApproachLeg() {
  const {
    selected,
    full,
    leg,
    stops,
    riding: boarded,
    lowFloorOnly: selectedLowFloor,
    response,
  } = useBusSession();
  const focused = useIsFocused();
  const [view, setView] = useState<BusWatchView | null>(null);
  const [now, setNow] = useState(0);
  const here = useHere(0, focused);
  const { origin, destination, companion } = useTrip();
  const settings = useRoutingSettings();
  const lowFloorOnly =
    selectedLowFloor || wheelchairMode(settings && withExtraConstraints(settings, companion));

  useEffect(() => {
    if (!focused || !selected || boarded || (lowFloorOnly && selected.board_station.seq > 500))
      return;
    const stop = startBusWatch(
      {
        stationId: selected.board_station.station_id,
        routeId: selected.route_id,
        routeNo: selected.route_no,
        lowFloorOnly,
        ...(selected.board_station.seq <= 500 ? { stopOrder: selected.board_station.seq } : {}),
      },
      (v) => {
        setView(v);
        setNow(Date.now());
      },
    );
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop();
      clearInterval(clock);
    };
  }, [selected, boarded, lowFloorOnly, focused]);

  useEffect(() => {
    if (!selected) return;
    void fetchRouteStops(selected.route_id)
      .then((s) => {
        if (busSession.getState().selected === selected) busSession.setStops(s);
      })
      .catch(() => undefined);
  }, [selected]);

  const last = view?.last ?? null;
  const status = view?.watch.state === 'STALE' ? 'STALE' : (last?.status ?? null);
  const arrivals = status === 'OK' ? last?.arrivals : null;
  const meLat = here.kind === 'ok' ? here.lat : null;
  const meLng = here.kind === 'ok' ? here.lng : null;
  const startLat = leg === 1 && full ? full.alight_station.lat : (origin?.lat ?? meLat ?? null);
  const startLng = leg === 1 && full ? full.alight_station.lng : (origin?.lng ?? meLng ?? null);
  const destLat = destination?.lat ?? null;
  const destLng = destination?.lng ?? null;
  const legs = useMemo(() => {
    if (!selected) return null;
    const start = startLat !== null && startLng !== null ? { lat: startLat, lng: startLng } : null;
    const dest = destLat !== null && destLng !== null ? { lat: destLat, lng: destLng } : null;
    return { ...busWalks(selected, start, dest), dest: selected.transfer ? null : dest };
  }, [selected, startLat, startLng, destLat, destLng]);
  const built = useMemo(() => {
    if (!selected || !stops) return null;
    return approachScene({
      stops,
      boardSeq: selected.board_station.seq,
      alightSeq: selected.alight_station.seq,
      routeNo: selected.route_no,
      arrivals: arrivals ?? [],
      me: meLat !== null && meLng !== null ? { lat: meLat, lng: meLng } : null,
      walks: { to: legs?.to ?? null, from: legs?.from ?? null },
      dest: legs?.dest ?? null,
    });
  }, [selected, stops, arrivals, meLat, meLng, legs]);
  const fit = useMemo(
    () =>
      selected && stops
        ? {
            points: [
              ...routePath(stops, selected.board_station.seq, selected.alight_station.seq),
              ...(legs?.to ?? []),
              ...(legs?.from ?? []),
            ],
            padding: FIT_PADDING,
          }
        : undefined,
    [selected, stops, legs],
  );

  const [camera, setCamera] = useState(false);
  const voiceOn = displayOf(settings).voice_command === true && voiceAvailable();

  if (!selected) {
    return (
      <Scaffold title={t('bus.title')} backTo="/bus">
        <AppText>{t('bus.error')}</AppText>
      </Scaffold>
    );
  }

  const first = last?.arrivals[0] ?? null;
  const sourceAt = Date.parse(last?.source_time ?? last?.fetched_at ?? '');
  const receivedAt = view?.receivedAt ?? 0;
  const estimatedSourceAt = receivedAt - (last?.source_age_s ?? 0) * 1000;
  const confirmedUntil =
    status === 'OK' && last?.source_mode === 'live' && first?.low_floor === true
      ? Math.min(estimatedSourceAt, Number.isFinite(sourceAt) ? sourceAt : estimatedSourceAt) +
        LOW_FLOOR_ARRIVAL_MAX_AGE_MS
      : 0;
  const canBoard = !boarded && (!lowFloorOnly || now < confirmedUntil);
  const second = last?.arrivals[1] ?? null;
  const degraded = status !== null && status !== 'OK';
  const state = boarded ? 'BOARDED' : (view?.watch.state ?? null);
  const soon = !degraded && (state === 'APPROACHING' || state === 'ARRIVING_NOW');
  const ageS =
    view && view.receivedAt !== null && last
      ? Math.max(0, Math.round((now - view.receivedAt) / 1000)) + (last.source_age_s ?? 0)
      : null;
  const known = first && first.predict_min !== null && first.remaining_stops !== null;
  const nextLowFloor =
    first && first.low_floor !== true && status === 'OK'
      ? (last?.arrivals.find(
          (a) => a.order > first.order && a.low_floor === true && a.predict_min !== null,
        ) ?? null)
      : null;
  const it = itinerary(selected, known && !degraded ? first.predict_min : null);
  const boardingWalk =
    !boarded && selected.access_status === null && response?.demo_network === false
      ? transitWalkGuidance(
          'access',
          selected.access_walk,
          selected.board_station,
          settings,
          companion,
        )
      : null;
  const eta = now ? etaText(new Date(now), it) : null;
  const originName =
    leg === 1 && full ? full.alight_station.name : (origin?.name ?? t('itin.here'));
  const legTag: { k: CopyKey; params: Record<string, string> } | null = full?.transfer
    ? leg === 0
      ? { k: 'bus.leg.first', params: { route: full.transfer.route_no } }
      : { k: 'bus.leg.second', params: {} }
    : null;
  const destinationName = destination?.name ?? t('itin.destination');
  const near =
    here.kind === 'ok' &&
    Math.hypot(
      (here.lat - selected.board_station.lat) * 110_540,
      (here.lng - selected.board_station.lng) * 88_000,
    ) < 60;
  const emptyArrival = t(lowFloorOnly ? 'bus.home.low_floor_arrival_unknown' : 'bus.arrival_none');
  const arrivalSpeech = known
    ? `${t('bus.arrival', { min: first.predict_min!, stops: first.remaining_stops! })}${degraded ? `, ${t('bus.state.STALE')}` : ''}`
    : emptyArrival;
  const onVoice = (c: VoiceCommand) => {
    if (c === 'STOP') {
      const help = { screen: t('voice.help'), speech: tSpeech('voice.help') };
      guidanceOutput.previewVoice(help);
      return;
    }
    const speech = [arrivalSpeech, eta?.speech].filter(Boolean).join(', ');
    guidanceOutput.previewVoice({ screen: arrivalSpeech, speech });
  };

  const banners =
    soon || degraded ? (
      <>
        {soon && state ? (
          <GuidanceBanner
            testID="bus-soon"
            tone="alert"
            icon="bell-ring-outline"
            alert
            text={t(`bus.soon.${state}` as CopyKey, { route: selected.route_no })}
            speech={tSpeech(`bus.soon.${state}` as CopyKey, { route: selected.route_no })}
          />
        ) : null}
        {degraded ? (
          <GuidanceBanner
            testID="bus-banner"
            tone="info"
            icon="clock-alert-outline"
            alert
            text={t(`bus.banner.${status}` as CopyKey)}
            speech={tSpeech(`bus.banner.${status}` as CopyKey)}
          />
        ) : null}
      </>
    ) : undefined;

  const peek = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <RouteBadge routeNo={selected.route_no} />
        <View
          testID="bus-arrival"
          accessible
          accessibilityLabel={arrivalSpeech}
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: space['2'],
            flexWrap: 'wrap',
          }}
        >
          {known ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space['1'] }}>
                <AppText variant="figure" tone={degraded ? 'ink.600' : 'ink.900'}>
                  {t('bus.eta.min', { min: first.predict_min! })}
                </AppText>
                <AppText tone="ink.600">{t('bus.eta.after')}</AppText>
              </View>
              <AppText variant="headline" tone={degraded ? 'ink.600' : 'ink.900'}>
                {t('bus.eta.stops', { n: first.remaining_stops! })}
              </AppText>
            </>
          ) : (
            <AppText variant="headline">{emptyArrival}</AppText>
          )}
        </View>
        {first ? <LowFloor value={degraded ? null : first.low_floor} /> : null}
      </View>
      {nextLowFloor ? (
        <View
          testID="bus-next-low-floor"
          accessible
          accessibilityLabel={tSpeech('bus.next_low_floor', { min: nextLowFloor.predict_min! })}
          style={{ alignSelf: 'flex-start' }}
        >
          <Tag icon="wheelchair-accessibility" tone="ok">
            {t('bus.next_low_floor', { min: nextLowFloor.predict_min! })}
          </Tag>
        </View>
      ) : null}
      <SegmentBar it={it} testID="itin-bar" />
    </>
  );

  return (
    <MapSheetScreen
      testID="bus-approach"
      initialSheetHeight={256}
      title={t('bus.approach_title', { route: selected.route_no })}
      backTo="/bus/options"
      map={(inset) => (
        <MapView
          scene={built?.scene}
          fit={fit}
          summary={t(
            built?.scene.markers.some((marker) => marker.kind === 'BUS')
              ? 'bus.map.a11y.approach'
              : 'bus.map.a11y.approach_without_bus',
          )}
          style={MAP_FILL}
          overlayInsetTop={inset.top}
          overlayInsetBottom={inset.bottom}
          hideZoomControls
        />
      )}
      top={banners}
      sheetTitle={eta ? eta.screen : t('itin.total', { min: it.totalMin })}
      peek={peek}
      footer={
        <Button
          testID="bus-board"
          label={t('bus.board_start')}
          disabled={!canBoard}
          onPress={() => {
            if (!canBoard || (lowFloorOnly && Date.now() >= confirmedUntil)) return;
            busSession.setRiding(true);
            announce(t('bus.boarded'));
            router.push('/bus/ride');
          }}
        />
      }
    >
      <View
        testID="itin-summary"
        style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'], flexWrap: 'wrap' }}
      >
        {legTag ? (
          <View testID="bus-leg" accessible accessibilityLabel={tSpeech(legTag.k, legTag.params)}>
            <Tag icon="transit-transfer">{t(legTag.k, legTag.params)}</Tag>
          </View>
        ) : null}
        {state ? (
          <Tag testID="bus-state" icon="bus-clock" tone={soon ? 'alert' : 'plain'}>
            {t(`bus.state.${state}` as CopyKey)}
          </Tag>
        ) : null}
        <View
          accessible
          accessibilityLabel={
            eta
              ? `${eta.speech}, ${t('itin.total', { min: it.totalMin })}`
              : t('itin.total', { min: it.totalMin })
          }
        >
          <Tag icon="timer-outline">{t('itin.total', { min: it.totalMin })}</Tag>
        </View>
        <ReadAloud
          testID="bus-read-aloud"
          text={{
            screen: arrivalSpeech,
            speech: [arrivalSpeech, eta?.speech, t('itin.total', { min: it.totalMin })]
              .filter(Boolean)
              .join(', '),
          }}
        />
        <View
          testID="itin-alerts-on"
          accessible
          accessibilityLabel={`${t('itin.alerts_on')}, ${t('itin.alerts_on_detail')}`}
        >
          <Tag icon="bell-ring-outline" tone="alert">
            {t('itin.alerts_on')}
          </Tag>
        </View>
      </View>
      {(second && second.predict_min !== null) || ageS !== null ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['3'] }}>
          {second && second.predict_min !== null ? (
            <AppText tone="ink.600" testID="bus-second">
              {t('bus.eta.next', { min: second.predict_min })}
            </AppText>
          ) : null}
          {ageS !== null ? (
            <AppText testID="bus-updated" variant="label" tone="ink.600">
              {last?.source_time
                ? t('bus.updated', { s: ageS })
                : t('bus.updated_app', { s: ageS })}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {last?.source_mode === 'mock' ? (
        <Note testID="bus-mock-notice" icon="flask-outline" k="bus.mock_notice" />
      ) : null}
      <TripTimeline
        testID="bus-stops"
        plan={selected}
        stops={stops?.stops ?? []}
        it={it}
        originName={originName}
        destinationName={destinationName}
        arrival={
          known && !degraded
            ? {
                min: first.predict_min!,
                stops: first.remaining_stops!,
                lowFloor: first.low_floor,
              }
            : null
        }
        current={near ? 'board' : 'walk_to'}
      />
      {boardingWalk ? (
        <Button
          testID="bus-walk-to-board"
          variant="secondary"
          label={t('bus.ride.walk_to_board', { stop: selected.board_station.name })}
          onPress={() => openTransitWalk(boardingWalk)}
        />
      ) : null}
      <Note icon="door-closed" k="bus.no_door_position" />
      <Button
        testID="bus-show-driver"
        variant="secondary"
        label={t('card.driver.open')}
        onPress={() =>
          openCard({
            kind: 'driver',
            route: selected.route_no,
            stop: selected.alight_station.name,
            phase: 'board',
          })
        }
      />
      {voiceOn ? <VoiceButton testID="bus-voice-command" onCommand={onVoice} /> : null}
      {busNumberCameraAvailable() && !boarded ? (
        <Button
          testID="bus-camera"
          variant="secondary"
          label={t('busnum.open')}
          labelSuffix={t('busnum.open.suffix')}
          onPress={() => setCamera(true)}
        />
      ) : null}
      {camera && !boarded ? (
        <BusNumberCamera
          routeNo={selected.route_no}
          arrivalMin={known && !degraded ? first.predict_min : null}
          onClose={() => setCamera(false)}
        />
      ) : null}
      {boarded ? <AppText testID="bus-boarded">{t('bus.boarded')}</AppText> : null}
    </MapSheetScreen>
  );
}

function LowFloor({ value }: { value: boolean | null }) {
  const yes = value === true;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['1'],
        paddingHorizontal: space['3'],
        paddingVertical: space['1'],
        borderRadius: radius.pill,
        backgroundColor: colorAt(yes ? 'surface.selected' : 'surface.sunken'),
      }}
    >
      <Icon name="wheelchair-accessibility" size={18} tone={yes ? 'brand.route' : 'ink.600'} />
      <AppText
        testID="bus-low-floor"
        variant="label"
        weight={700}
        tone={yes ? 'brand.route-ink' : 'ink.600'}
      >
        {value === true
          ? t('bus.low_floor')
          : value === false
            ? t('bus.low_floor_no')
            : t('bus.low_floor_unknown')}
      </AppText>
    </View>
  );
}
