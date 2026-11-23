import type { CheckState, ReadinessCheckName, ReadinessChecks } from '@modu/contracts';
import { getMigrationStatus, type Pool } from '@modu/db';

export interface ReadinessReport {
  ok: boolean;
  checks: ReadinessChecks;
}

export type ReadinessProbe = () => Promise<ReadinessReport>;

const REQUIRED_EXTENSIONS = ['postgis', 'pgrouting'] as const;

export function createDbReadiness(pool: Pool, opts: { pgbossSchema: string }): ReadinessProbe {
  return async () => {
    const checks: Record<ReadinessCheckName, CheckState> = {
      db: 'fail',
      postgis: 'fail',
      pgrouting: 'fail',
      migrations: 'fail',
      queue: 'fail',
      policy: 'fail',
    };
    try {
      await pool.query('select 1');
      checks.db = 'ok';
    } catch {
      return { ok: false, checks };
    }
    try {
      const ext = await pool.query<{ extname: string }>(
        'select extname from pg_extension where extname = any($1::text[])',
        [REQUIRED_EXTENSIONS],
      );
      const present = new Set(ext.rows.map((r) => r.extname));
      for (const name of REQUIRED_EXTENSIONS) checks[name] = present.has(name) ? 'ok' : 'fail';
    } catch {
      /* 무시 */
    }
    try {
      checks.migrations = (await getMigrationStatus(pool)).upToDate ? 'ok' : 'fail';
    } catch {
      /* 무시 */
    }
    try {
      const q = await pool.query<{ ok: boolean }>('select to_regclass($1) is not null as ok', [
        `${opts.pgbossSchema}.job`,
      ]);
      checks.queue = q.rows[0]?.ok ? 'ok' : 'fail';
    } catch {
      /* 무시 */
    }
    try {
      const p = await pool.query<{ ok: boolean }>(
        'select exists (select 1 from ops.policy_version where is_active) as ok',
      );
      checks.policy = p.rows[0]?.ok ? 'ok' : 'fail';
    } catch {
      /* 무시 */
    }
    const ok = Object.values(checks).every((v) => v === 'ok');
    return { ok, checks };
  };
}
