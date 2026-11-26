import type { ConditionViolation, WalkRoute } from '@modu/contracts';
import { t } from '@modu/copy';
import { phrase } from '../routes/present.ts';

export function enteredUnverifiedSpan(
  spans: WalkRoute['unverified_spans'],
  alongM: number,
  done: Set<number>,
): number | null {
  let entered: number | null = null;
  spans.forEach((s, i) => {
    if (done.has(i) || alongM < s.start_m) return;
    done.add(i);
    if (alongM < s.end_m) entered = i;
  });
  return entered;
}

export const VIOLATION_LEADS_M = [50, 20] as const;

const CAUTION_RANGE_M = VIOLATION_LEADS_M[0];

export function currentCautionKinds(cautions: readonly ConditionViolation[], alongM: number) {
  return [
    ...new Set(
      cautions
        .filter(({ start_m, end_m }) => start_m <= alongM && alongM < end_m)
        .map(({ constraint }) => constraint),
    ),
  ];
}

export function nearbyCaution(
  cautions: readonly ConditionViolation[],
  alongM: number,
): ConditionViolation | undefined {
  return cautions.find((span) => span.end_m > alongM && span.start_m - alongM <= CAUTION_RANGE_M);
}

export function cautionText(caution: ConditionViolation, alongM: number) {
  const name = t(`cond.short.${caution.constraint}`);
  const distance = Math.ceil(caution.start_m - alongM);
  return distance > 0
    ? phrase('nav.violation_ahead', { m: distance, name })
    : phrase('nav.violation_here', { name });
}

export function violationAhead(
  violations: WalkRoute['condition_violations'],
  alongM: number,
  done: Set<string>,
): { index: number; leadM: number } | null {
  for (const [index, span] of violations.entries()) {
    const distance = span.start_m - alongM;
    if (span.end_m <= alongM || distance > CAUTION_RANGE_M) continue;
    const leadM =
      distance <= 0 ? 0 : distance <= VIOLATION_LEADS_M[1] ? VIOLATION_LEADS_M[1] : CAUTION_RANGE_M;
    const key = `${index}|${leadM}`;
    if (done.has(key)) continue;
    done.add(key);
    if (leadM === 0 && VIOLATION_LEADS_M.some((lead) => done.has(`${index}|${lead}`))) continue;
    for (const lead of VIOLATION_LEADS_M) {
      if (lead >= leadM) done.add(`${index}|${lead}`);
    }
    return { index, leadM };
  }
  return null;
}
