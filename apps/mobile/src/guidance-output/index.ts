import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { settingsStore } from '../features/settings/index.ts';
import { announce, isScreenReaderEnabled } from '../platform/a11y.ts';
import { hapticsPort } from '../platform/haptics.ts';
import { speechPort } from '../platform/speech.ts';
import { createGuidanceOutput, type BannerState } from './output.ts';

export * from './events.ts';
export * from './output.ts';
export { createGuidanceQueue } from './queue.ts';

let screenReader = false;
let override: { voice?: boolean; haptic?: boolean } | null = null;

export function setGuidanceOverride(next: { voice?: boolean; haptic?: boolean } | null): void {
  override = next;
}

export const guidanceOutput = createGuidanceOutput(
  { speech: speechPort, haptics: hapticsPort, announcer: { announce } },
  {
    screenReaderOn: () => screenReader,
    prefs: () => {
      const a = settingsStore.getState().settings?.accessibility;
      return {
        voice: override?.voice ?? a?.voice ?? false,
        haptic: override?.haptic ?? a?.haptic ?? false,
      };
    },
    now: () => Date.now(),
  },
);

export const isScreenReaderOn = (): boolean => screenReader;

export function startGuidanceOutput(): () => void {
  let useInitialValue = true;
  const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (on: boolean) => {
    useInitialValue = false;
    screenReader = on;
  });
  void isScreenReaderEnabled().then((on) => {
    if (useInitialValue) screenReader = on;
  });
  void guidanceOutput.init();
  return () => {
    useInitialValue = false;
    sub.remove();
  };
}

export function useGuidanceBanner(): BannerState {
  return useSyncExternalStore(
    guidanceOutput.subscribe,
    guidanceOutput.getBanner,
    guidanceOutput.getBanner,
  );
}
