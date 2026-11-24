import { t, tSpeech, type CopyKey } from '@modu/copy';
import { haptics } from '@modu/ui';

export type HapticId = keyof typeof haptics;

export type GuidanceEventType =
  | 'EVT-TURN-LEFT'
  | 'EVT-TURN-RIGHT'
  | 'EVT-CROSSING'
  | 'EVT-UNCERTAIN'
  | 'EVT-OFF-ROUTE'
  | 'EVT-ARRIVED'
  | 'EVT-BUS-APPROACH'
  | 'EVT-BUS-STALE'
  | 'EVT-ALIGHT-NEXT'
  | 'EVT-ALIGHT-NOW'
  | 'EVT-ALIGHT-LOST'
  | 'EVT-ALIGHT-PASSED'
  | 'EVT-ALIGHT-WRONG-WAY';

export type Priority = 0 | 1 | 2 | 3;

export interface EventOutput {
  copy: CopyKey;
  haptic: HapticId;
  hapticRepeat?: number;
  priority: Priority;
}

export const EVENT_OUTPUT: Record<GuidanceEventType, EventOutput> = {
  'EVT-TURN-LEFT': { copy: 'nav.turn_left', haptic: 'HAP-TURN-L', priority: 2 },
  'EVT-TURN-RIGHT': { copy: 'nav.turn_right', haptic: 'HAP-TURN-R', priority: 2 },
  'EVT-CROSSING': { copy: 'nav.crossing_ahead', haptic: 'HAP-CROSSING', priority: 2 },
  'EVT-UNCERTAIN': { copy: 'nav.uncertain', haptic: 'HAP-WARN', priority: 0 },
  'EVT-OFF-ROUTE': { copy: 'nav.off_route', haptic: 'HAP-WARN', priority: 1 },
  'EVT-ARRIVED': { copy: 'nav.arrived', haptic: 'HAP-DONE', priority: 1 },
  'EVT-BUS-APPROACH': { copy: 'bus.approach', haptic: 'HAP-BUS', priority: 1 },
  'EVT-BUS-STALE': { copy: 'bus.stale', haptic: 'HAP-WARN', priority: 3 },
  'EVT-ALIGHT-NEXT': { copy: 'bus.alight_next', haptic: 'HAP-ALIGHT', priority: 1 },
  'EVT-ALIGHT-NOW': { copy: 'bus.alight_now', haptic: 'HAP-ALIGHT', hapticRepeat: 2, priority: 0 },
  'EVT-ALIGHT-LOST': { copy: 'bus.ride.lost', haptic: 'HAP-WARN', priority: 1 },
  'EVT-ALIGHT-PASSED': { copy: 'bus.ride.passed', haptic: 'HAP-WARN', priority: 1 },
  'EVT-ALIGHT-WRONG-WAY': { copy: 'bus.ride.wrong_way', haptic: 'HAP-WARN', priority: 1 },
};

export interface GuidanceEvent {
  type: GuidanceEventType;
  seq?: number;
  distanceM?: number;
  final?: boolean;
  crossing?: boolean;
  clock?: number;
  route?: string;
  stop?: string;
  lowFloor?: boolean;
}

export interface EventText {
  screen: string;
  speech: string;
}

function copyKey(event: GuidanceEvent): CopyKey {
  if (event.type === 'EVT-UNCERTAIN' && event.crossing) return 'nav.uncertain_crossing';
  if (event.type === 'EVT-CROSSING' && event.distanceM === 0) return 'nav.crossing_here';
  if (event.type === 'EVT-BUS-APPROACH' && event.lowFloor) return 'bus.approach_low_floor';
  if ((event.type === 'EVT-TURN-LEFT' || event.type === 'EVT-TURN-RIGHT') && event.clock)
    return 'nav.clock';
  return EVENT_OUTPUT[event.type].copy;
}

export function eventText(event: GuidanceEvent): EventText {
  const key = copyKey(event);
  const params: Record<string, string | number> = {};
  if (event.distanceM !== undefined) params.m = Math.max(0, Math.round(event.distanceM));
  if (event.route !== undefined) params.route = event.route;
  if (event.stop !== undefined) params.stop = event.stop;
  if (event.clock !== undefined) params.h = event.clock;
  return { screen: t(key, params), speech: tSpeech(key, params) };
}

export function distanceBand(distanceM: number | undefined): string {
  if (distanceM === undefined) return '-';
  if (distanceM >= 80) return '80';
  if (distanceM >= 30) return '30';
  return 'final';
}

export const dedupeKey = (event: GuidanceEvent): string =>
  [
    event.type,
    event.seq ?? '-',
    distanceBand(event.distanceM),
    event.route ?? '',
    event.stop ?? '',
  ].join('|');

export const NEAR_STAGES = [50, 30, 10] as const;
export type NearStage = (typeof NEAR_STAGES)[number];
export const NEAR_HAPTIC: Record<NearStage, HapticId> = {
  50: 'HAP-NEAR-50',
  30: 'HAP-NEAR-30',
  10: 'HAP-NEAR-10',
};
export const NEAR_QUIET_MS = 1500;

export const UNVERIFIED_HAPTIC: { id: HapticId; repeat: number } = { id: 'HAP-WARN', repeat: 1 };

export function hapticDurationMs(id: HapticId, repeat: number = haptics[id].repeat): number {
  const once = (haptics[id].pattern as readonly number[]).reduce((a, b) => a + b, 0);
  return once * repeat + 200 * Math.max(0, repeat - 1);
}
