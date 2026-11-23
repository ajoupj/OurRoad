import type { Queryable } from './area.sql.ts';

export const USAGE_FLUSH_INTERVAL_MS = 5 * 60_000;
const MAX_KEYS = 50_000;

export interface UsageCounter {
  record(day: string, edgeIds: Iterable<number>): void;
  flush(): Promise<number>;
  pending(): ReadonlyMap<string, number>;
}

const UPSERT_SQL = `
insert into core.usage_daily_edge (day, edge_id, request_count)
select u.day, u.edge_id, u.n
from unnest($1::date[], $2::bigint[], $3::int[]) as u(day, edge_id, n)
where exists (select 1 from core.ped_edge pe where pe.id = u.edge_id)
on conflict (day, edge_id)
do update set request_count = core.usage_daily_edge.request_count + excluded.request_count`;

export function createUsageCounter(
  db: Queryable,
  {
    intervalMs = USAGE_FLUSH_INTERVAL_MS,
    now = Date.now,
    onError,
  }: { intervalMs?: number; now?: () => number; onError?: (err: unknown) => void } = {},
): UsageCounter {
  let counts = new Map<string, number>();
  let lastFlush = now();
  let flushing: Promise<number> | null = null;

  async function flush(): Promise<number> {
    if (flushing) return flushing;
    if (counts.size === 0) return 0;
    const batch = counts;
    counts = new Map();
    lastFlush = now();
    const days: string[] = [];
    const edges: number[] = [];
    const ns: number[] = [];
    for (const [key, n] of batch) {
      const [day, edge] = key.split(':') as [string, string];
      days.push(day);
      edges.push(Number(edge));
      ns.push(n);
    }
    flushing = db
      .query(UPSERT_SQL, [days, edges, ns])
      .then(() => batch.size)
      .catch((err: unknown) => {
        onError?.(err);
        return 0;
      })
      .finally(() => {
        flushing = null;
      });
    return flushing;
  }

  return {
    record(day, edgeIds) {
      for (const id of new Set(edgeIds)) {
        const key = `${day}:${id}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      if (counts.size >= MAX_KEYS || now() - lastFlush >= intervalMs) void flush();
    },
    flush,
    pending: () => counts,
  };
}
