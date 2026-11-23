import {
  MyReportsQuery,
  ReportParams,
  ReportStatusResponse,
  MyReportsResponse,
} from '@modu/contracts';
import multipart from '@fastify/multipart';
import { REPORT_PHOTO_MAX_BYTES } from '@modu/contracts';
import type { ServerContext } from '../context.ts';
import { ProblemError } from '../platform/problem.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { createReport } from './create-report.ts';
import type { ReportsDeps } from './deps.ts';
import { readReportRequest } from './photo-intake.ts';
import { deleteMyReport, getMyReport, listMyReports } from './repo.ts';

export function registerReportRoutes(ctx: ServerContext, deps: ReportsDeps | null): void {
  const { app, pool, requireDevice, rateLimit } = ctx;

  void app.register(async (scope) => {
    await scope.register(multipart, {
      limits: {
        fileSize: REPORT_PHOTO_MAX_BYTES,
        files: 1,
        fields: 2,
        parts: 4,
        fieldSize: 16 * 1024,
        headerPairs: 50,
      },
      throwFileSizeLimit: true,
    });

    scope.post(
      '/v1/reports',
      { onRequest: [requireDevice], bodyLimit: REPORT_PHOTO_MAX_BYTES + 1024 * 1024 },
      async (req, reply) => {
        if (!deps) throw new ProblemError('not-ready');
        const input = await readReportRequest(req, deps.photo);
        const out = await createReport(pool, deps, req.device!.id, input);
        req.log.info({ event: 'report_received', status: out.status, kind: input.kind }, 'report');
        return reply.code(out.status).type('application/json').send(JSON.stringify(out.body));
      },
    );
  });

  app.get(
    '/v1/reports/mine',
    {
      schema: { querystring: MyReportsQuery, response: { 200: MyReportsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-014'])],
    },
    async (req) => {
      const q = req.query as { cursor?: string; limit: number };
      const out = await listMyReports(pool, req.device!.id, q);
      if (out === 'bad-cursor') {
        throw new ProblemError('validation-failed', {
          errors: [{ path: 'cursor', code: 'invalid_format', message: 'bad cursor' }],
        });
      }
      return out;
    },
  );

  app.get(
    '/v1/reports/:reportId',
    {
      schema: { params: ReportParams, response: { 200: ReportStatusResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-013'])],
    },
    async (req) => {
      const { reportId } = req.params as { reportId: string };
      const r = await getMyReport(pool, req.device!.id, reportId);
      if (!r) throw new ProblemError('not-found');
      return r;
    },
  );

  app.delete(
    '/v1/reports/:reportId',
    {
      schema: { params: ReportParams },
      onRequest: [requireDevice, rateLimit(LIMITS['API-019'])],
    },
    async (req, reply) => {
      const { reportId } = req.params as { reportId: string };
      const ok = await deleteMyReport(
        pool,
        deps?.store ?? null,
        deps?.buckets ?? null,
        req.device!.id,
        reportId,
      );
      if (!ok) throw new ProblemError('not-found');
      req.log.info({ event: 'report_deleted_by_reporter' }, 'report');
      return reply.code(204).send();
    },
  );
}
