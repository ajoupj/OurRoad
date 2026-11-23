import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorLine } from '../../src/features/onboarding/Scaffold.tsx';
import { getLiveBusCameraView } from '../../src/features/vision/live-bus-camera.ts';
import { createLiveBusRouteTracker } from '../../src/features/vision/live-bus-routes.ts';
import {
  busRoutes,
  parseNativeBusPhotoResult,
  type NativeBusPhotoResult,
} from '../../src/features/vision/native-results.ts';
import {
  nativeVisionAvailable,
  recognizeBusPhoto,
  releaseNativeVision,
} from '../../src/features/vision/native.ts';
import { guidanceOutput } from '../../src/guidance-output/index.ts';
import { announce } from '../../src/platform/a11y.ts';
import { BackButton } from '../../src/ui/BackButton.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { ReadAloud } from '../../src/ui/ReadAloud.tsx';

function discardCapture(uri: string | null) {
  if (Platform.OS === 'web' || !uri?.startsWith('file://')) return;
  try {
    new File(uri).delete();
  } catch {
    // Expo stores camera captures in its temporary cache.
  }
}

function routeAnnouncement(routes: string[]) {
  return t('bus.recognize.result', { routes: routes.map((route) => `${route}번`).join(', ') });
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
  const camera = useRef<CameraView>(null);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const activeCamera = useRef(false);
  const openAfterResume = useRef<number | null>(null);
  const captureUri = useRef<string | null>(null);
  const speechKeys = useRef(new Set<string>());
  const liveSpeech = useRef<string | null>(null);
  const [LiveBusCameraView] = useState(getLiveBusCameraView);
  const [liveRouteTracker] = useState(createLiveBusRouteTracker);
  const [cameraSession, setCameraSession] = useState<number | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState<'permission' | 'capture' | 'recognition' | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<CopyKey | null>(null);
  const [recognition, setRecognition] = useState<NativeBusPhotoResult | null>(null);
  const [liveRoutes, setLiveRoutes] = useState<string[]>([]);
  const nativeAvailable = LiveBusCameraView !== null || nativeVisionAvailable();

  const stop = useCallback(() => {
    revision.current += 1;
    pending.current = false;
    activeCamera.current = false;
    openAfterResume.current = null;
    setCameraSession(null);
    setCameraReady(false);
    setBusy(null);
    setError(null);
    setRecognition(null);
    liveRouteTracker.reset();
    setLiveRoutes([]);
    if (liveSpeech.current) guidanceOutput.cancelInfo(liveSpeech.current);
    liveSpeech.current = null;
    for (const key of speechKeys.current) guidanceOutput.cancelInfo(key);
    speechKeys.current.clear();
    discardCapture(captureUri.current);
    captureUri.current = null;
    setPhoto(null);
    if (!LiveBusCameraView) void releaseNativeVision().catch(() => undefined);
  }, [LiveBusCameraView, liveRouteTracker]);

  const openCamera = useCallback((id: number) => {
    if (revision.current !== id) return;
    openAfterResume.current = null;
    discardCapture(captureUri.current);
    captureUri.current = null;
    setPhoto(null);
    setCameraReady(false);
    activeCamera.current = true;
    setCameraSession(id);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          void checkPermission().catch(() => undefined);
          if (openAfterResume.current !== null) openCamera(openAfterResume.current);
        } else if (activeCamera.current || captureUri.current) {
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
    if (pending.current) return;
    for (const key of speechKeys.current) guidanceOutput.cancelInfo(key);
    speechKeys.current.clear();
    const id = ++revision.current;
    pending.current = true;
    setBusy('permission');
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
        setBusy(null);
      }
    }
  }

  async function readPhoto(uri: string, id: number) {
    for (const key of speechKeys.current) guidanceOutput.cancelInfo(key);
    speechKeys.current.clear();
    setBusy('recognition');
    setError(null);
    speechKeys.current.add(`bus-reading:${id}`);
    guidanceOutput.say(`bus-reading:${id}`, {
      screen: t('bus.recognize.reading'),
      speech: t('bus.recognize.reading'),
    });
    try {
      const result = await recognizeBusPhoto(uri);
      if (revision.current !== id) return;
      setRecognition(result);
      const routes = busRoutes(result);
      const text = routes.length ? routeAnnouncement(routes) : t('bus.recognize.no_number');
      const key = `bus-result:${id}:${routes.join(',')}`;
      speechKeys.current.add(key);
      guidanceOutput.say(key, { screen: text, speech: text });
    } catch {
      if (revision.current !== id) return;
      setError('bus.recognize.recognition_error');
      const text = t('bus.recognize.recognition_error');
      speechKeys.current.add(`bus-error:${id}`);
      guidanceOutput.say(`bus-error:${id}`, { screen: text, speech: text });
    }
  }

  async function retryRecognition() {
    if (!photo || pending.current) return;
    const id = revision.current;
    pending.current = true;
    try {
      await readPhoto(photo, id);
    } finally {
      if (revision.current === id) {
        pending.current = false;
        setBusy(null);
      }
    }
  }

  async function capture() {
    if (pending.current || !cameraReady || !camera.current) return;
    const id = revision.current;
    pending.current = true;
    setBusy('capture');
    setError(null);
    try {
      const result = await camera.current.takePictureAsync({ quality: 0.9, exif: false });
      if (revision.current !== id) {
        discardCapture(result.uri);
        return;
      }
      activeCamera.current = false;
      captureUri.current = result.uri;
      setPhoto(result.uri);
      setCameraSession(null);
      setCameraReady(false);
      if (nativeAvailable) await readPhoto(result.uri, id);
      else announce(t('bus.recognize.photo_ready'));
    } catch {
      if (revision.current === id) setError('bus.recognize.capture_error');
    } finally {
      if (revision.current === id) {
        pending.current = false;
        setBusy(null);
      }
    }
  }

  function handleCameraReady() {
    if (revision.current !== cameraSession || cameraReady) return;
    setCameraReady(true);
    announce(t('bus.recognize.ready'));
  }

  function handleCameraError(copy: CopyKey) {
    if (revision.current !== cameraSession) return;
    stop();
    setError(copy);
  }

  function handleLiveFrame(json: string) {
    if (revision.current !== cameraSession) return;
    let frame: NativeBusPhotoResult;
    try {
      frame = parseNativeBusPhotoResult(json);
    } catch {
      handleCameraError('bus.recognize.live_error');
      return;
    }
    setRecognition(frame);
    const { added, visible } = liveRouteTracker.observe(busRoutes(frame), performance.now());
    setLiveRoutes(visible);
    if (added.length === 0) return;
    if (liveSpeech.current) guidanceOutput.cancelInfo(liveSpeech.current);
    liveSpeech.current = `bus-live:${cameraSession}:${added.join(',')}`;
    const text = routeAnnouncement(added);
    guidanceOutput.say(liveSpeech.current, { screen: text, speech: text });
  }

  const cameraOpen = cameraSession !== null;
  const web = Platform.OS === 'web';
  const settingsRequired =
    Platform.OS !== 'web' && permission?.canAskAgain === false && !permission.granted;
  const cameraStatus = cameraOpen ? t('bus.recognize.opening') : t('bus.recognize.off');
  const chrome = colorAt('camera.chrome');
  const routes = LiveBusCameraView ? liveRoutes : recognition ? busRoutes(recognition) : [];
  const resultText = routes.length
    ? routeAnnouncement(routes)
    : recognition && !LiveBusCameraView
      ? t('bus.recognize.no_number')
      : null;
  const nativeStatus = LiveBusCameraView
    ? cameraReady
      ? recognition
        ? 'bus.recognize.live_scanning'
        : 'bus.recognize.live_preparing'
      : 'bus.recognize.live_hint'
    : busy === 'recognition'
      ? 'bus.recognize.reading'
      : 'bus.recognize.native_hint';
  const captureAction = !LiveBusCameraView ? (
    <Button
      testID="bus-camera-capture"
      label={t(nativeAvailable ? 'bus.recognize.capture_read' : 'bus.recognize.capture')}
      disabled={!cameraReady}
      busy={busy === 'capture'}
      onPress={() => void capture()}
    />
  ) : null;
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
      testID={photo ? 'bus-camera-retake' : 'bus-camera-start'}
      label={t(photo ? 'bus.recognize.retake' : 'bus.recognize.start')}
      busy={busy === 'permission' || busy === 'recognition'}
      onPress={() => void start()}
    />
  );

  return (
    <View style={[styles.screen, { backgroundColor: chrome }]}>
      <StatusBar style="light" />
      <View testID="bus-recognize-view" style={StyleSheet.absoluteFill}>
        {photo ? (
          <Image
            testID="bus-camera-photo"
            accessible
            accessibilityLabel={t('bus.recognize.photo')}
            source={{ uri: photo }}
            resizeMode="cover"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {cameraOpen && LiveBusCameraView ? (
          <LiveBusCameraView
            key={cameraSession}
            active
            testID="bus-camera-preview"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}
            onCameraReady={handleCameraReady}
            onCameraError={({ nativeEvent: { code } }) => handleCameraError(liveCameraError(code))}
            onBusResult={({ nativeEvent: { json } }) => handleLiveFrame(json)}
          />
        ) : cameraOpen ? (
          <CameraView
            key={cameraSession}
            ref={camera}
            testID="bus-camera-preview"
            facing="back"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}
            onCameraReady={handleCameraReady}
            onMountError={() => handleCameraError('bus.recognize.camera_error')}
          />
        ) : null}
        {cameraOpen && LiveBusCameraView && recognition ? (
          <LiveBusDetections frame={recognition} />
        ) : null}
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
            {photo ? null : <AppText tone="camera.caption">{t('bus.recognize.guide')}</AppText>}
          </View>

          <View style={styles.previewSpace}>
            {web && error ? (
              <View
                style={[
                  styles.error,
                  styles.webError,
                  { backgroundColor: colorAt('status.danger-bg') },
                ]}
              >
                <ErrorLine text={t(error)} />
              </View>
            ) : photo || cameraReady ? null : (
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
            {!web && (error || settingsRequired) ? (
              <View style={[styles.error, { backgroundColor: colorAt('status.danger-bg') }]}>
                <ErrorLine text={t(error ?? 'bus.recognize.permission')} />
              </View>
            ) : null}
            {nativeAvailable ? (
              <>
                {LiveBusCameraView && resultText ? null : (
                  <AppText testID="bus-camera-native-status" variant="label" tone="camera.caption">
                    {t(nativeStatus)}
                  </AppText>
                )}
                {resultText ? (
                  <View testID="bus-camera-result" style={styles.result}>
                    <AppText variant={routes.length ? 'figure' : 'body'} tone="ink.inverse">
                      {resultText}
                    </AppText>
                    <ReadAloud
                      testID="bus-camera-read-aloud"
                      text={{ screen: resultText, speech: resultText }}
                    />
                  </View>
                ) : null}
              </>
            ) : (
              <AppText testID="bus-camera-unavailable" variant="label" tone="camera.caption">
                {t(
                  Platform.OS === 'android'
                    ? 'bus.recognize.native_unavailable'
                    : 'bus.recognize.unavailable',
                )}
              </AppText>
            )}
            {busy === 'recognition' ? (
              <Button
                testID="bus-camera-cancel"
                variant="secondary"
                label={t('bus.recognize.cancel')}
                onPress={stop}
              />
            ) : null}
            {photo && nativeAvailable && error === 'bus.recognize.recognition_error' ? (
              <Button
                testID="bus-camera-retry"
                label={t('bus.recognize.retry')}
                onPress={() => void retryRecognition()}
              />
            ) : null}
            {web ? (
              <>
                <View style={styles.secondaryCameraSlot}>
                  {cameraOpen && captureAction ? stopAction : null}
                </View>
                {cameraOpen ? (captureAction ?? stopAction) : startAction}
              </>
            ) : cameraOpen ? (
              <>
                {captureAction}
                {stopAction}
              </>
            ) : (
              startAction
            )}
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
  secondaryCameraSlot: { minHeight: size['primary-action'], justifyContent: 'flex-end' },
  error: { padding: space['3'], borderRadius: radius.inner },
  webError: { marginHorizontal: space['4'] },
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
