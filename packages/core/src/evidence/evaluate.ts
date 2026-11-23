import type { ConstraintKey, EvidenceAttribute, EvidenceStatus, RouteLevel } from '@modu/contracts';
import { isFresh, type EvidenceRow } from './freshness.ts';

export interface EvalPolicy {
  thresholds: {
    steep_slope_violation_abs_pct: number;
    kerb_violation_cm: number;
    width_violation_m: number;
  };
  require_verified_base: boolean;
  requireMeasuredWidth?: boolean;
  acceptedPublicSources: ReadonlySet<string>;
  validityDays?: number;
}

export type UnknownReason = 'NO_EVIDENCE' | 'EXPIRED' | 'NOT_ACCEPTED_SOURCE';

export interface AttributeVerdict {
  status: EvidenceStatus;
  reason?: UnknownReason;
}

export const CONSTRAINT_ATTRIBUTE: Record<ConstraintKey, EvidenceAttribute> = {
  AVOID_STAIRS: 'STAIRS',
  AVOID_STEEP_SLOPE: 'SLOPE',
  AVOID_KERB: 'KERB',
  AVOID_NARROW: 'WIDTH',
};

export function publicSourceKey(sourceRef: string): string | null {
  const m = /^data_source:([a-z][a-z0-9_]{1,40})(?::|$)/.exec(sourceRef);
  return m ? m[1]! : null;
}

export function isOkSource(e: EvidenceRow, policy: EvalPolicy): boolean {
  if (e.sourceType === 'FIELD_SURVEY' || e.sourceType === 'INSPECTION') return true;
  if (e.sourceType === 'PUBLIC_DATA') {
    const key = publicSourceKey(e.sourceRef);
    return key !== null && policy.acceptedPublicSources.has(key);
  }
  return false;
}

export function classify(e: EvidenceRow, policy: EvalPolicy): EvidenceStatus {
  if (e.valueNum === null || !Number.isFinite(e.valueNum)) {
    if (e.attribute === 'WIDTH' && policy.requireMeasuredWidth && e.status === 'CONFIRMED_OK')
      return 'UNKNOWN';
    return e.status;
  }
  const t = policy.thresholds;
  switch (e.attribute) {
    case 'SLOPE':
      return Math.abs(e.valueNum) > t.steep_slope_violation_abs_pct
        ? 'CONFIRMED_VIOLATION'
        : 'CONFIRMED_OK';
    case 'KERB':
      return e.valueNum > t.kerb_violation_cm ? 'CONFIRMED_VIOLATION' : 'CONFIRMED_OK';
    case 'WIDTH':
      return e.valueNum < t.width_violation_m ? 'CONFIRMED_VIOLATION' : 'CONFIRMED_OK';
    default:
      return e.status;
  }
}

export function evaluate(
  evidence: readonly EvidenceRow[],
  attribute: EvidenceAttribute,
  today: string,
  policy: EvalPolicy,
): AttributeVerdict {
  const forAttr = evidence.filter(
    (e) => e.attribute === attribute && e.sourceType !== 'SATELLITE_DERIVED',
  );
  if (forAttr.length === 0) return { status: 'UNKNOWN', reason: 'NO_EVIDENCE' };
  const fresh = forAttr.filter((e) => isFresh(e, today, policy.validityDays));
  if (fresh.length === 0) return { status: 'UNKNOWN', reason: 'EXPIRED' };
  const statuses = fresh.map((e) => ({ e, s: classify(e, policy) }));
  if (statuses.some((x) => x.s === 'CONFIRMED_VIOLATION')) return { status: 'CONFIRMED_VIOLATION' };
  if (statuses.some((x) => x.s === 'CONFIRMED_OK' && isOkSource(x.e, policy)))
    return { status: 'CONFIRMED_OK' };
  return {
    status: 'UNKNOWN',
    reason: statuses.some((x) => x.s === 'CONFIRMED_OK') ? 'NOT_ACCEPTED_SOURCE' : 'NO_EVIDENCE',
  };
}

