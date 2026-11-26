import type {
  ConstraintKey,
  NoRouteReason,
  RouteLevel,
  RouteStatus,
  UnverifiedSummary,
  WalkRouteRequest,
} from '@modu/contracts';
import {
  assertRouteInvariants,
  DEFAULT_ROUTE_LEVEL,
  koreaToday,
  ROUTE_LEVEL_DETOUR_CAP,
  ROUTE_LEVEL_UNVERIFIED_WEIGHT,
  WHEELCHAIR_WIDTH_MARGIN_M,
  withWheelchairWidth,
} from '@modu/core';
import type { Pool } from '@modu/db';
import { shortestPath } from '@modu/nav-core';
import { decideArea, relaxedDecisions, type AreaDecisions } from './allowed-edges.ts';
import { loadRoutingArea, type AreaEdge, type Queryable, type RoutingArea } from './area.sql.ts';
import {
  buildSearchGraph,
  kCandidates,
  MAX_OVERLAP,
  overlapRatio,
  toCandidate,
  ORIGIN_VERTEX,
  DESTINATION_VERTEX,
  type Candidate,
  type PathFinder,
  type RouteSegment,
  type Snap,
} from './candidates.sql.ts';
import { diagnoseNoRoute } from './diagnose.ts';
import { chooseSnaps } from './snaps.ts';
import { createRoutingPolicyCache, type RoutingPolicy, type RoutingPolicyCache } from './policy.ts';

const memoryFinder: PathFinder = async (edges, from, to) => shortestPath(edges, from, to);

export interface PlannedRoute {
  status: RouteStatus;
  edgeIds: number[];
  segments: RouteSegment[];
  distanceM: number;
  crossingCount: number;
  unknownSegments: [];
}

export interface LevelFallback {
  level: RouteLevel;
  reason: NoRouteReason;
}

export interface WalkPlan {
  policyVersion: string;
  requestedLevel: RouteLevel;
  level: RouteLevel;
  fallback: LevelFallback[];
  conditionsRelaxed: boolean;
  handoff: boolean;
  connect: { origin: boolean; destination: boolean };
  today: string;
  constraints: ConstraintKey[];
  routes: PlannedRoute[];
  noRouteReason: NoRouteReason | null;
  unverifiedSummary: UnverifiedSummary | null;
}

export interface PlanOnAreaInput {
  area: RoutingArea;
  constraints: readonly ConstraintKey[];
  maxAlternatives: number;
  today: string;
  policy: RoutingPolicy;
  finder: PathFinder;
  level?: RouteLevel;
}

type PlanBase = Omit<WalkPlan, 'routes' | 'noRouteReason' | 'unverifiedSummary'>;

const NO_CONNECT = { origin: false, destination: false } as const;

export function planBase(
  policyVersion: string,
  level: RouteLevel,
  today: string,
  constraints: ConstraintKey[],
): PlanBase {
  return {
    policyVersion,
    requestedLevel: level,
    level,
    fallback: [],
    conditionsRelaxed: false,
    handoff: false,
    connect: { ...NO_CONNECT },
    today,
    constraints,
  };
}

const noRoute = (
  base: PlanBase,
  reason: NoRouteReason,
  summary: UnverifiedSummary | null = null,
): WalkPlan => ({ ...base, routes: [], noRouteReason: reason, unverifiedSummary: summary });

export const RELAXED_VIOLATION_WEIGHT = 5;

export const LEVEL_LADDER: Record<RouteLevel, readonly RouteLevel[]> = {
  ADVANCED: ['ADVANCED', 'INTERMEDIATE', 'BASIC'],
  INTERMEDIATE: ['INTERMEDIATE', 'BASIC'],
  BASIC: ['BASIC'],
  GENERAL: ['GENERAL'],
};

export async function planOnArea(input: PlanOnAreaInput): Promise<WalkPlan> {
  return (await planOnAreaDetailed(input)).plan;
}

