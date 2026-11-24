import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, useWindowDimensions } from 'react-native';
import { motionDuration, type MotionName } from '../motion.ts';
import { isLargeLayout, layoutScale, type TextScaleName } from '../text-scale.ts';
import { colorAt, colorMode, type ColorMode } from '../tokens.ts';

const TextScaleContext = createContext<TextScaleName>('DEFAULT');
const ColorModeContext = createContext<ColorMode | null>(null);

export const ColorModeProvider = ColorModeContext.Provider;
export const useColorMode = (): ColorMode => useContext(ColorModeContext) ?? colorMode();

export function useColorAt(): (path: string) => string {
  const mode = useColorMode();
  return useCallback((path) => colorAt(path, Platform.OS === 'web' ? undefined : mode), [mode]);
}

export function TextScaleProvider({
  value,
  children,
}: {
  value: TextScaleName;
  children: ReactNode;
}) {
  return <TextScaleContext.Provider value={value}>{children}</TextScaleContext.Provider>;
}

export const useTextScale = (): TextScaleName => useContext(TextScaleContext);

export function useLayoutScale(): number {
  const { fontScale } = useWindowDimensions();
  return layoutScale(useTextScale(), fontScale);
}

export function useIsLargeLayout(): boolean {
  const { fontScale } = useWindowDimensions();
  return isLargeLayout(useTextScale(), fontScale);
}

export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(() => {
    const web = globalThis as { matchMedia?(query: string): { matches: boolean } };
    return (
      Platform.OS === 'web' &&
      (web.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
    );
  });
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (v) => alive && setReduce(v),
      () => undefined,
    );
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

export function useMotionDuration(name: MotionName): number {
  return motionDuration(name, useReduceMotion());
}
