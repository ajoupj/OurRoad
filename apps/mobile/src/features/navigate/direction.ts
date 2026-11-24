import type { ManeuverType } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import type { EventText } from '../../guidance-output/index.ts';

export const CLOCK_OF: Partial<Record<ManeuverType, number>> = {
  SLIGHT_LEFT: 11,
  LEFT: 9,
  SHARP_LEFT: 8,
  SLIGHT_RIGHT: 1,
  RIGHT: 3,
  SHARP_RIGHT: 4,
};

export const clockFor = (maneuver: ManeuverType, on: boolean): number | null =>
  on ? (CLOCK_OF[maneuver] ?? null) : null;

export function maneuverText(
  maneuver: ManeuverType,
  instructionKey: string,
  m: number,
  clockOn: boolean,
): EventText {
  const h = clockFor(maneuver, clockOn);
  if (h !== null)
    return { screen: t('nav.clock', { m, h }), speech: tSpeech('nav.clock', { m, h }) };
  const key =
    maneuver === 'CROSSING' && m === 0 ? 'nav.crossing_here' : (instructionKey as CopyKey);
  return { screen: t(key, { m }), speech: tSpeech(key, { m }) };
}
