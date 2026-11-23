import { PolicyValues } from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyBaseLogger } from 'fastify';

export interface ActivePolicy {
  version: string;
  values: PolicyValues;
}

export async function getActivePolicy(
  pool: Pool,
  log: FastifyBaseLogger,
): Promise<ActivePolicy | null> {
  const { rows } = await pool.query<{ version: string; values: unknown }>(
    'select version, values from ops.policy_version where is_active',
  );
  const row = rows[0];
  if (!row) {
    log.error({ event: 'policy_missing' }, 'no active policy_version');
    return null;
  }
  const parsed = PolicyValues.safeParse(row.values);
  if (!parsed.success) {
    log.error(
      { event: 'policy_invalid', policy_version: row.version, issues: parsed.error.issues.length },
      'active policy_version does not match PolicyValues',
    );
    return null;
  }
  return { version: row.version, values: parsed.data };
}
