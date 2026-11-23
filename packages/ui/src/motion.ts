import { motion } from './tokens.ts';

export type MotionName = keyof typeof motion.duration;

export function motionDuration(name: MotionName, reduceMotion: boolean): number {
  return reduceMotion ? motion.duration.instant : motion.duration[name];
}

export type ColorScheme = 'light';

export function resolveColorScheme(_system: 'light' | 'dark' | null | undefined): ColorScheme {
  return 'light';
}
