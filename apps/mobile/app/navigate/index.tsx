import type { ManeuverType, RouteLevel } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { elevation, radius, size, space } from '@modu/ui';
import type { LatLng, MapMarker, MapScene } from '@modu/ui/map';
import { AppText, Button, ButtonRow, SwitchRow, useColorAt } from '@modu/ui/native';
import {
  router,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  usePreventRemove,
} from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapView } from '../../src/features/map/MapView.tsx';
import { distanceM } from '../../src/features/map/geo.ts';
import { useLocationSettingsRetry } from '../../src/features/map/here.ts';
import { useHeading } from '../../src/features/navigate/heading.ts';
import { navScene } from '../../src/features/navigate/map-scene.ts';
import { RouteConditionLegend } from '../../src/features/routes/components.tsx';
import { ConditionSymbol } from '../../src/ui/ConditionSymbol.tsx';
import { routeCache } from '../../src/features/navigate/route-cache.ts';
import {
  cautionText,
  currentCautionKinds,
  nearbyCaution,
} from '../../src/features/navigate/unverified.ts';
import {
  navSession,
  remainingText,
  rerouteNoneKey,
  reroutingKey,
  useNavSession,
  type NavBanner,
} from '../../src/features/navigate/session.ts';
import { routeSession } from '../../src/features/routes/session.ts';
import { routeCautionSpans } from '../../src/features/routes/present.ts';
import { tripStore } from '../../src/features/search/stores.ts';
import { useEarphoneReplay } from '../../src/features/device/useEarphoneReplay.ts';
import { VoiceButton } from '../../src/features/device/VoiceButton.tsx';
import type { VoiceCommand } from '../../src/features/device/voice-commands.ts';
import { displayOf, useSettings } from '../../src/features/settings/index.ts';
import { announce } from '../../src/platform/a11y.ts';
import { voiceAvailable } from '../../src/platform/voice.ts';
import { maneuverText } from '../../src/features/navigate/direction.ts';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import { GuidanceModal, MAP_FILL, Tag } from '../../src/ui/Guidance.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { MapSheetScreen, type MapInset } from '../../src/ui/MapSheetScreen.tsx';
import { openCard } from '../../src/ui/show-card.ts';

const ARROW: Record<ManeuverType, string> = {
  DEPART: '↑',
  STRAIGHT: '↑',
  SLIGHT_LEFT: '↖',
  LEFT: '←',
  SHARP_LEFT: '↙',
  SLIGHT_RIGHT: '↗',
  RIGHT: '→',
  SHARP_RIGHT: '↘',
  CROSSING: '↑',
  ELEVATOR: '↕',
  ARRIVE: '◎',
};

const SAME_DESTINATION_M = 10;
const ROUTE_DRAW_STEP_M = 5;
type CameraMode = 'follow' | 'overview' | 'manual';

function GuidanceMap({
  points,
  trackedMarker,
  cameraPosition,
  scene,
  mode,
  recenterKey,
  onDragStart,
  headingEnabled,
  summary,
  inset,
}: {
  points: LatLng[];
  trackedMarker: MapMarker | null;
  cameraPosition: LatLng | null;
  scene: MapScene | undefined;
  mode: CameraMode;
  recenterKey: number;
  onDragStart: () => void;
  headingEnabled: boolean;
  summary: string;
  inset: MapInset;
}) {
  const { top, bottom } = inset;
  const focused = useIsFocused();
  const heading = useHeading(
    headingEnabled && focused && cameraPosition !== null,
    cameraPosition ?? undefined,
  );
  const overview = mode === 'overview';
  const fit = useMemo(
    () =>
      overview
        ? {
            points,
            padding: {
              top: top + space['4'],
              right: space['5'],
              bottom: bottom + space['5'],
              left: space['5'],
            },
          }
        : undefined,
    [overview, points, top, bottom],
  );
  const start = points[0];
  if (!start) return null;

  return (
    <MapView
      scene={scene}
      fit={fit}
      center={overview ? start : (cameraPosition ?? start)}
      trackedMarker={trackedMarker}
      followGuidance={mode === 'follow'}
      preserveCamera={mode === 'manual'}
      recenterKey={recenterKey}
      onDragStart={onDragStart}
      heading={heading}
      summary={summary}
      style={MAP_FILL}
      overlayInsetTop={top}
      overlayInsetBottom={bottom}
      hideZoomControls
    />
  );
}

