import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { CameraView } from 'expo-camera';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Linking, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { announce } from '../src/platform/a11y.ts';
import { useCameraPermission } from '../src/platform/camera-permission.ts';
import { Icon } from '../src/ui/Icon.tsx';

export const LEVELS = [1, 2, 3] as const;
export type Level = (typeof LEVELS)[number];
export const NATIVE_ZOOM: Record<Level, number> = { 1: 0, 2: 0.2, 3: 0.45 };
export const WEB_SCALE: Record<Level, number> = { 1: 1, 2: 2, 3: 3 };
export const CAN_INVERT = Platform.OS === 'web';

export default function Magnifier() {
  const { permission, requesting, request } = useCameraPermission();
  const camera = useRef<CameraView>(null);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const [level, setLevel] = useState<Level>(2);
  const [frozen, setFrozen] = useState(false);
  const [invert, setInvert] = useState(false);
  const [preview, setPreview] = useState<'loading' | 'ready' | 'failed'>('loading');
  const previewReady = preview === 'ready';
  const attachCamera = useCallback((view: CameraView | null) => {
    camera.current = view;
    if (view) {
      setPreview('loading');
      setFrozen(false);
    }
  }, []);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, [permission?.granted]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/map'));
  const toggleFreeze = async () => {
    const view = camera.current;
    if (!previewReady || !view) return;
    const next = !frozen;
    try {
      if (next) await view.pausePreview();
      else await view.resumePreview();
    } catch {
      return;
    }
    if (camera.current !== view) return;
    setFrozen(next);
    announce(t(next ? 'mag.frozen' : 'mag.resumed'));
  };

  const title = (
    <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={t('mag.title')}>
      <AppText variant="headline" tone="ink.inverse">
        {t('mag.title')}
      </AppText>
    </View>
  );

  if (!permission?.granted) {
    return (
      <SafeAreaView
        edges={['top', 'bottom']}
        style={{
          flex: 1,
          backgroundColor: colorAt('ink.900'),
          padding: space['5'],
          gap: space['4'],
          justifyContent: 'center',
        }}
      >
        {title}
        <AppText testID="mag-denied" tone="ink.inverse" accessibilityRole="alert">
          {t('mag.denied')}
        </AppText>
        {permission?.canAskAgain ? (
          <Button
            testID="mag-request-permission"
            label={t('perm.camera.retry')}
            busy={requesting}
            onPress={() => void request()}
          />
        ) : null}
        <Button
          testID="mag-settings"
          variant={permission?.canAskAgain ? 'secondary' : 'primary'}
          label={t('report.open_settings')}
          onPress={() => void Linking.openSettings()}
        />
        <Button testID="mag-close" variant="secondary" label={t('mag.close')} onPress={close} />
      </SafeAreaView>
    );
  }

  return (
    <View testID="magnifier" style={{ flex: 1, backgroundColor: colorAt('ink.900') }}>
      <View
        style={{ flex: 1, overflow: 'hidden' }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View
          style={[
            { flex: 1 },
            Platform.OS === 'web' ? { transform: [{ scale: WEB_SCALE[level] }] } : null,
            Platform.OS === 'web' && invert ? { filter: 'invert(1) contrast(1.2)' } : null,
          ]}
        >
          {preview === 'failed' ? null : (
            <CameraView
              ref={attachCamera}
              testID="mag-camera"
              style={{ flex: 1 }}
              facing="back"
              zoom={NATIVE_ZOOM[level]}
              onCameraReady={() => setPreview('ready')}
              onMountError={() => setPreview('failed')}
            />
          )}
        </View>
      </View>
      <SafeAreaView
        edges={['top', 'bottom']}
        pointerEvents="box-none"
        style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
      >
        <View
          style={{
            padding: space['4'],
            gap: space['1'],
            backgroundColor: colorAt('ink.900'),
          }}
        >
          {title}
          <AppText testID="mag-privacy" variant="label" tone="ink.inverse">
            {t('mag.privacy')}
          </AppText>
          {preview === 'failed' ? (
            <AppText testID="mag-camera-error" tone="ink.inverse" accessibilityRole="alert">
              {t('bus.recognize.camera_error')}
            </AppText>
          ) : !previewReady ? (
            <AppText tone="ink.inverse" accessibilityLiveRegion="polite">
              {t('report.camera.starting')}
            </AppText>
          ) : null}
        </View>
        <View style={{ flex: 1 }} pointerEvents="none" />
        <View
          style={{
            padding: space['4'],
            gap: space['3'],
            backgroundColor: colorAt('ink.900'),
          }}
        >
          <View
            testID="mag-levels"
            accessibilityRole="radiogroup"
            accessibilityLabel={t('mag.level.title')}
            style={{ flexDirection: 'row', gap: space['2'] }}
          >
            {LEVELS.map((l, i) => {
              const on = level === l;
              const name = t(`mag.level.${l}` as CopyKey);
              return (
                <Pressable
                  key={l}
                  testID={`mag-level-${l}`}
                  accessibilityRole="radio"
                  accessibilityLabel={`${t('mag.level.title')} ${name}, ${tSpeech('route.position', { n: LEVELS.length, i: i + 1 })}`}
                  accessibilityState={{ checked: on, disabled: !previewReady }}
                  aria-checked={on}
                  disabled={!previewReady}
                  onPress={() => setLevel(l)}
                  style={{
                    flex: 1,
                    minHeight: 56,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.pill,
                    borderWidth: 2,
                    borderColor: colorAt(on ? 'brand.teal-bg' : 'ink.500'),
                    backgroundColor: colorAt(on ? 'brand.teal-bg' : 'ink.900'),
                  }}
                >
                  <AppText weight={700} tone={on ? 'ink.900' : 'ink.inverse'}>
                    {name}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: 'row', gap: space['2'] }}>
            <Pressable
              testID="mag-freeze"
              accessibilityRole="button"
              accessibilityLabel={
                frozen ? t('mag.resume') : `${t('mag.freeze')}, ${t('mag.freeze.speech')}`
              }
              accessibilityState={{ disabled: !previewReady }}
              disabled={!previewReady}
              onPress={() => void toggleFreeze()}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 56,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: space['2'],
                borderRadius: radius.pill,
                backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
              })}
            >
              <Icon name={frozen ? 'play-circle-outline' : 'pause-circle-outline'} size={24} />
              <AppText weight={700}>{frozen ? t('mag.resume') : t('mag.freeze')}</AppText>
            </Pressable>
            {CAN_INVERT ? (
              <Pressable
                testID="mag-invert"
                accessibilityRole="switch"
                accessibilityLabel={`${t('mag.invert')}, ${t('mag.invert.speech')}`}
                accessibilityState={{ checked: invert, disabled: !previewReady }}
                aria-checked={invert}
                disabled={!previewReady}
                onPress={() => setInvert((v) => !v)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 56,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: space['2'],
                  borderRadius: radius.pill,
                  borderWidth: 2,
                  borderColor: colorAt(invert ? 'brand.teal-bg' : 'surface.card'),
                  backgroundColor: colorAt(
                    invert ? 'brand.teal-bg' : pressed ? 'surface.sunken' : 'surface.card',
                  ),
                })}
              >
                <Icon name="invert-colors" size={24} />
                <AppText weight={700}>{t('mag.invert')}</AppText>
              </Pressable>
            ) : null}
          </View>
          {preview === 'failed' ? (
            <Button
              testID="mag-camera-retry"
              label={t('a11y.retry')}
              onPress={() => setPreview('loading')}
            />
          ) : null}
          <Button testID="mag-close" variant="secondary" label={t('mag.close')} onPress={close} />
        </View>
      </SafeAreaView>
    </View>
  );
}
