import type { RouteLevel } from '@modu/contracts';

export const DEFAULT_ROUTE_LEVEL: RouteLevel = 'ADVANCED';

export const ROUTE_LEVEL_UNVERIFIED_WEIGHT: Record<RouteLevel, number> = {
  GENERAL: 1,
  BASIC: 1.5,
  INTERMEDIATE: 3,
  ADVANCED: 1,
};

export const ROUTE_LEVEL_DETOUR_CAP = 0.3;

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
