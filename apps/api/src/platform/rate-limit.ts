import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ipHash } from './ids.ts';
import { sendProblem } from './problem.ts';

export interface RateLimitRule {
  name: string;
  limit: number;
  windowSec: number;
  key: 'ip' | 'device';
  slug?: 'rate-limited' | 'report-daily-limit';
}

const COUNT_SQL = `
  insert into ops.rate_limit_counter as c (bucket, window_start, count)
  values ($1, to_timestamp(floor(extract(epoch from clock_timestamp()) / $2::int) * $2::int), 1)
  on conflict (bucket, window_start) do update set count = c.count + 1
  returning c.count,
    greatest(1, ceil(extract(epoch from (c.window_start + make_interval(secs => $2::int) - clock_timestamp()))))::int as reset_s`;

export function createRateLimit(pool: Pool, pepper: string) {
  return (rule: RateLimitRule) =>
    async function rateLimit(
      req: FastifyRequest,
      reply: FastifyReply,
    ): Promise<FastifyReply | void> {
      const subject =
        rule.key === 'ip' ? `ip:${ipHash(pepper, req.ip)}` : `dev:${req.device?.id ?? 'anonymous'}`;
      const { rows } = await pool.query<{ count: number; reset_s: number }>(COUNT_SQL, [
        `${subject}:${rule.name}`,
        rule.windowSec,
      ]);
      const { count, reset_s: reset } = rows[0]!;
      reply
        .header('ratelimit-limit', rule.limit)
        .header('ratelimit-remaining', Math.max(0, rule.limit - count))
        .header('ratelimit-reset', reset);
      if (count > rule.limit) {
        reply.header('retry-after', reset);
        return sendProblem(req, reply, rule.slug ?? 'rate-limited');
      }
    };
}

export type RateLimit = ReturnType<typeof createRateLimit>;

export const LIMITS = {
  'API-001': { name: 'API-001', limit: 10, windowSec: 3600, key: 'ip' },
  'API-002-003': { name: 'API-002-003', limit: 60, windowSec: 60, key: 'device' },
  'API-004': { name: 'API-004', limit: 30, windowSec: 60, key: 'device' },
  'API-006': { name: 'API-006', limit: 30, windowSec: 60, key: 'device' },
  'API-007': { name: 'API-007', limit: 30, windowSec: 60, key: 'device' },
  'API-009': { name: 'API-009', limit: 30, windowSec: 60, key: 'device' },
  'API-020': { name: 'API-020', limit: 30, windowSec: 60, key: 'device' },
  'API-022': { name: 'API-022', limit: 30, windowSec: 60, key: 'device' },
  'API-024': { name: 'API-024', limit: 30, windowSec: 60, key: 'device' },
  'API-025': { name: 'API-025', limit: 30, windowSec: 60, key: 'device' },
  'API-026': { name: 'API-026', limit: 30, windowSec: 60, key: 'device' },
  'API-027': { name: 'API-027', limit: 12, windowSec: 60, key: 'device' },
  'API-028': { name: 'API-028', limit: 12, windowSec: 60, key: 'device' },
  'API-029': { name: 'API-029', limit: 12, windowSec: 60, key: 'device' },
  'API-120': { name: 'API-120', limit: 30, windowSec: 60, key: 'device' },
  'API-123': { name: 'API-123', limit: 10, windowSec: 60, key: 'device' },
  'API-008': { name: 'API-008', limit: 12, windowSec: 60, key: 'device' },
  'API-005': { name: 'API-005', limit: 60, windowSec: 60, key: 'device' },
  'API-013': { name: 'API-013', limit: 60, windowSec: 60, key: 'device' },
  'API-014': { name: 'API-014', limit: 60, windowSec: 60, key: 'device' },
  'API-101': { name: 'API-101', limit: 20, windowSec: 900, key: 'ip' },
  'API-115-invite': { name: 'API-115-invite', limit: 30, windowSec: 3600, key: 'ip' },
  'API-023': { name: 'API-023', limit: 5, windowSec: 86_400, key: 'device' },
  'API-019': { name: 'API-019', limit: 30, windowSec: 86_400, key: 'device' },
} as const satisfies Record<string, RateLimitRule>;
