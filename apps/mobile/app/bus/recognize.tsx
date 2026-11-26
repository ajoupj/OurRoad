import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorLine } from '../../src/features/onboarding/Scaffold.tsx';
import {
  busAutoReadEnabled,
  setBusAutoReadPreference,
  settingsStore,
  useSettings,
} from '../../src/features/settings/index.ts';
import { getLiveBusCameraView } from '../../src/features/vision/live-bus-camera.ts';
import { createLiveBusRouteTracker } from '../../src/features/vision/live-bus-routes.ts';
import {
  busRoutes,
  parseNativeBusPhotoResult,
  type NativeBusPhotoResult,
} from '../../src/features/vision/native-results.ts';
import { guidanceOutput, isScreenReaderOn } from '../../src/guidance-output/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { BackButton } from '../../src/ui/BackButton.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { SectionCard, ToggleRow } from '../../src/ui/ListRow.tsx';
import { ReadAloud } from '../../src/ui/ReadAloud.tsx';

const LIVE_PREVIEW_TIMEOUT_MS = 12_000;
const LIVE_RESULT_TIMEOUT_MS = 25_000;
const LIVE_AIM_HINT_DELAY_MS = 8_000;

function routeResult(routes: readonly string[]) {
  return {
    screen: t('bus.recognize.result', { routes: routes.map((route) => `${route}번`).join(', ') }),
    speech: routes.join(', '),
  };
}

function liveCameraError(code: string): CopyKey {
  if (code === 'E_CAMERA_PERMISSION') return 'bus.recognize.permission';
  if (code.startsWith('E_CAMERA')) return 'bus.recognize.camera_error';
  if (
    code.startsWith('E_MODEL') ||
    code === 'E_PACK' ||
    code === 'E_UNAVAILABLE' ||
    code === 'E_ROLE_UNAVAILABLE'
  ) {
    return 'bus.recognize.live_model_error';
  }
  return 'bus.recognize.live_error';
}

function LiveBusDetections({ frame }: { frame: NativeBusPhotoResult }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {frame.detections.map(({ box: [x, y, width, height] }, index) => {
        const left = Math.max(0, x / frame.width);
        const top = Math.max(0, y / frame.height);
        const right = Math.min(1, (x + width) / frame.width);
        const bottom = Math.min(1, (y + height) / frame.height);
        if (right <= left || bottom <= top) return null;
        return (
          <View
            key={index}
            style={[
              styles.detectionBox,
              {
                left: `${left * 100}%`,
                top: `${top * 100}%`,
                width: `${(right - left) * 100}%`,
                height: `${(bottom - top) * 100}%`,
                borderColor: colorAt('camera.caption'),
              },
            ]}
          />
        );
      })}
    </View>
  );
}