async function searchCandidates(
  input: PlanOnAreaInput,
  allowedEdges: AreaEdge[],
  origin: Snap,
  destination: Snap,
  weight: (edgeId: number) => number,
  weighted: boolean,
): Promise<Candidate[]> {
  const graph = buildSearchGraph(allowedEdges, origin, destination, weight);
  const candidates = await kCandidates(input.finder, graph, input.maxAlternatives);
  if (weighted && candidates.length > 0) {
    const plain = buildSearchGraph(allowedEdges, origin, destination);
    const path = await input.finder(plain.edges, ORIGIN_VERTEX, DESTINATION_VERTEX);
    const shortest = path ? toCandidate(path, plain.parts) : null;
    if (
      shortest &&
      shortest.edgeIds.length > 0 &&
      candidates[0]!.distanceM > shortest.distanceM * (1 + ROUTE_LEVEL_DETOUR_CAP) &&
      candidates.every((c) => overlapRatio(c, shortest) < MAX_OVERLAP)
    ) {
      if (candidates.length < input.maxAlternatives) candidates.push(shortest);
      else if (input.maxAlternatives >= 2) candidates[candidates.length - 1] = shortest;
    }
  }
  return candidates;
}

export async function planOnAreaDetailed(
  input: PlanOnAreaInput,
): Promise<{ plan: WalkPlan; decisions: AreaDecisions }> {
  const constraints = [...new Set(input.constraints)];
  const level = input.level ?? DEFAULT_ROUTE_LEVEL;
  const base = planBase(input.policy.version, level, input.today, constraints);
  const decisions = decideArea(input.area, constraints, input.today, input.policy, level);

  const allowed = (id: number) => decisions.isAllowed(id);
  const allowConnect = level !== 'ADVANCED';
  const pick = chooseSnaps(input.area, allowed, allowConnect);
  const verifiedStatus: RouteStatus = constraints.length > 0 ? 'CONDITIONS_MET' : 'NOT_EVALUATED';
  const connect = pick.kind === 'OK' ? pick.choice.connect : NO_CONNECT;
  const connected = connect.origin || connect.destination;
  const statusOf = (c: Candidate): RouteStatus =>
    !connected && c.edgeIds.every((id) => decisions.isVerified(id))
      ? verifiedStatus
      : 'PARTLY_UNVERIFIED';

  let routes: PlannedRoute[] = [];
  if (pick.kind === 'OK') {
    const allowedEdges = [...input.area.edges.values()].filter((e) => allowed(e.id));
    const w = ROUTE_LEVEL_UNVERIFIED_WEIGHT[level];
    const candidates = await searchCandidates(
      input,
      allowedEdges,
      pick.choice.origin,
      pick.choice.destination,
      (id) => (decisions.isVerified(id) ? 1 : w),
      w > 1,
    );
    routes = candidates.map((c) => ({ status: statusOf(c), ...c, unknownSegments: [] }));
  }

  let plan: WalkPlan;
  if (routes.length > 0) {
    plan = {
      ...base,
      connect: { ...connect },
      routes,
      noRouteReason: null,
      unverifiedSummary: null,
    };
  } else if (pick.kind === 'NO_END' && pick.nearOnly && !allowConnect) {
    plan = noRoute(base, 'NO_NETWORK');
  } else if (pick.kind === 'OK' && !pick.choice.rawConnected) {
    plan = noRoute(base, 'NO_NETWORK');
  } else {
    const d = await diagnoseNoRoute(input.finder, input.area, decisions, allowConnect);
    plan =
      d.reason === 'ONLY_UNVERIFIED' ? noRoute(base, d.reason, d.summary) : noRoute(base, d.reason);
  }

  assertRouteInvariants({
    constraints,
    requireVerifiedBase: input.policy.requireVerifiedBase,
    level,
    isViolation: (id) => decisions.isViolation(id),
    isVerified: (id) => decisions.isVerified(id),
    routes: plan.routes.map((r) => ({ ...r, hasConnector: connected })),
    noRouteCarries: { geometry: false, distance: false, duration: false },
    isAllowed: allowed,
    isPassableUnknown: (id) => decisions.isPassableUnknown(id),
  });
  return { plan, decisions };
}