export interface EdgeDecision {
  allowed: boolean;
  violation: boolean;
  unknownAttributes: EvidenceAttribute[];
  expired: boolean;
  verified: boolean;
  blocked: boolean;
  violatedConstraints: ConstraintKey[];
}

export function decideEdge(
  evidence: readonly EvidenceRow[],
  constraints: readonly ConstraintKey[],
  today: string,
  policy: EvalPolicy,
  level: RouteLevel = 'ADVANCED',
): EdgeDecision {
  const VIOLATION: EdgeDecision = {
    allowed: false,
    violation: true,
    unknownAttributes: [],
    expired: false,
    verified: false,
    blocked: true,
    violatedConstraints: [],
  };
  const unknown: EvidenceAttribute[] = [];
  let expired = false;
  const passable = evaluate(evidence, 'PASSABLE', today, policy);
  if (passable.status === 'CONFIRMED_VIOLATION') return VIOLATION;
  for (const attr of ['CONSTRUCTION', 'DISCONTINUITY'] as const) {
    if (evaluate(evidence, attr, today, policy).status === 'CONFIRMED_VIOLATION') return VIOLATION;
  }
  const violated: ConstraintKey[] = [];
  for (const c of new Set(constraints)) {
    const attr = CONSTRAINT_ATTRIBUTE[c];
    const v = evaluate(evidence, attr, today, policy);
    if (v.status === 'CONFIRMED_VIOLATION') violated.push(c);
    else if (v.status !== 'CONFIRMED_OK') {
      unknown.push(attr);
      if (v.reason === 'EXPIRED') expired = true;
    }
  }
  if (violated.length > 0) return { ...VIOLATION, blocked: false, violatedConstraints: violated };
  const constraintUnknown = unknown.length > 0;
  if (policy.require_verified_base && passable.status !== 'CONFIRMED_OK') {
    unknown.unshift('PASSABLE');
    if (passable.reason === 'EXPIRED') expired = true;
  }
  const verified = unknown.length === 0;
  const allowed =
    level === 'ADVANCED' ? verified : level === 'INTERMEDIATE' ? !constraintUnknown : true;
  return {
    allowed,
    violation: false,
    unknownAttributes: unknown,
    expired,
    verified,
    blocked: false,
    violatedConstraints: [],
  };
}

export function edgeAllowed(
  evidence: readonly EvidenceRow[],
  constraints: readonly ConstraintKey[],
  today: string,
  policy: EvalPolicy,
): boolean {
  return decideEdge(evidence, constraints, today, policy).allowed;
}

export function confirmedRows(
  evidence: readonly EvidenceRow[],
  attribute: EvidenceAttribute,
  today: string,
  policy: EvalPolicy,
): { row: EvidenceRow; status: EvidenceStatus }[] {
  return evidence
    .filter(
      (e) =>
        e.attribute === attribute &&
        e.sourceType !== 'SATELLITE_DERIVED' &&
        isFresh(e, today, policy.validityDays),
    )
    .map((row) => ({ row, status: classify(row, policy) }))
    .filter(
      (x) =>
        x.status === 'CONFIRMED_VIOLATION' ||
        (x.status === 'CONFIRMED_OK' && isOkSource(x.row, policy)),
    );
}

export function withWheelchairWidth<P extends EvalPolicy>(
  policy: P,
  constraints: readonly ConstraintKey[],
  widthM: number | undefined,
  marginM: number,
): P {
  if (widthM === undefined || !constraints.includes('AVOID_NARROW')) return policy;
  const needed = Math.round((widthM + marginM) * 100) / 100;
  if (!(needed > policy.thresholds.width_violation_m)) return policy;
  return {
    ...policy,
    thresholds: { ...policy.thresholds, width_violation_m: needed },
    requireMeasuredWidth: true,
  };
}
