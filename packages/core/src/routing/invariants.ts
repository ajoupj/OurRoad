import type { ConstraintKey, RouteLevel, RouteStatus } from '@modu/contracts';

export interface RouteUnderCheck {
  status: RouteStatus;
  edgeIds: readonly number[];
  unknownSegments: readonly unknown[];
  reportedViolationEdgeIds?: readonly number[];
  hasConnector?: boolean;
}

export interface InvariantInput {
  constraints: readonly ConstraintKey[];
  requireVerifiedBase: boolean;
  level?: RouteLevel;
  isViolation?: (edgeId: number) => boolean;
  isVerified?: (edgeId: number) => boolean;
  routes: readonly RouteUnderCheck[];
  noRouteCarries?: { geometry: boolean; distance: boolean; duration: boolean };
  isAllowed: (edgeId: number) => boolean;
  isPassableUnknown: (edgeId: number) => boolean;
  conditionsRelaxed?: boolean;
  isBlocked?: (edgeId: number) => boolean;
  isConditionViolation?: (edgeId: number) => boolean;
}

export type InvariantId = '①' | '②' | '③' | '④' | '⑤' | '⑥' | '⑦';

export function checkRouteInvariants(input: InvariantInput): InvariantId[] {
  const broken = new Set<InvariantId>();
  const level = input.level ?? 'ADVANCED';
  const base: RouteStatus = input.constraints.length > 0 ? 'CONDITIONS_MET' : 'NOT_EVALUATED';
  const isVerified = input.isVerified ?? (() => true);
  const relaxed = input.conditionsRelaxed === true;
  const isConditionViolation = input.isConditionViolation ?? (() => false);
  for (const r of input.routes) {
    if (r.edgeIds.length === 0 || r.edgeIds.some((id) => !input.isAllowed(id))) broken.add('①');
    const allVerified = !r.hasConnector && r.edgeIds.every((id) => isVerified(id));
    const violating = relaxed ? r.edgeIds.filter((id) => isConditionViolation(id)) : [];
    const expected: RouteStatus =
      violating.length > 0 ? 'CONDITIONS_NOT_MET' : allVerified ? base : 'PARTLY_UNVERIFIED';
    if (
      r.status !== expected ||
      (level === 'ADVANCED' && (r.status === 'PARTLY_UNVERIFIED' || r.hasConnector === true))
    )
      broken.add('②');
    if (relaxed && r.reportedViolationEdgeIds) {
      const reported = new Set(r.reportedViolationEdgeIds);
      if (violating.some((id) => !reported.has(id))) broken.add('⑦');
    }
    if (r.unknownSegments.length > 0) broken.add('③');
    if (
      level === 'ADVANCED' &&
      input.requireVerifiedBase &&
      r.edgeIds.some((id) => input.isPassableUnknown(id))
    )
      broken.add('⑤');
    if (relaxed) {
      if (!input.isBlocked || r.edgeIds.some((id) => input.isBlocked!(id))) broken.add('⑥');
    } else if (input.isViolation && r.edgeIds.some((id) => input.isViolation!(id))) broken.add('⑥');
  }
  if (input.routes.length === 0 && input.noRouteCarries) {
    const c = input.noRouteCarries;
    if (c.geometry || c.distance || c.duration) broken.add('④');
  }
  return [...broken].sort();
}

export class RouteInvariantError extends Error {
  readonly broken: InvariantId[];
  constructor(broken: InvariantId[]) {
    super(`route invariant violated: ${broken.join(',')}`);
    this.name = 'RouteInvariantError';
    this.broken = broken;
  }
}

export function assertRouteInvariants(input: InvariantInput): void {
  const broken = checkRouteInvariants(input);
  if (broken.length) throw new RouteInvariantError(broken);
}
