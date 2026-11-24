import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { guidanceOutput } from '../../guidance-output/index.ts';
import { Icon } from '../../ui/Icon.tsx';
import { getLiveBusCameraView } from '../vision/live-bus-camera.ts';
import { busRoutes, parseNativeBusPhotoResult } from '../vision/native-results.ts';
import { BUS_READ, createBusNumberMatcher, readConfirmedBusPhotoRoutes } from './bus-number.ts';
import { BusReaderHost, getBusPhotoReader, type BusPhotoReader } from './bus-photo-reader';

const READ_EVERY_MS = 1500;

export function busNumberCameraAvailable() {
  return getLiveBusCameraView() !== null || getBusPhotoReader() !== null;
}

function removeShot(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    /* 무시 */
  }
}

export function BusNumberCamera(props: {
  routeNo: string;
  arrivalMin: number | null;
  onClose: () => void;
}) {
  const [permission, requestPermission, checkPermission] = useCameraPermissions();
  const [LiveBusCameraView] = useState(getLiveBusCameraView);
  const camera = useRef<CameraView>(null);
  const requestedPermission = useRef(false);
  const routeNo = props.routeNo;
  const matcher = useMemo(() => createBusNumberMatcher(routeNo), [routeNo]);
  const arrival = useRef(props.arrivalMin);
  useEffect(() => {
    arrival.current = props.arrivalMin;
  }, [props.arrivalMin]);
  const announcedRoute = useRef<string | null>(null);
  const [matchedRoute, setMatchedRoute] = useState<string | null>(null);
  const [foreground, setForeground] = useState(
    () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  const [photoCameraReady, setPhotoCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<CopyKey | null>(null);
  const [defaultReader] = useState(getBusPhotoReader);
  const reader = useRef(defaultReader);
  const setReader = useCallback((nextReader: BusPhotoReader) => {
    reader.current = nextReader;
  }, []);

  const confirm = useCallback(
    (numbers: string[]) => {
      if (announcedRoute.current === routeNo || !matcher.feed(numbers, arrival.current)) return;
      announcedRoute.current = routeNo;
      setMatchedRoute(routeNo);
      const words = t('busnum.match', { route: routeNo });
      guidanceOutput.previewVoice({ screen: words, speech: words });
    },
    [matcher, routeNo],
  );

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      if (state === 'active') void checkPermission().catch(() => undefined);
      else {
        setPhotoCameraReady(false);
        matcher.feed([], null);
      }
    });
    return () => listener.remove();
  }, [checkPermission, matcher]);

  useEffect(() => {
    if (requestedPermission.current || !permission?.canAskAgain || permission.granted) return;
    requestedPermission.current = true;
    void requestPermission().catch(() => undefined);
  }, [permission, requestPermission]);

  const active = foreground && permission?.granted === true && cameraError === null;
  useEffect(() => {
    if (!active || LiveBusCameraView || !photoCameraReady) return;
    let alive = true;
    let busy = false;
    const tick = async () => {
      if (busy || !alive || !camera.current) return;
      busy = true;
      let uri: string | null = null;
      try {
        const shot = await camera.current.takePictureAsync({
          quality: 0.4,
          skipProcessing: true,
          shutterSound: false,
        });
        uri = shot?.uri ?? null;
        if (!uri || !alive) return;
        const r = reader.current;
        if (!r) return;
        const numbers = await readConfirmedBusPhotoRoutes(r, uri);
        if (!alive) return;
        confirm(numbers);
      } catch {
        if (alive) matcher.feed([], null);
      } finally {
        if (uri) removeShot(uri);
        busy = false;
      }
    };
    const id = setInterval(() => void tick(), READ_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(id);
      defaultReader?.dispose?.();
    };
  }, [active, LiveBusCameraView, photoCameraReady, confirm, matcher, defaultReader]);

  function cameraFailed(key: CopyKey) {
    matcher.feed([], null);
    setPhotoCameraReady(false);
    setCameraError(key);
  }

  const soon = props.arrivalMin !== null && props.arrivalMin <= BUS_READ.maxArrivalMin;
  const matched = matchedRoute === routeNo;
  return (
    <Modal visible animationType="slide" onRequestClose={props.onClose}>
      <View testID="busnum-camera" style={{ flex: 1, backgroundColor: colorAt('ink.900') }}>
        {BusReaderHost ? <BusReaderHost onReader={setReader} /> : null}
        {active ? (
          <View
            style={{ flex: 1 }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {LiveBusCameraView ? (
              <LiveBusCameraView
                active
                testID="busnum-preview"
                style={{ flex: 1 }}
                onCameraReady={() => setPhotoCameraReady(true)}
                onCameraError={({ nativeEvent: { code } }) =>
                  cameraFailed(
                    code.startsWith('E_CAMERA')
                      ? 'bus.recognize.camera_error'
                      : 'bus.recognize.live_error',
                  )
                }
                onBusResult={({ nativeEvent: { json } }) => {
                  let numbers: string[];
                  try {
                    numbers = busRoutes(parseNativeBusPhotoResult(json));
                  } catch {
                    cameraFailed('bus.recognize.live_error');
                    return;
                  }
                  confirm(numbers);
                }}
              />
            ) : (
              <CameraView
                ref={camera}
                testID="busnum-preview"
                style={{ flex: 1 }}
                facing="back"
                onCameraReady={() => setPhotoCameraReady(true)}
                onMountError={() => cameraFailed('bus.recognize.camera_error')}
              />
            )}
          </View>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <SafeAreaView
          edges={['top', 'bottom']}
          pointerEvents="box-none"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
        >
          <View style={{ padding: space['4'], gap: space['2'] }}>
            <View accessible accessibilityRole="header" accessibilityLabel={t('busnum.title')}>
              <AppText variant="headline" tone="ink.inverse">
                {t('busnum.title')}
              </AppText>
            </View>
            <AppText tone="ink.inverse">{t('busnum.aim')}</AppText>
            <AppText testID="busnum-note" variant="label" tone="ink.inverse">
              {t('busnum.note')}
            </AppText>
          </View>
          <View style={{ flex: 1 }} pointerEvents="none" />
          <View style={{ padding: space['4'], gap: space['3'] }}>
            {!permission?.granted ? (
              <>
                <AppText testID="busnum-denied" tone="ink.inverse" accessibilityRole="alert">
                  {t('busnum.no_permission')}
                </AppText>
                <Button
                  testID="busnum-settings"
                  label={t('report.open_settings')}
                  onPress={() => void Linking.openSettings()}
                />
              </>
            ) : cameraError ? (
              <>
                <AppText testID="busnum-error" tone="ink.inverse" accessibilityRole="alert">
                  {t(cameraError)}
                </AppText>
                <Button
                  testID="busnum-retry"
                  label={t('a11y.retry')}
                  onPress={() => setCameraError(null)}
                />
              </>
            ) : matched ? (
              <View
                testID="busnum-match"
                accessible
                accessibilityLiveRegion="polite"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space['2'],
                  padding: space['3'],
                  borderRadius: radius.card,
                  backgroundColor: colorAt('brand.teal-bg'),
                }}
              >
                <Icon name="bus-marker" size={28} tone="brand.teal" />
                <AppText weight={700} style={{ flex: 1 }}>
                  {t('busnum.match', { route: props.routeNo })}
                </AppText>
              </View>
            ) : !soon ? (
              <AppText testID="busnum-wait" tone="ink.inverse">
                {t('busnum.wait')}
              </AppText>
            ) : null}
            <Button
              testID="busnum-close"
              variant="secondary"
              label={t('busnum.close')}
              onPress={props.onClose}
            />
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
