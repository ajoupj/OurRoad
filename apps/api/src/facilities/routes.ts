import {
  FacilitiesAlongRouteRequest,
  FacilitiesAlongRouteResponse,
  FacilitiesNearbyRequest,
  FacilitiesNearbyResponse,
} from '@modu/contracts';
import { koreaToday } from '@modu/core';
import type { ServerContext } from '../context.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { ProblemError } from '../platform/problem.ts';
import { createRoutingPolicyCache, PolicyUnavailableError } from '../routing/policy.ts';
import { facilitiesAlongRoute } from './along-route.ts';
import { facilitiesNearby } from './nearby.ts';

const BEGIN_READ =
  'begin isolation level repeatable read read only; set local statement_timeout = 5000';

export function registerFacilityRoutes(ctx: ServerContext, deps: { now?: () => Date } = {}): void {
  const { app, pool, requireDevice, rateLimit } = ctx;
  const now = deps.now ?? (() => new Date());
  const policyCache = createRoutingPolicyCache(pool, { now: () => now().getTime() });
  app.post(
    '/v1/facilities/along-route',
    {
      schema: {
        body: FacilitiesAlongRouteRequest,
        response: { 200: FacilitiesAlongRouteResponse },
      },
      onRequest: [requireDevice, rateLimit(LIMITS['API-020'])],
    },
    async (req) => {
      const body = req.body as FacilitiesAlongRouteRequest;
      let policy;
      try {
        policy = await policyCache.get();
      } catch (e) {
        if (e instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
        throw e;
      }
      const started = Date.now();
      const client = await pool.connect();
      try {
        await client.query(BEGIN_READ);
        const out = await facilitiesAlongRoute(client, body, policy, koreaToday(now()));
        await client.query('commit');
        req.log.info(
          {
            event: 'facilities_along_route',
            coords: body.route.geometry.coordinates.length,
            items: out.items.length,
            unverified: out.unverified_count,
            ms: Date.now() - started,
          },
          'facilities along route',
        );
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/v1/facilities/nearby',
    {
      schema: { body: FacilitiesNearbyRequest, response: { 200: FacilitiesNearbyResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-022'])],
    },
    async (req) => {
      const body = req.body as FacilitiesNearbyRequest;
      let policy;
      try {
        policy = await policyCache.get();
      } catch (e) {
        if (e instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
        throw e;
      }
      const started = Date.now();
      const client = await pool.connect();
      try {
        await client.query(BEGIN_READ);
        const out = await facilitiesNearby(client, body, policy, koreaToday(now()));
        await client.query('commit');
        req.log.info(
          {
            event: 'facilities_nearby',
            radius_m: body.radius_m,
            items: out.items.length,
            unverified: out.unverified_count,
            ms: Date.now() - started,
          },
          'facilities nearby',
        );
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
  );
}
