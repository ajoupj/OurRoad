import type { HealthResponse, ReadyResponse } from '@modu/contracts';
import type { FastifyInstance } from 'fastify';
import { sendProblem } from './problem.ts';
import type { ReadinessProbe } from './readiness.ts';

export function registerHealthRoutes(app: FastifyInstance, readiness: ReadinessProbe): void {
  app.get('/healthz', { logLevel: 'warn' }, async (): Promise<HealthResponse> => ({
    status: 'ok',
  }));

  app.get('/readyz', { logLevel: 'warn' }, async (req, reply) => {
    const report = await readiness();
    if (report.ok) {
      const body: ReadyResponse = { status: 'ok', checks: report.checks };
      return reply.code(200).send(body);
    }
    return sendProblem(req, reply, 'not-ready', {
      detail: 'One or more dependencies are not ready.',
      checks: report.checks,
    });
  });
}
