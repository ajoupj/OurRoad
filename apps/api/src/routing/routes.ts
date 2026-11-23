import {
  EdgeGroupEvidenceParams,
  EdgeGroupEvidenceResponse,
  RoutePassedRequest,
  WalkRouteRequest,
  WalkRouteWireResponse,
  type WalkRouteResponse,
} from '@modu/contracts';
import { assertRouteInvariants, RouteInvariantError } from '@modu/core';
import type { ServerContext } from '../context.ts';
import { flagNearbyReports } from './report-flags.ts';
import { ProblemError } from '../platform/problem.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { getEdgeGroupEvidence } from './edge-groups.ts';
import { legacyWalkResponse } from './legacy-response.ts';
import { addPassed } from './passed.ts';
import { createWalkPlanner, RouteTimeoutError, type WalkPlanner } from './plan-walk.ts';
import { PolicyUnavailableError, type RoutingPolicy } from './policy.ts';
import { assembleWalkResponse } from './summarize.ts';
import { createUsageCounter, type UsageCounter } from './usage-counter.ts';

export const MIN_TRIP_M = 10;

export function haversineM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface RoutingDeps {
  now?: () => Date;
  planner?: WalkPlanner;
  usage?: UsageCounter;
}

async function activePolicy(planner: WalkPlanner): Promise<RoutingPolicy> {
  try {
    return await planner.policy.get();
  } catch (err) {
    if (err instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
    throw err;
  }
}

export async function walkRouteResponse(
  planner: WalkPlanner,
  body: WalkRouteRequest,
  requestId: string,
): Promise<{ response: WalkRouteResponse; day: string; recommended: number[] }> {
  return planner.run(body, async (pc) => {
    const assembled = await assembleWalkResponse(pc, body, requestId);
    const routeEdgeIds = assembled.routeEdgeIds;
    const out = await flagNearbyReports(pc.db, assembled.response, pc.now);
    if (assembled.tooManyViolations) throw new RouteInvariantError(['⑦']);
    assertRouteInvariants({
      constraints: pc.plan.constraints,
      requireVerifiedBase: pc.policy.requireVerifiedBase,
      level: pc.plan.level,
      conditionsRelaxed: out.conditions_relaxed,
      isBlocked: (id) => pc.decisions?.isBlocked(id) ?? true,
      isConditionViolation: (id) => (pc.decisions?.conditionViolations(id).length ?? 0) > 0,
      isViolation: (id) => pc.decisions?.isViolation(id) ?? false,
      isVerified: (id) => pc.decisions?.isVerified(id) ?? false,
      routes: out.routes.map((r, i) => ({
        status: r.status,
        edgeIds: routeEdgeIds[i] ?? [],
        unknownSegments: r.unknown_segments,
        reportedViolationEdgeIds: assembled.violationEdgeIds[i] ?? [],
        hasConnector: assembled.connectorFlags[i] ?? false,
      })),
      noRouteCarries: {
        geometry: out.routes.some((r) => r.geometry),
        distance: out.routes.some((r) => r.distance_m > 0),
        duration: out.routes.some((r) => r.duration_s > 0),
      },
      isAllowed: (id) => pc.decisions?.isAllowed(id) ?? false,
      isPassableUnknown: (id) => pc.decisions?.isPassableUnknown(id) ?? true,
    });
    return { response: out, day: pc.plan.today, recommended: routeEdgeIds[0] ?? [] };
  });
}

export function registerRoutingRoutes(ctx: ServerContext, deps: RoutingDeps = {}): void {
  const { app, pool, requireDevice, rateLimit } = ctx;
  const now = deps.now ?? (() => new Date());
  const planner = deps.planner ?? createWalkPlanner({ pool, now });
  const usage =
    deps.usage ??
    createUsageCounter(pool, {
      now: () => now().getTime(),
      onError: (err) =>
        app.log.warn({ event: 'usage_flush_failed', err: (err as Error).message }, 'usage flush'),
    });
  app.addHook('onClose', async () => {
    await usage.flush();
  });

  app.post(
    '/v1/routes/walk',
    {
      schema: { body: WalkRouteRequest, response: { 200: WalkRouteWireResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-004'])],
    },
    async (req) => {
      const body = req.body as WalkRouteRequest;
      if (haversineM(body.origin, body.destination) < MIN_TRIP_M) {
        throw new ProblemError('bad-request', {
          errors: [
            {
              path: 'destination',
              code: 'too_close',
              message: `origin and destination must be at least ${MIN_TRIP_M} m apart`,
            },
          ],
        });
      }
      await activePolicy(planner);
      const started = performance.now();
      try {
        const { response, day, recommended } = await walkRouteResponse(planner, body, req.id);
        const wireResponse = body.level === undefined ? legacyWalkResponse(response) : response;
        if (recommended.length) usage.record(day, recommended);
        req.log.info(
          {
            event: 'walk_route',
            constraints: body.constraints.length,
            routes: response.routes.length,
            no_route_reason: response.no_route_reason,
            blocked: response.blocked_segments.length,
            ms: Math.round(performance.now() - started),
          },
          'walk route',
        );
        return wireResponse;
      } catch (err) {
        if (err instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
        if (err instanceof RouteTimeoutError) throw new ProblemError('route-timeout');
        if (err instanceof RouteInvariantError) {
          req.log.error(
            {
              event: 'route_invariant_violation',
              broken: err.broken,
              metric: 'route_invariant_violation_total',
            },
            'route invariant violated — response withheld',
          );
          throw new ProblemError('route-invariant');
        }
        throw err;
      }
    },
  );

  app.post(
    '/v1/routes/passed',
    {
      schema: { body: RoutePassedRequest },
      onRequest: [requireDevice],
      preHandler: [rateLimit(LIMITS['API-023'])],
    },
    async (req, reply) => {
      const { edge_group_ids } = req.body as RoutePassedRequest;
      const added = await addPassed(pool, edge_group_ids, now());
      req.log.info({ event: 'route_passed', sent: edge_group_ids.length, added }, 'route passed');
      return reply.code(204).send();
    },
  );

  app.get(
    '/v1/edge-groups/:edgeGroupId/evidence',
    {
      schema: { params: EdgeGroupEvidenceParams, response: { 200: EdgeGroupEvidenceResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-005'])],
    },
    async (req) => {
      const { edgeGroupId } = req.params as { edgeGroupId: string };
      const policy = await activePolicy(planner);
      const res = await getEdgeGroupEvidence(pool, edgeGroupId, policy, now());
      if (!res) throw new ProblemError('not-found');
      return res;
    },
  );
}
