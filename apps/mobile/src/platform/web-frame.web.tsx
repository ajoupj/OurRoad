import { colorAt, motion } from '@modu/ui';
import { useReduceMotion } from '@modu/ui/native';
import { usePathname } from 'expo-router';
import { useLayoutEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { FULL_WIDTH_PATHS, LANDING_WIDE_MIN } from '../features/landing/layout.ts';

export const WEB_FRAME_MAX_WIDTH = 480;

const TAB_ROOTS = new Set(['/map', '/bus', '/favorites', '/settings']);

export function WebFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const previousPath = useRef(path);
  const pane = useRef<ComponentRef<typeof View>>(null);
  const reduceMotion = useReduceMotion();
  const { width } = useWindowDimensions();
  const full = width >= LANDING_WIDE_MIN && FULL_WIDTH_PATHS.includes(path);

  useLayoutEffect(() => {
    const from = previousPath.current;
    previousPath.current = path;
    // Tab screens manage their own visibility. Keep the frame stable for their mounted maps.
    if (
      reduceMotion ||
      from === path ||
      from === '/' ||
      path === '/' ||
      (TAB_ROOTS.has(from) && TAB_ROOTS.has(path))
    ) {
      return undefined;
    }
    const element = pane.current as unknown as HTMLElement | null;
    const transition = element?.animate?.([{ opacity: 0.9 }, { opacity: 1 }], {
      duration: motion.duration.base,
      easing: motion.easing.standard,
    });
    return () => transition?.cancel();
  }, [path, reduceMotion]);

  return (
    <View style={{ flex: 1, backgroundColor: colorAt('surface.sunken') }}>
      <View
        ref={pane}
        testID={full ? 'web-frame-full' : 'web-frame'}
        style={{
          flex: 1,
          width: '100%',
          maxWidth: full ? undefined : WEB_FRAME_MAX_WIDTH,
          alignSelf: 'center',
          backgroundColor: colorAt('surface.bg'),
          borderLeftWidth: full ? 0 : 1,
          borderRightWidth: full ? 0 : 1,
          borderColor: colorAt('line.card'),
        }}
      >
        {children}
      </View>
    </View>
  );
}