export default function BusNumberRecognition() {
  const [permission, requestPermission, checkPermission] = useCameraPermissions();
  const { settings, status: settingsStatus } = useSettings();
  const screenReader = useScreenReaderEnabled();
  const autoRead = busAutoReadEnabled(settings, screenReader ?? isScreenReaderOn());
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const activeCamera = useRef(false);
  const openAfterResume = useRef<number | null>(null);
  const liveSpeech = useRef<string | null>(null);
  const [LiveBusCameraView] = useState(getLiveBusCameraView);
  const [liveRouteTracker] = useState(createLiveBusRouteTracker);
  const [cameraSession, setCameraSession] = useState<number | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<CopyKey | null>(null);
  const [recognition, setRecognition] = useState<NativeBusPhotoResult | null>(null);
  const [liveRoutes, setLiveRoutes] = useState<string[]>([]);
  const [showAimHint, setShowAimHint] = useState(false);
  const canReadNumber = LiveBusCameraView !== null;

  const cancelAutomaticSpeech = useCallback(() => {
    const key = liveSpeech.current;
    liveSpeech.current = null;
    if (key) guidanceOutput.cancelInfo(key);
  }, []);

  useEffect(() => {
    if (!autoRead) cancelAutomaticSpeech();
  }, [autoRead, cancelAutomaticSpeech]);

  const stop = useCallback(() => {
    revision.current += 1;
    pending.current = false;
    activeCamera.current = false;
    openAfterResume.current = null;
    setCameraSession(null);
    setCameraReady(false);
    setRequesting(false);
    setError(null);
    setRecognition(null);
    setShowAimHint(false);
    liveRouteTracker.reset();
    setLiveRoutes([]);
    cancelAutomaticSpeech();
  }, [cancelAutomaticSpeech, liveRouteTracker]);

  const openCamera = useCallback((session: number) => {
    if (revision.current !== session) return;
    openAfterResume.current = null;
    setCameraReady(false);
    activeCamera.current = true;
    setCameraSession(session);
  }, []);

  const failCamera = useCallback(
    (session: number, copy: CopyKey) => {
      if (revision.current !== session) return;
      stop();
      setError(copy);
    },
    [stop],
  );

  const receivedLiveFrame = recognition !== null;
  const hasLiveRoutes = liveRoutes.length > 0;
  // Refresh the watchdog on every valid result, including frames without detections.
  useEffect(() => {
    if (cameraSession === null || (cameraReady && !canReadNumber)) return;
    const timeout = setTimeout(
      () =>
        failCamera(
          cameraSession,
          cameraReady ? 'bus.recognize.live_error' : 'bus.recognize.camera_error',
        ),
      cameraReady ? LIVE_RESULT_TIMEOUT_MS : LIVE_PREVIEW_TIMEOUT_MS,
    );
    return () => clearTimeout(timeout);
  }, [cameraSession, cameraReady, canReadNumber, failCamera, recognition]);

  useEffect(() => {
    if (
      cameraSession === null ||
      !cameraReady ||
      !receivedLiveFrame ||
      hasLiveRoutes ||
      showAimHint
    ) {
      return;
    }
    const timer = setTimeout(() => {
      if (revision.current !== cameraSession) return;
      setShowAimHint(true);
    }, LIVE_AIM_HINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [cameraSession, cameraReady, receivedLiveFrame, hasLiveRoutes, showAimHint]);

  useFocusEffect(
    useCallback(() => {
      if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          void checkPermission().catch(() => undefined);
          if (openAfterResume.current !== null) openCamera(openAfterResume.current);
        } else if (activeCamera.current) {
          stop();
        }
      });
      return () => {
        listener.remove();
        stop();
      };
    }, [checkPermission, openCamera, stop]),
  );

  async function start() {
    if (pending.current || openAfterResume.current !== null) return;
    cancelAutomaticSpeech();
    const id = ++revision.current;
    pending.current = true;
    setRequesting(true);
    setError(null);
    setRecognition(null);
    try {
      if (!permission?.granted) {
        const response = await requestPermission();
        if (revision.current !== id) return;
        if (!response.granted) {
          setError(
            Platform.OS === 'web' ? 'bus.recognize.web_permission' : 'bus.recognize.permission',
          );
          return;
        }
      }
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') {
        openAfterResume.current = id;
      } else {
        openCamera(id);
      }
    } catch {
      if (revision.current === id) setError('bus.recognize.camera_error');
    } finally {
      if (revision.current === id) {
        pending.current = false;
        setRequesting(false);
      }
    }
  }

  function handleCameraReady() {
    if (revision.current !== cameraSession || cameraReady) return;
    setCameraReady(true);
    if (!canReadNumber) announce(t('bus.recognize.preview_ready'));
  }

  function handleLiveFrame(json: string) {
    if (revision.current !== cameraSession) return;
    let frame: NativeBusPhotoResult;
    try {
      frame = parseNativeBusPhotoResult(json);
    } catch {
      failCamera(cameraSession, 'bus.recognize.live_error');
      return;
    }
    setRecognition(frame);
    const { added, visible } = liveRouteTracker.observe(busRoutes(frame), performance.now());
    setLiveRoutes(visible);
    if (added.length === 0) return;
    const saved = settingsStore.getState().settings;
    if (!busAutoReadEnabled(saved, isScreenReaderOn())) return;
    cancelAutomaticSpeech();
    const key = `bus-live:${cameraSession}:${added.join(',')}`;
    liveSpeech.current = key;
    const message = routeResult(added);
    if (saved?.bus_auto_read) guidanceOutput.say(key, message, undefined, { voice: true });
    else guidanceOutput.say(key, message);
  }

  const cameraOpen = cameraSession !== null;
  const settingsRequired =
    Platform.OS !== 'web' && permission?.canAskAgain === false && !permission.granted;
  const cameraStatus = cameraOpen ? t('bus.recognize.opening') : t('bus.recognize.off');
  const chrome = colorAt('camera.chrome');
  const result = hasLiveRoutes ? routeResult(liveRoutes) : null;
  const nativeStatus = !cameraReady
    ? 'bus.recognize.live_hint'
    : !recognition
      ? 'bus.recognize.live_preparing'
      : showAimHint
        ? 'bus.recognize.live_aim_hint'
        : 'bus.recognize.live_scanning';
  const stopAction = (
    <Button
      testID="bus-camera-stop"
      variant="secondary"
      label={t('bus.recognize.stop')}
      onPress={stop}
    />
  );
  const startAction = settingsRequired ? (
    <Button
      testID="bus-camera-settings"
      label={t('report.open_settings')}
      onPress={() => void Linking.openSettings().catch(() => setError('bus.recognize.permission'))}
    />
  ) : (
    <Button
      testID="bus-camera-start"
      label={t('bus.recognize.start')}
      busy={requesting}
      onPress={() => void start()}
    />
  );

  return (
    <View style={[styles.screen, { backgroundColor: chrome }]}>
      <StatusBar style="light" />
      <View testID="bus-recognize-view" style={StyleSheet.absoluteFill}>
        {cameraOpen && LiveBusCameraView ? (
          <LiveBusCameraView
            key={cameraSession}
            active
            testID="bus-camera-preview"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}
            onCameraReady={handleCameraReady}
            onCameraError={({ nativeEvent: { code } }) =>
              failCamera(cameraSession, liveCameraError(code))
            }
            onBusResult={({ nativeEvent: { json } }) => handleLiveFrame(json)}
          />
        ) : cameraOpen ? (
          <CameraView
            key={cameraSession}
            testID="bus-camera-preview"
            facing="back"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}
            onCameraReady={handleCameraReady}
            onMountError={() => failCamera(cameraSession, 'bus.recognize.camera_error')}
          />
        ) : null}
        {cameraOpen && recognition ? <LiveBusDetections frame={recognition} /> : null}
      </View>

      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.screen}>
        <ScrollView contentContainerStyle={styles.overlay} bounces={false}>
          <View style={[styles.header, { backgroundColor: chrome }]}>
            <View style={styles.heading}>
              <BackButton testID="screen-back" fallback="/(tabs)/bus" floating />
              <View
                ref={titleRef}
                accessible
                accessibilityRole="header"
                accessibilityLabel={t('bus.recognize.title')}
                style={styles.title}
              >
                <AppText variant="headline" tone="camera.caption">
                  {t('bus.recognize.title')}
                </AppText>
              </View>
            </View>
            {canReadNumber ? (
              <AppText tone="camera.caption">{t('bus.recognize.guide')}</AppText>
            ) : null}
          </View>

          <View style={styles.previewSpace}>
            {cameraReady ? null : (
              <>
                <Icon name="camera-outline" size={32} tone="camera.caption" />
                <AppText
                  variant="label"
                  tone="camera.caption"
                  accessibilityLiveRegion="polite"
                  style={styles.cameraStatus}
                >
                  {cameraStatus}
                </AppText>
              </>
            )}
          </View>

          <View style={[styles.footer, { backgroundColor: chrome }]}>
            {error || settingsRequired ? (
              <View style={[styles.error, { backgroundColor: colorAt('status.danger-bg') }]}>
                <ErrorLine text={t(error ?? 'bus.recognize.permission')} />
              </View>
            ) : null}
            {canReadNumber ? (
              <>
                {result ? null : (
                  <AppText testID="bus-camera-native-status" variant="label" tone="camera.caption">
                    {t(nativeStatus)}
                  </AppText>
                )}
                {result ? (
                  <View testID="bus-camera-result" style={styles.result}>
                    <AppText variant="figure" tone="ink.inverse">
                      {result.screen}
                    </AppText>
                    <ReadAloud
                      testID="bus-camera-read-aloud"
                      text={result}
                      beforeRead={cancelAutomaticSpeech}
                    />
                  </View>
                ) : null}
              </>
            ) : (
              <AppText testID="bus-camera-unavailable" variant="label" tone="camera.caption">
                {t('bus.recognize.unavailable')}
              </AppText>
            )}
            {canReadNumber && settingsStatus === 'ready' ? (
              <SectionCard>
                <ToggleRow
                  testID="bus-camera-auto-read"
                  icon="volume-high"
                  title={t('bus.recognize.auto_read')}
                  detail={t('bus.recognize.auto_read_detail')}
                  quiet
                  value={autoRead}
                  onChange={(enabled) => {
                    if (!enabled) cancelAutomaticSpeech();
                    void setBusAutoReadPreference(enabled).catch(() =>
                      announce(t('onb.save_failed')),
                    );
                  }}
                />
              </SectionCard>
            ) : null}
            {cameraOpen ? stopAction : startAction}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  overlay: { flexGrow: 1 },
  header: { padding: space['4'], gap: space['2'] },
  heading: { flexDirection: 'row', alignItems: 'center', gap: space['3'] },
  title: { flex: 1 },
  footer: { padding: space['4'], gap: space['2'] },
  error: { padding: space['3'], borderRadius: radius.inner },
  result: { gap: space['2'], paddingVertical: space['2'] },
  detectionBox: { position: 'absolute', borderWidth: 2 },
  previewSpace: {
    flexGrow: 1,
    minHeight: 144,
    paddingVertical: space['4'],
    alignItems: 'center',
    justifyContent: 'center',
    gap: space['3'],
  },
  cameraStatus: {
    marginHorizontal: space['4'],
    textAlign: 'center',
  },
});
