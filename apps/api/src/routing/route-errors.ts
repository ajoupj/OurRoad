import { RouteInvariantError } from '@modu/core';
import type { FastifyBaseLogger } from 'fastify';
import { ProblemError } from '../platform/problem.ts';
import { RouteTimeoutError } from './plan-walk.ts';
import { PolicyUnavailableError } from './policy.ts';

export function rethrowPlanningError(error: unknown, log: FastifyBaseLogger): never {
  if (error instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
  if (error instanceof RouteTimeoutError) throw new ProblemError('route-timeout');
  if (error instanceof RouteInvariantError) {
    log.error(
      {
        event: 'route_invariant_violation',
        broken: error.broken,
        metric: 'route_invariant_violation_total',
      },
      'route invariant violated — response withheld',
    );
    throw new ProblemError('route-invariant');
  }
  throw error;
}
