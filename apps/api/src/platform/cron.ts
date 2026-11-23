import { timingSafeEqual } from 'node:crypto';
import type { ServerContext } from '../context.ts';
import { pruneUsageAndSnapshots, recomputeAllRegions } from '../priority/recompute.ts';
import { sendProblem } from './problem.ts';

export const DAILY_CRON_PATH = '/internal/cron/daily';

export type DailyTask = (ctx: ServerContext) => Promise<void>;

export const DAILY_TASKS: Record<string, DailyTask> = {
  keepalive: async (ctx) => {
    await ctx.pool.query('select 1');
  },
  usage_aggregate: async (ctx) => {
    await pruneUsageAndSnapshots(ctx.pool);
  },
  priority_recompute: async (ctx) => {
    const r = await recomputeAllRegions(ctx.pool);
    if (r.failed.length > 0)
      throw new Error(`priority recompute failed: ${r.failed.length} region(s)`);
  },
};

function bearerMatches(header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function registerCronRoutes(
  ctx: ServerContext,
  tasks: Record<string, DailyTask> = DAILY_TASKS,
): void {
  const secret = ctx.config.CRON_SECRET;
  if (!secret) return;
  ctx.app.get(DAILY_CRON_PATH, async (req, reply) => {
    if (!bearerMatches(req.headers.authorization, secret)) {
      return sendProblem(req, reply, 'not-found');
    }
    const ran: string[] = [];
    const failed: string[] = [];
    for (const [name, task] of Object.entries(tasks)) {
      try {
        await task(ctx);
        ran.push(name);
      } catch (err) {
        failed.push(name);
        req.log.error(
          { task: name, reason: err instanceof Error ? err.name : 'unknown' },
          'cron task failed',
        );
      }
    }
    return reply
      .status(failed.length ? 500 : 200)
      .send({ ran, failed, at: new Date().toISOString() });
  });
}
