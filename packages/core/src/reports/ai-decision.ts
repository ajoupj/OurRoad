import type { ReportClassification } from '@modu/contracts';

export const AI_CONFIDENCE_MIN_DEFAULT = 0.7;

export type AiDecision = 'CLASSIFIED' | 'UNCERTAIN';

export function decideAiStatus(
  out: Pick<ReportClassification, 'confidence' | 'is_relevant'>,
  min: number = AI_CONFIDENCE_MIN_DEFAULT,
): AiDecision {
  if (!out.is_relevant) return 'UNCERTAIN';
  return Math.round(out.confidence * 10_000) >= Math.round(min * 10_000)
    ? 'CLASSIFIED'
    : 'UNCERTAIN';
}