function PracticeTag() {
  const colorAt = useColorAt();
  return (
    <View
      testID="nav-practice"
      accessible
      accessibilityLabel={tSpeech('nav.practice.tag')}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        backgroundColor: colorAt('brand.navy'),
        paddingVertical: space['2'],
        paddingHorizontal: space['3'],
        borderRadius: radius.pill,
        alignSelf: 'flex-start',
      }}
    >
      <Icon name="school-outline" size={18} tone="ink.inverse" />
      <AppText tone="ink.inverse" variant="label" weight={700}>
        {t('nav.practice.tag')}
      </AppText>
    </View>
  );
}

function BannerBox({
  banner,
  accuracyM,
  level,
}: {
  banner: NonNullable<NavBanner>;
  accuracyM: number | null;
  level: RouteLevel | null;
}) {
  const colorAt = useColorAt();
  const box = {
    backgroundColor: colorAt('surface.card'),
    borderWidth: 2,
    borderColor: colorAt('brand.coral'),
    borderRadius: radius.card,
    padding: space['4'],
    gap: space['3'],
  } as const;
  switch (banner.kind) {
    case 'uncertain': {
      const m = accuracyM === null ? null : Math.round(accuracyM);
      if (!banner.crossing && m === null) return null;
      return (
        <View
          style={box}
          testID="nav-banner-uncertain"
          accessible
          accessibilityLabel={
            banner.crossing
              ? tSpeech('nav.uncertain_crossing')
              : tSpeech('nav.uncertain_accuracy', { m: m! })
          }
        >
          <AppText variant="headline">
            {banner.crossing ? t('nav.uncertain_crossing') : t('nav.uncertain_accuracy', { m: m! })}
          </AppText>
        </View>
      );
    }
    case 'off_route':
      return (
        <View style={box} testID="nav-banner-off-route">
          <AppText variant="headline" accessibilityLabel={tSpeech('nav.off_route')}>
            {t('nav.off_route')}
          </AppText>
          <Button
            testID="nav-reroute"
            label={t('nav.reroute')}
            onPress={() => void navSession.reroute()}
          />
          <Button
            testID="nav-continue"
            variant="secondary"
            label={t('nav.continue')}
            onPress={() => navSession.dismissBanner()}
          />
        </View>
      );
    case 'rerouting':
      return (
        <View style={box} testID="nav-banner-rerouting">
          <AppText variant="headline" accessibilityLabel={tSpeech(reroutingKey(level))}>
            {t(reroutingKey(level))}
          </AppText>
        </View>
      );
    case 'reroute_no_verified':
      return (
        <View style={box} testID="nav-banner-no-verified">
          <AppText variant="headline">{t(rerouteNoneKey(level))}</AppText>
          <AppText>{t('nav.reroute_no_verified_hint')}</AppText>
          <Button
            testID="nav-show-original"
            label={t('nav.reroute_show_original')}
            onPress={() => navSession.dismissBanner()}
          />
          <Button
            testID="nav-reroute-end"
            variant="secondary"
            label={t('nav.reroute_end')}
            onPress={() => void navSession.end()}
          />
        </View>
      );
    case 'reroute_failed':
      return (
        <View style={box} testID="nav-banner-reroute-failed">
          <AppText variant="headline" accessibilityLabel={tSpeech('nav.reroute_failed')}>
            {t('nav.reroute_failed')}
          </AppText>
          <Button
            testID="nav-reroute-retry"
            label={t('nav.reroute')}
            onPress={() => void navSession.reroute()}
          />
          <Button
            testID="nav-continue"
            variant="secondary"
            label={t('nav.continue')}
            onPress={() => navSession.dismissBanner()}
          />
        </View>
      );
  }
}

