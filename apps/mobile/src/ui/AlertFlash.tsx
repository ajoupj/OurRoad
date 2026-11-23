import { colorAt } from '@modu/ui';
import { useReduceMotion } from '@modu/ui/native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, StyleSheet } from 'react-native';

export const FLASH_COUNT = 3;
export const FLASH_MS = 500;
export const FLASH_OPACITY = 0.35;

export const flashSteps = (): { to: number; ms: number }[] =>
  Array.from({ length: FLASH_COUNT }, () => [
    { to: FLASH_OPACITY, ms: FLASH_MS / 2 },
    { to: 0, ms: FLASH_MS / 2 },
  ]).flat();

export function AlertFlash({ active, testID }: { active: boolean; testID?: string }) {
  const reduced = useReduceMotion();
  return active && !reduced ? <FlashBurst testID={testID} /> : null;
}

function FlashBurst({ testID }: { testID?: string }) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [done, setDone] = useState(false);

  useEffect(() => {
    let mounted = true;
    const animation = Animated.sequence(
      flashSteps().map((step) =>
        Animated.timing(opacity, {
          toValue: step.to,
          duration: step.ms,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ),
    );
    const start = () => {
      if (!mounted) return;
      animation.start(({ finished }) => {
        if (mounted && finished) setDone(true);
      });
    };
    if (Platform.OS === 'web') start();
    else void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => !reduce && start(), start);
    return () => {
      mounted = false;
      animation.stop();
    };
  }, [opacity]);

  if (done) return null;
  return (
    <Animated.View
      testID={testID}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      style={[StyleSheet.absoluteFill, { backgroundColor: colorAt('brand.coral'), opacity }]}
    />
  );
}
