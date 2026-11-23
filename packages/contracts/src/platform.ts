import { z } from 'zod';

export const HealthResponse = z
  .strictObject({ status: z.literal('ok') })
  .meta({ id: 'HealthResponse' });
export type HealthResponse = z.infer<typeof HealthResponse>;

export const CheckState = z.enum(['ok', 'fail']);
export type CheckState = z.infer<typeof CheckState>;

export const ReadinessCheckName = z.enum([
  'db',
  'postgis',
  'pgrouting',
  'migrations',
  'queue',
  'policy',
]);
export type ReadinessCheckName = z.infer<typeof ReadinessCheckName>;

export const ReadinessChecks = z.record(ReadinessCheckName, CheckState);
export type ReadinessChecks = z.infer<typeof ReadinessChecks>;

export const ReadyResponse = z
  .strictObject({
    status: z.literal('ok'),
    checks: ReadinessChecks,
  })
  .meta({ id: 'ReadyResponse' });
export type ReadyResponse = z.infer<typeof ReadyResponse>;

export const ValidationIssue = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string().optional(),
});
export type ValidationIssue = z.infer<typeof ValidationIssue>;

export const ProblemDetails = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int().min(400).max(599),
    detail: z.string().optional(),
    instance: z.string().optional(),
    title_key: z.string().optional(),
    errors: z.array(ValidationIssue).optional(),
    checks: ReadinessChecks.optional(),
  })
  .meta({ id: 'ProblemDetails' });
export type ProblemDetails = z.infer<typeof ProblemDetails>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

export const RequestId = z.string().regex(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
