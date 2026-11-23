import type { Pool, PoolClient } from 'pg';

export interface ActiveThresholds {
  version: string;
  maxAbsSlopePct: number;
  maxKerbCm: number;
  minWidthM: number;
}

export async function activeThresholds(db: Pool | PoolClient): Promise<ActiveThresholds> {
  const { rows } = await db.query<{ version: string; values: Record<string, unknown> }>(
    'select version, "values" from ops.policy_version where is_active limit 1',
  );
  const p = rows[0];
  const th = (p?.values?.thresholds ?? {}) as Record<string, unknown>;
  const n = (k: string) => (typeof th[k] === 'number' ? th[k] : null);
  const slope = n('steep_slope_violation_abs_pct');
  const kerb = n('kerb_violation_cm');
  const width = n('width_violation_m');
  if (!p || slope === null || kerb === null || width === null)
    throw new Error('active policy thresholds missing');
  return { version: p.version, maxAbsSlopePct: slope, maxKerbCm: kerb, minWidthM: width };
}
