import { contrastColorProperty, HIGH_CONTRAST, setColorMode } from '@modu/ui';
import {
  ColorModeProvider,
  PRETENDARD_FONT_ASSETS,
  TextScaleProvider,
  useReduceMotion,
} from '@modu/ui/native';
import { FontDisplay, useFonts, type FontSource } from 'expo-font';
import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useLayoutEffect } from 'react';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAutoContrast } from '../src/features/device/useAutoContrast.ts';
import { displayOf, settingsStore, useSettings } from '../src/features/settings/index.ts';
import { favoritesStore } from '../src/features/search/stores.ts';
import { navSession } from '../src/features/navigate/session.ts';
import { startOutboxAutoSend } from '../src/features/report/auto-send.ts';
import { startGuidanceOutput } from '../src/guidance-output/index.ts';
import { stopNavTracking } from '../src/platform/location.ts';
import { setSpeechRate } from '../src/platform/speech.ts';
import { ensureFreshInstall } from '../src/platform/storage.ts';
import { installWebShims } from '../src/platform/web-shims.ts';
import { WebFrame } from '../src/platform/web-frame.tsx';
import { WebDialogHost } from '../src/ui/WebDialog.tsx';

void SplashScreen.preventAutoHideAsync();

const WEB = Platform.OS === 'web';
const FONT_SOURCES: Record<string, FontSource> = WEB
  ? Object.fromEntries(
      Object.entries(PRETENDARD_FONT_ASSETS).map(([name, uri]) => [
        name,
        { uri, display: FontDisplay.SWAP },
      ]),
    )
  : PRETENDARD_FONT_ASSETS;
installWebShims();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_SOURCES);
  const reduceMotion = useReduceMotion();
  const { status, settings } = useSettings();

  useEffect(() => {
    void (async () => {
      await ensureFreshInstall();
      await settingsStore.hydrate();
      await favoritesStore.hydrate();
    })();
  }, []);

  useEffect(() => startGuidanceOutput(), []);

  useEffect(() => {
    if (navSession.getState().phase === 'idle') void stopNavTracking();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void settingsStore.expireTodayNow();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => (status === 'ready' ? startOutboxAutoSend() : undefined), [status]);

  const ready = (WEB || fontsLoaded || fontError !== null) && status === 'ready';
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  const display = displayOf(settings);
  const sunny = useAutoContrast(display.auto_contrast === true);
  const mode = display.high_contrast || sunny ? 'high' : 'standard';
  setColorMode(mode, WEB);
  useLayoutEffect(() => {
    if (!WEB || typeof document === 'undefined' || mode !== 'high') return undefined;
    const palette = document.documentElement.style;
    for (const [path, value] of Object.entries(HIGH_CONTRAST)) {
      palette.setProperty(contrastColorProperty(path), value);
    }
    return () => {
      for (const path of Object.keys(HIGH_CONTRAST))
        palette.removeProperty(contrastColorProperty(path));
    };
  }, [mode]);
  setSpeechRate(display.speech_rate);

  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <TextScaleProvider value={settings?.accessibility.text_scale ?? 'DEFAULT'}>
        <ColorModeProvider value={mode}>
          <StatusBar style="dark" />
          <View key={WEB ? undefined : mode} style={{ flex: 1 }}>
            <WebFrame>
              <Stack
                screenOptions={{
                  headerShown: false,
                  ...(reduceMotion ? { animation: 'none' } : null),
                }}
              />
            </WebFrame>
            {WEB ? <WebDialogHost /> : null}
          </View>
        </ColorModeProvider>
      </TextScaleProvider>
    </SafeAreaProvider>
  );
}