export async function planRelaxed(
  input: PlanOnAreaInput & { level: RouteLevel },
): Promise<{ plan: WalkPlan; decisions: AreaDecisions }> {
  const constraints = [...new Set(input.constraints)];
  const base = planBase(input.policy.version, input.level, input.today, constraints);
  const strict = decideArea(input.area, constraints, input.today, input.policy, 'GENERAL');
  const decisions = relaxedDecisions(strict);
  const usable = (id: number) => decisions.isAllowed(id);
  const violating = (id: number) => decisions.conditionViolations(id).length > 0;
  const pick = chooseSnaps(input.area, usable, true);
  const verifiedStatus: RouteStatus = constraints.length > 0 ? 'CONDITIONS_MET' : 'NOT_EVALUATED';

  let routes: PlannedRoute[] = [];
  const connect = pick.kind === 'OK' ? pick.choice.connect : NO_CONNECT;
  const connected = connect.origin || connect.destination;
  if (pick.kind === 'OK') {
    const allowedEdges = [...input.area.edges.values()].filter((e) => usable(e.id));
    const candidates = await searchCandidates(
      input,
      allowedEdges,
      pick.choice.origin,
      pick.choice.destination,
      (id) => (violating(id) ? RELAXED_VIOLATION_WEIGHT : 1),
      false,
    );
    routes = candidates.map((c) => ({
      status: c.edgeIds.some(violating)
        ? ('CONDITIONS_NOT_MET' as const)
        : !connected && c.edgeIds.every((id) => decisions.isVerified(id))
          ? verifiedStatus
          : ('PARTLY_UNVERIFIED' as const),
      ...c,
      unknownSegments: [],
    }));
  }
  const plan: WalkPlan =
    routes.length > 0
      ? {
          ...base,
          conditionsRelaxed: true,
          connect: { ...connect },
          routes,
          noRouteReason: null,
          unverifiedSummary: null,
        }
      : noRoute(base, 'ALL_CANDIDATES_VIOLATE');
  assertRouteInvariants({
    constraints,
    requireVerifiedBase: input.policy.requireVerifiedBase,
    level: input.level,
    conditionsRelaxed: true,
    isBlocked: (id) => decisions.isBlocked(id),
    isConditionViolation: violating,
    isViolation: (id) => strict.isViolation(id),
    isVerified: (id) => decisions.isVerified(id),
    routes: plan.routes.map((r) => ({ ...r, hasConnector: connected })),
    noRouteCarries: { geometry: false, distance: false, duration: false },
    isAllowed: usable,
    isPassableUnknown: (id) => decisions.isPassableUnknown(id),
  });
  return { plan, decisions };
}

export async function planLadder(
  input: PlanOnAreaInput & { relax?: boolean },
): Promise<{ plan: WalkPlan; decisions: AreaDecisions }> {
  const requested = input.level ?? DEFAULT_ROUTE_LEVEL;
  const fallback: LevelFallback[] = [];
  let last: { plan: WalkPlan; decisions: AreaDecisions } | null = null;
  for (const level of LEVEL_LADDER[requested]) {
    if (last) fallback.push({ level: last.plan.level, reason: last.plan.noRouteReason! });
    const r = await planOnAreaDetailed({ ...input, level });
    if (r.plan.routes.length > 0) {
      return {
        plan: { ...r.plan, requestedLevel: requested, fallback: [...fallback] },
        decisions: r.decisions,
      };
    }
    last = r;
  }
  const lowest = last!;
  if (input.relax !== false) {
    const relaxed = await planRelaxed({ ...input, level: lowest.plan.level });
    if (relaxed.plan.routes.length > 0) {
      return {
        plan: {
          ...relaxed.plan,
          requestedLevel: requested,
          fallback: [...fallback, { level: lowest.plan.level, reason: lowest.plan.noRouteReason! }],
        },
        decisions: relaxed.decisions,
      };
    }
  }
  return {
    plan: { ...lowest.plan, requestedLevel: requested, fallback, handoff: true },
    decisions: lowest.decisions,
  };
}

