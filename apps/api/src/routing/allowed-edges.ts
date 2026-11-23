import type { ConstraintKey, RouteLevel } from '@modu/contracts';
import { decideEdge, evaluate, type EdgeDecision } from '@modu/core';
import type { RoutingArea } from './area.sql.ts';
import type { RoutingPolicy } from './policy.ts';

export interface AreaDecisions {
  get(edgeId: number): EdgeDecision;
  isAllowed(edgeId: number): boolean;
  inDiagnosticGraph(edgeId: number): boolean;
  isPassableUnknown(edgeId: number): boolean;
  isViolation(edgeId: number): boolean;
  isVerified(edgeId: number): boolean;
  isBlocked(edgeId: number): boolean;
  conditionViolations(edgeId: number): readonly ConstraintKey[];
}

const MISSING: EdgeDecision = {
  allowed: false,
  violation: false,
  unknownAttributes: ['PASSABLE'],
  expired: false,
  verified: false,
  blocked: false,
  violatedConstraints: [],
};

export function decideArea(
  area: RoutingArea,
  constraints: readonly ConstraintKey[],
  today: string,
  policy: RoutingPolicy,
  level: RouteLevel = 'ADVANCED',
): AreaDecisions {
  const decisions = new Map<number, EdgeDecision>();
  const passableUnknown = new Set<number>();
  for (const id of area.edges.keys()) {
    const ev = area.evidence.get(id) ?? [];
    decisions.set(id, decideEdge(ev, constraints, today, policy.eval, level));
    if (evaluate(ev, 'PASSABLE', today, policy.eval).status === 'UNKNOWN') passableUnknown.add(id);
  }
  const get = (id: number) => decisions.get(id) ?? MISSING;
  return {
    get,
    isAllowed: (id) => get(id).allowed,
    inDiagnosticGraph: (id) => decisions.has(id) && !get(id).violation,
    isPassableUnknown: (id) => !decisions.has(id) || passableUnknown.has(id),
    isViolation: (id) => get(id).violation,
    isVerified: (id) => get(id).verified,
    isBlocked: (id) => !decisions.has(id) || get(id).blocked,
    conditionViolations: (id) => get(id).violatedConstraints,
  };
}

export function relaxedDecisions(base: AreaDecisions): AreaDecisions {
  return {
    ...base,
    isAllowed: (id) => !base.isBlocked(id),
    inDiagnosticGraph: (id) => !base.isBlocked(id),
  };
}
