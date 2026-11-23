import type { RouteLevel } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';

export const DEFAULT_ROUTE_LEVEL: RouteLevel = 'BASIC';

export const ROUTE_LEVEL_ORDER: readonly RouteLevel[] = [
  'GENERAL',
  'BASIC',
  'INTERMEDIATE',
  'ADVANCED',
];

export function looserLevel(level: RouteLevel): RouteLevel | null {
  const i = ROUTE_LEVEL_ORDER.indexOf(level);
  return i > 0 ? ROUTE_LEVEL_ORDER[i - 1]! : null;
}

export const levelName = (level: RouteLevel): string => t(`route.level.${level}` as CopyKey);