export default function Navigate() {
  const colorAt = useColorAt();
  const view = useNavSession();
  const { practice: practiceParam, transitRoute } = useLocalSearchParams<{
    practice?: string;
    transitRoute?: string;
  }>();
  const navigation = useNavigation();
  const [dim, setDim] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [speechUnavailable, setSpeechUnavailable] = useState(false);
  const { settings } = useSettings();
  const voice = view.voiceOverride ?? settings?.accessibility.voice ?? false;
  const haptic = view.hapticOverride ?? settings?.accessibility.haptic ?? false;
  const [missing, setMissing] = useState(false);
  const [bigOverride, setBigOverride] = useState<boolean | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');
  const [recenterKey, setRecenterKey] = useState(0);
  const handleMapDrag = useCallback(() => setCameraMode('manual'), []);
  const changeCameraMode = () => {
    if (cameraMode === 'follow') {
      setCameraMode('overview');
    } else {
      setRecenterKey((value) => value + 1);
      setCameraMode('follow');
    }
  };
  const big = bigOverride ?? displayOf(settings).big_guide;
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const focused = useRef(false);
  const route = view.route;
  const cautionSpans = useMemo(() => (route ? routeCautionSpans(route) : []), [route]);
  const along = Math.floor((view.snapshot?.along ?? 0) / ROUTE_DRAW_STEP_M) * ROUTE_DRAW_STEP_M;
  const nextSeq = view.snapshot?.next?.seq ?? null;
  const markerPosition = view.cameraPosition ?? view.position;
  const meLat = markerPosition?.lat ?? null;
  const meLng = markerPosition?.lng ?? null;
  const showStart = view.cameraPosition === null;
  const trackedMarker = useMemo<MapMarker | null>(
    () =>
      meLat !== null && Math.abs(meLat) <= 90 && meLng !== null && Math.abs(meLng) <= 180
        ? { id: 'me', kind: 'ME', position: { lat: meLat, lng: meLng }, label: t('map.me') }
        : null,
    [meLat, meLng],
  );
  const scene = useMemo(
    () =>
      route
        ? navScene({
            route,
            alongM: along,
            nextSeq,
            showStart,
          })
        : undefined,
    [route, along, nextSeq, showStart],
  );
  const routePoints = useMemo(
    () => route?.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })) ?? [],
    [route],
  );

  useEffect(() => {
    if (cardRef.current) AccessibilityInfo.sendAccessibilityEvent(cardRef.current, 'focus');
    let active = true;
    const unsubscribe = navigation.addListener('removed', () => {
      void navSession.leave();
    });
    void (async () => {
      const { phase } = navSession.getState();
      if (phase === 'active' || phase === 'starting') return;
      if (transitRoute) {
        const walk = routeSession.getState().transitWalk;
        if (walk?.route.route_id !== transitRoute) {
          setMissing(true);
          return;
        }
        await navSession.start(walk.route, walk.destination, { level: walk.level });
        return;
      }
      const trip = tripStore.getState().destination;
      const requested =
        trip?.lat !== undefined && trip.lng !== undefined ? { lat: trip.lat, lng: trip.lng } : null;
      const matches = (point: LatLng | null) =>
        requested === null || (point !== null && distanceM(requested, point) <= SAME_DESTINATION_M);
      const selection = routeSession.getState();
      let route = matches(selection.destination) ? routeSession.selected() : null;
      let level = route ? (selection.response?.level ?? null) : null;
      let destination = route ? (selection.destination ?? requested) : requested;
      if (!route && practiceParam !== '1') {
        const rec = await routeCache.load();
        if (!active) return;
        if (rec && matches(rec.destination)) {
          route = rec.route;
          destination = rec.destination;
          level = rec.level ?? null;
        }
      }
      if (!route) {
        setMissing(true);
        return;
      }
      const end = route.geometry.coordinates.at(-1)!;
      await navSession.start(route, destination ?? { lat: end[1], lng: end[0] }, {
        practice: practiceParam === '1',
        level,
      });
    })();
    return () => {
      active = false;
      // Expo Router emits `removed` just after the screen unmounts.
      queueMicrotask(unsubscribe);
    };
  }, [navigation, practiceParam, transitRoute]);

  useEffect(() => {
    if (view.phase === 'arrived' || view.phase === 'ended') {
      router.replace({
        pathname: '/navigate/arrived',
        params: {
          kind: view.phase,
          ...(view.practice ? { practice: '1' } : {}),
          ...(transitRoute && routeSession.getState().transitWalk?.leg === 'access'
            ? { returnToBus: '1' }
            : {}),
        },
      });
    }
  }, [view.phase, view.practice, transitRoute]);

  const confirmEnd = useCallback(() => setEndOpen(true), []);
  usePreventRemove(view.phase === 'active' || view.phase === 'starting', confirmEnd);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const subscription =
        Platform.OS === 'android'
          ? BackHandler.addEventListener('hardwareBackPress', () => {
              const { phase } = navSession.getState();
              if (phase !== 'active' && phase !== 'starting') return false;
              confirmEnd();
              return true;
            })
          : undefined;
      return () => {
        focused.current = false;
        subscription?.remove();
      };
    }, [confirmEnd]),
  );
  const closeEnd = () => setEndOpen(false);
  const endDialog = endOpen ? (
    <GuidanceModal
      visible
      testID="nav-end-confirm"
      tone="alert"
      icon="stop-circle-outline"
      title={t('nav.end_confirm')}
      primary={{ testID: 'nav-end-cancel', label: t('nav.end_no'), onPress: closeEnd }}
      secondary={{
        testID: 'nav-end-accept',
        label: t('nav.end_yes'),
        onPress: () => {
          closeEnd();
          void navSession.end();
        },
      }}
      onRequestClose={closeEnd}
    />
  ) : null;

  const device = displayOf(settings);
  useEarphoneReplay(
    view.phase === 'active' && !view.practice && device.earphone_replay === true,
    () => guidanceOutput.replay(),
  );
  const voiceOn = device.voice_command === true && voiceAvailable();
  const onVoice = (c: VoiceCommand) => {
    if (c === 'REPEAT') repeatGuidance();
    else if (c === 'STOP') confirmEnd();
    else if (c === 'REMAINING') {
      const r = remainingText(navSession.getState());
      if (r) guidanceOutput.previewVoice(r);
    } else {
      const words = t('voice.bus_only');
      guidanceOutput.previewVoice({ screen: words, speech: words });
    }
  };

  const trackingFailure = view.phase === 'denied' ? view.trackingFailure : undefined;
  const retryTracking = () => {
    const current = navSession.getState();
    if (!focused.current || current.phase !== 'denied' || !current.route || !current.destination)
      return;
    void navSession.start(current.route, current.destination, {
      practice: current.practice,
      level: current.level,
    });
  };
  const canEnableBackground =
    Platform.OS === 'android' &&
    view.phase === 'active' &&
    view.tracking === 'foreground' &&
    !view.practice;
  const openLocationSettings = useLocationSettingsRetry(
    trackingFailure === 'services-disabled'
      ? 'services-disabled'
      : trackingFailure === 'permission-blocked' || canEnableBackground
        ? 'denied'
        : 'idle',
    () => {
      if (canEnableBackground) void navSession.refreshBackgroundMode();
      else retryTracking();
    },
  );

  if (missing || view.phase === 'denied') {
    const key: CopyKey = missing
      ? 'nav.no_session'
      : trackingFailure === 'services-disabled'
        ? 'map.location.services_disabled'
        : trackingFailure === 'permission-denied' || trackingFailure === 'permission-blocked'
          ? Platform.OS === 'web'
            ? 'map.location.web_denied'
            : 'nav.location_denied'
          : Platform.OS === 'web' && globalThis.isSecureContext === false
            ? 'map.location.insecure_context'
            : 'map.location.unavailable';
    return (
      <SafeAreaView
        edges={['top', 'bottom']}
        style={{
          flex: 1,
          backgroundColor: colorAt('surface.bg'),
          padding: space['5'],
          gap: space['4'],
        }}
      >
        <View accessible accessibilityRole="header" testID="nav-unavailable">
          <AppText variant="title">{t(key)}</AppText>
        </View>
        {openLocationSettings ? (
          <Button
            testID="nav-location-settings"
            label={t('map.location.open_settings')}
            onPress={() => void openLocationSettings().catch(() => announce(t(key)))}
          />
        ) : !missing && route && view.destination ? (
          <Button testID="nav-retry" label={t('route.retry')} onPress={retryTracking} />
        ) : null}
        <Button
          testID="nav-back-to-routes"
          variant={missing ? 'primary' : 'secondary'}
          label={t('nav.back_to_routes')}
          onPress={() => {
            focused.current = false;
            navSession.reset();
            if (router.canGoBack()) router.back();
            else router.replace('/routes');
          }}
        />
      </SafeAreaView>
    );
  }

  const next = view.snapshot?.next ?? null;
  const uncertain = view.banner?.kind === 'uncertain';
  const waiting = view.phase !== 'active' || !view.hasFix;
  let cardScreen: string;
  let cardSpeech: string;
  let arrow = '';
  if (waiting) {
    const key = view.firstFixDelayed ? 'nav.waiting_fix_delayed' : 'nav.waiting_fix';
    cardScreen = t(key);
    cardSpeech = tSpeech(key);
  } else if (uncertain) {
    cardScreen = t('nav.uncertain');
    cardSpeech = tSpeech('nav.uncertain');
    arrow = next ? ARROW[next.maneuver] : '';
  } else if (next) {
    const words = maneuverText(
      next.maneuver,
      next.instructionKey,
      next.distanceM,
      displayOf(settings).clock_direction === true,
    );
    cardScreen = words.screen;
    cardSpeech = words.speech;
    arrow = ARROW[next.maneuver];
  } else {
    cardScreen = cardSpeech = t('nav.arrived');
  }
  const rest = remainingText(view);
  const partly = (route?.unverified_spans.length ?? 0) > 0;
  const progress = view.snapshot?.along ?? 0;
  const showCaution = view.phase === 'active' && view.hasFix && !view.banner && !!view.snapshot;
  const currentKinds = showCaution ? currentCautionKinds(cautionSpans, progress) : [];
  const caution =
    showCaution && !currentKinds.length ? nearbyCaution(cautionSpans, progress) : undefined;
  const currentNames = currentKinds.map((kind) => t(`cond.short.${kind}`)).join(', ');
  const cautionWords = currentKinds.length
    ? {
        screen: t('nav.violation_here', { name: currentNames }),
        speech: tSpeech('nav.violation_here', { name: currentNames }),
      }
    : caution
      ? cautionText(caution, progress)
      : null;
  const cautionSymbols = caution ? [caution.constraint] : currentKinds;
  const cautionNotice = cautionWords ? (
    <View
      testID="nav-caution"
      accessible
      accessibilityLabel={cautionWords.speech}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        alignSelf: 'flex-start',
        paddingHorizontal: space['3'],
        paddingVertical: space['2'],
        borderRadius: radius.control,
        backgroundColor: colorAt('status.danger-bg'),
      }}
    >
      {cautionSymbols.map((condition) => (
        <ConditionSymbol key={condition} condition={condition} size={18} />
      ))}
      <AppText variant="label" tone="status.danger" weight={700} style={{ flexShrink: 1 }}>
        {cautionWords.screen}
      </AppText>
    </View>
  ) : null;
  const repeatGuidance = () => {
    const result = guidanceOutput.previewVoice({ screen: cardScreen, speech: cardSpeech });
    setSpeechUnavailable(result === 'unavailable');
  };
  const speechNotice = speechUnavailable ? (
    <AppText testID="nav-speech-unavailable" accessibilityLiveRegion="polite">
      {t('error.tts_unavailable')}
    </AppText>
  ) : null;

  const steps = route ? route.maneuvers.filter((m) => m.type !== 'DEPART') : [];
  const stepNow = next ? steps.findIndex((m) => m.seq === next.seq) + 1 : 0;

  if (dim) {
    return (
      <SafeAreaView
        testID="nav-dim"
        edges={['top', 'bottom']}
        style={{
          flex: 1,
          backgroundColor: colorAt('ink.900'),
          paddingHorizontal: space['5'],
          paddingVertical: space['4'],
          gap: space['4'],
        }}
      >
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, gap: space['4'] }}>
          {view.practice ? <PracticeTag /> : null}
          {cautionNotice}
          <View
            ref={cardRef}
            testID="nav-card"
            accessible
            accessibilityRole="header"
            accessibilityLabel={cardSpeech}
            style={{ flexGrow: 1, flexShrink: 0, justifyContent: 'center', gap: space['4'] }}
          >
            <AppText testID="nav-card-text" variant="tab-title" tone="ink.inverse">
              {`${arrow ? `${arrow} ` : ''}${cardScreen}`}
            </AppText>
            {rest ? (
              <AppText
                variant="headline"
                tone="ink.inverse"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {rest.screen}
              </AppText>
            ) : null}
          </View>
        </ScrollView>
        <Button
          testID="nav-dim-off"
          variant="secondary"
          label={t('nav.dim.off')}
          onPress={() => setDim(false)}
        />
        <Button testID="nav-end" label={t('nav.end')} onPress={confirmEnd} />
        {endDialog}
      </SafeAreaView>
    );
  }

  if (big) {
    return (
      <SafeAreaView
        testID="nav-big"
        edges={['top', 'bottom']}
        style={{
          flex: 1,
          backgroundColor: colorAt('surface.card'),
          paddingHorizontal: space['5'],
          paddingVertical: space['4'],
          gap: space['4'],
        }}
      >
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, gap: space['4'] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'] }}>
            <View accessible accessibilityRole="header" style={{ flex: 1, minWidth: 0 }}>
              <AppText variant="sheet-title">{t('nav.title')}</AppText>
            </View>
            <Pressable
              testID="nav-big-map"
              accessibilityRole="button"
              accessibilityLabel={t('nav.big.map')}
              onPress={() => setBigOverride(false)}
              style={({ pressed }) => ({
                minHeight: size['touch-min-android-dp'],
                flexShrink: 1,
                paddingHorizontal: space['3'],
                paddingVertical: space['1'],
                flexDirection: 'row',
                alignItems: 'center',
                gap: space['2'],
                borderRadius: radius.pill,
                borderWidth: 1.5,
                borderColor: colorAt('line.control'),
                backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
              })}
            >
              <Icon name="map-outline" size={20} />
              <AppText variant="label" weight={700} style={{ textAlign: 'center', flexShrink: 1 }}>
                {t('nav.big.map')}
              </AppText>
            </Pressable>
          </View>
          {view.practice ? <PracticeTag /> : null}
          {cautionNotice}
          {view.banner ? (
            <BannerBox
              banner={view.banner}
              accuracyM={view.position?.accuracyM ?? null}
              level={view.level}
            />
          ) : null}
          <View
            ref={cardRef}
            testID="nav-card"
            accessible
            accessibilityRole="header"
            accessibilityLabel={cardSpeech}
            style={{
              flexGrow: 1,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
              gap: space['4'],
            }}
          >
            {arrow ? (
              <View
                style={{
                  width: 200,
                  maxWidth: '100%',
                  aspectRatio: 1,
                  borderRadius: radius.sheet,
                  backgroundColor: colorAt(uncertain ? 'surface.sunken' : 'brand.route'),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text
                  testID="nav-arrow"
                  accessible={false}
                  allowFontScaling={false}
                  style={{
                    fontSize: 132,
                    lineHeight: 160,
                    fontWeight: '700',
                    color: colorAt(uncertain ? 'ink.500' : 'ink.inverse'),
                  }}
                >
                  {arrow}
                </Text>
              </View>
            ) : null}
            <AppText
              testID="nav-card-text"
              variant="tab-title"
              style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}
            >
              {cardScreen}
            </AppText>
          </View>
          {stepNow > 0 && steps.length > 1 ? (
            <View
              testID="nav-big-step"
              accessible
              accessibilityLabel={tSpeech('nav.big.step', { i: stepNow, n: steps.length })}
              style={{ alignItems: 'center', gap: space['2'] }}
            >
              <View
                aria-hidden
                style={{
                  width: '100%',
                  height: space['2'],
                  borderRadius: radius.pill,
                  backgroundColor: colorAt('surface.sunken'),
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    width: `${(stepNow / steps.length) * 100}%`,
                    height: '100%',
                    backgroundColor: colorAt('brand.route'),
                  }}
                />
              </View>
              <AppText variant="label" weight={700} tone="ink.600">
                {t('nav.big.step', { i: stepNow, n: steps.length })}
              </AppText>
            </View>
          ) : null}
          {rest ? (
            <View testID="nav-remaining" accessible accessibilityLabel={rest.speech}>
              <AppText
                variant="headline"
                tone="ink.600"
                style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}
              >
                {rest.screen}
              </AppText>
            </View>
          ) : null}
        </ScrollView>
        {voiceOn ? <VoiceButton testID="nav-voice-command" onCommand={onVoice} /> : null}
        <ButtonRow>
          <Button
            testID="nav-big-repeat"
            label={t('nav.big.repeat')}
            leadingIcon={(tone) => <Icon name="volume-high" size={20} tone={tone} />}
            onPress={repeatGuidance}
          />
          <Button
            testID="nav-end"
            label={t('nav.end')}
            leadingIcon={(tone) => <Icon name="stop-circle-outline" size={20} tone={tone} />}
            variant="secondary"
            onPress={confirmEnd}
          />
        </ButtonRow>
        {speechNotice}
        {endDialog}
      </SafeAreaView>
    );
  }

  const card = (
    <View
      ref={cardRef}
      testID="nav-card"
      accessible
      accessibilityRole="header"
      accessibilityLabel={cardSpeech}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['3'],
        backgroundColor: colorAt('surface.card'),
        borderColor: colorAt('line.card'),
        borderWidth: 1,
        borderRadius: radius.card,
        padding: space['3'],
        boxShadow: elevation['map-float'],
      }}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        style={{
          width: 56,
          height: 56,
          borderRadius: radius.control,
          backgroundColor: colorAt(arrow && !uncertain ? 'brand.route' : 'surface.sunken'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {arrow ? (
          <AppText
            testID="nav-arrow"
            variant="title"
            style={{ color: colorAt(uncertain ? 'ink.500' : 'ink.inverse') }}
          >
            {arrow}
          </AppText>
        ) : (
          <Icon
            name={waiting || uncertain ? 'crosshairs-question' : 'flag-checkered'}
            size={24}
            tone="ink.600"
          />
        )}
      </View>
      <AppText
        testID="nav-card-text"
        variant="sheet-title"
        style={{ flex: 1, minWidth: 0, fontVariant: ['tabular-nums'] }}
      >
        {cardScreen}
      </AppText>
    </View>
  );

  const mapView = (
    <MapSheetScreen
      testID="nav"
      title={t('nav.title')}
      backTo="/routes"
      onBack={confirmEnd}
      head={card}
      expandForScreenReader={false}
      map={(inset) => (
        <GuidanceMap
          points={routePoints}
          trackedMarker={trackedMarker}
          cameraPosition={view.cameraPosition}
          scene={scene}
          mode={cameraMode}
          recenterKey={recenterKey}
          onDragStart={handleMapDrag}
          headingEnabled={view.phase === 'active' && !view.practice}
          summary={t(partly ? 'nav.map.a11y_partly' : 'nav.map.a11y')}
          inset={inset}
        />
      )}
      top={
        view.banner || view.practice || cautionNotice ? (
          <>
            {view.practice ? <PracticeTag /> : null}
            {cautionNotice}
            {view.banner ? (
              <BannerBox
                banner={view.banner}
                accuracyM={view.position?.accuracyM ?? null}
                level={view.level}
              />
            ) : null}
          </>
        ) : undefined
      }
      sheetTitle={t('nav.sheet')}
      peek={
        <View
          testID={rest ? 'nav-remaining' : undefined}
          accessible={!!rest}
          accessibilityLabel={rest?.speech}
          accessibilityElementsHidden={!rest}
          importantForAccessibility={rest ? 'auto' : 'no-hide-descendants'}
          aria-hidden={!rest}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
        >
          {rest ? <Icon name="map-marker-distance" size={20} tone="brand.route-ink" /> : null}
          <AppText variant="headline" style={{ flex: 1, fontVariant: ['tabular-nums'] }}>
            {rest?.screen ?? '\u00a0'}
          </AppText>
        </View>
      }
      footer={
        <ButtonRow>
          <Button
            testID="nav-end"
            label={t('nav.end')}
            variant="secondary"
            leadingIcon={(tone) => <Icon name="stop-circle-outline" size={20} tone={tone} />}
            onPress={confirmEnd}
          />
          <Button
            testID="nav-map-mode"
            label={t(cameraMode === 'follow' ? 'nav.map.overview' : 'nav.map.follow')}
            leadingIcon={(tone) => (
              <Icon
                name={cameraMode === 'follow' ? 'map-outline' : 'crosshairs-gps'}
                size={20}
                tone={tone}
              />
            )}
            onPress={changeCameraMode}
            disabled={!route}
          />
        </ButtonRow>
      }
    >
      <RouteConditionLegend conditions={scene?.routeConditions} blocked={scene?.blocked} />
      {canEnableBackground && openLocationSettings ? (
        <Button
          testID="nav-background-settings"
          label={t('nav.background_settings')}
          variant="secondary"
          onPress={() =>
            void openLocationSettings().catch(() => announce(t('nav.background_denied')))
          }
        />
      ) : view.tracking === 'foreground' && !view.practice ? (
        <View accessible accessibilityLabel={tSpeech('nav.background_denied')}>
          <Tag testID="nav-background-denied" icon="cellphone-screenshot">
            {t('nav.background_denied')}
          </Tag>
        </View>
      ) : null}
      <View>
        <SwitchRow
          testID="nav-voice"
          label={t('nav.voice')}
          value={voice}
          onValueChange={(on) => navSession.setVoice(on)}
          description={t('nav.toggle_hint')}
        />
        <SwitchRow
          testID="nav-haptic"
          label={t('nav.haptic')}
          value={haptic}
          onValueChange={(on) => navSession.setHaptic(on)}
          description={t('nav.toggle_hint')}
        />
      </View>
      <Button
        testID="nav-listen-all"
        variant="secondary"
        label={t('nav.listen_all')}
        disabled={!view.route}
        onPress={() => setSpeechUnavailable(navSession.listenAll() === 'unavailable')}
      />
      {speechNotice}
      {voiceOn ? <VoiceButton testID="nav-voice-command" onCommand={onVoice} /> : null}
      <Button
        testID="nav-big-on"
        variant="secondary"
        label={t('nav.big.on')}
        onPress={() => setBigOverride(true)}
      />
      <Button
        testID="nav-dim-on"
        variant="secondary"
        label={t('nav.dim.on')}
        labelSuffix={tSpeech('nav.dim.on_detail')}
        onPress={() => setDim(true)}
      />
      <Button
        testID="nav-help-card"
        variant="secondary"
        label={t('card.help.open')}
        onPress={() =>
          openCard({
            kind: 'help',
            place: transitRoute
              ? routeSession.getState().transitWalk?.destination.name
              : tripStore.getState().destination?.name,
          })
        }
      />
    </MapSheetScreen>
  );
  return (
    <>
      {mapView}
      {endDialog}
    </>
  );
}
