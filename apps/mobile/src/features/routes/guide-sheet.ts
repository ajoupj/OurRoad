import type { WalkRoute } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { distancePhrase } from './present.ts';

export interface GuideSheet {
  to: string;
  summary: { screen: string; speech: string };
  steps: { screen: string; speech: string }[];
}

export function guideSheet(route: WalkRoute, place: string): GuideSheet {
  const d = distancePhrase(route.distance_m);
  const min = Math.max(1, Math.round(route.duration_s / 60));
  const steps = route.maneuvers
    .filter((m) => m.type !== 'DEPART')
    .map((m) => {
      const key = m.instruction_key as CopyKey;
      const p = { m: Math.max(0, m.distance_from_prev_m) };
      return { screen: t(key, p), speech: tSpeech(key, p) };
    });
  return {
    to: t('sheet.to', { place }),
    summary: {
      screen: t('sheet.summary', { min, dist: d.screen }),
      speech: tSpeech('sheet.summary', { min, dist: d.speech }),
    },
    steps,
  };
}

export function guideSheetText(s: GuideSheet): string {
  return [
    s.to,
    s.summary.screen,
    ...s.steps.map((x, i) => t('sheet.step', { n: i + 1, text: x.screen })),
  ].join('\n');
}