export const ROUTE_TIMEOUT_MS = 3_000;

export class RouteTimeoutError extends Error {
  constructor() {
    super('route computation timed out');
    this.name = 'RouteTimeoutError';
  }
}

export interface WalkPlannerDeps {
  pool: Pool;
  now?: () => Date;
  policy?: RoutingPolicyCache;
  timeoutMs?: number;
  finder?: PathFinder;
  ladder?: boolean;
}

type PlanRequest = Pick<
  WalkRouteRequest,
  'origin' | 'destination' | 'constraints' | 'max_alternatives'
> &
  Partial<Pick<WalkRouteRequest, 'min_width_m' | 'level'>>;

export function requestPolicy(policy: RoutingPolicy, req: PlanRequest): RoutingPolicy {
  const evalPolicy = withWheelchairWidth(
    policy.eval,
    req.constraints,
    req.min_width_m,
    WHEELCHAIR_WIDTH_MARGIN_M,
  );
  return evalPolicy === policy.eval ? policy : { ...policy, eval: evalPolicy };
}

export interface PlanContext {
  db: Queryable;
  plan: WalkPlan;
  area: RoutingArea | null;
  decisions: AreaDecisions | null;
  policy: RoutingPolicy;
  now: Date;
}

export interface WalkPlanner {
  plan(req: PlanRequest): Promise<WalkPlan>;
  run<T>(req: PlanRequest, assemble: (ctx: PlanContext) => Promise<T>): Promise<T>;
  policy: RoutingPolicyCache;
}

const QUERY_CANCELED = '57014';

export function createWalkPlanner(deps: WalkPlannerDeps): WalkPlanner {
  const now = deps.now ?? (() => new Date());
  const policyCache =
    deps.policy ?? createRoutingPolicyCache(deps.pool, { now: () => now().getTime() });

  const timeoutMs = deps.timeoutMs ?? ROUTE_TIMEOUT_MS;

  async function run<T>(req: PlanRequest, assemble: (ctx: PlanContext) => Promise<T>): Promise<T> {
    const policy = requestPolicy(await policyCache.get(), req);
    const at = now();
    const today = koreaToday(at);
    const constraints = [...new Set(req.constraints)];
    const legacy = req.level === undefined;
    const level = req.level ?? DEFAULT_ROUTE_LEVEL;
    const base = planBase(policy.version, level, today, constraints);
    const client = await deps.pool.connect();
    try {
      await client.query(
        `begin isolation level repeatable read read only; set local statement_timeout = ${Math.max(1, Math.floor(timeoutMs))}`,
      );
      const db: Queryable = client;
      const loaded = await loadRoutingArea(db, req.origin, req.destination);
      let ctx: PlanContext;
      if (loaded.kind === 'AREA') {
        const input = {
          area: loaded.area,
          constraints,
          maxAlternatives: req.max_alternatives,
          today,
          policy,
          finder: deps.finder ?? memoryFinder,
          level,
        };
        const { plan, decisions } =
          legacy || deps.ladder === false
            ? await planOnAreaDetailed(input)
            : await planLadder(input);
        ctx = { db, plan, area: loaded.area, decisions, policy, now: at };
      } else {
        ctx = {
          db,
          plan: noRoute({ ...base, handoff: !legacy }, loaded.kind),
          area: null,
          decisions: null,
          policy,
          now: at,
        };
      }
      const out = await assemble(ctx);
      await client.query('commit');
      return out;
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      if ((err as { code?: string }).code === QUERY_CANCELED) throw new RouteTimeoutError();
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    policy: policyCache,
    run,
    plan: (req) => run(req, async ({ plan }) => plan),
  };
}
