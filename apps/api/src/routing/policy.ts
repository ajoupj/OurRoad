import { PolicyValues } from '@modu/contracts';
import type { EvalPolicy } from '@modu/core';
import type { Queryable } from './area.sql.ts';

export const POLICY_CACHE_TTL_MS = 60_000;

export interface RoutingPolicy {
  version: string;
  requireVerifiedBase: boolean;
  eval: EvalPolicy;
  values?: PolicyValues;
}

export class PolicyUnavailableError extends Error {
  constructor(reason: 'missing' | 'invalid') {
    super(`active policy_version ${reason}`);
    this.name = 'PolicyUnavailableError';
  }
}

export async function loadRoutingPolicy(db: Queryable): Promise<RoutingPolicy> {
  const [policy, sources] = await Promise.all([
    db.query<{ version: string; values: unknown }>(
      'select version, values from ops.policy_version where is_active',
    ),
    db.query<{ key: string }>('select key from ops.data_source where accepted_for_ok order by key'),
  ]);
  const row = policy.rows[0];
  if (!row) throw new PolicyUnavailableError('missing');
  const parsed = PolicyValues.safeParse(row.values);
  if (!parsed.success) throw new PolicyUnavailableError('invalid');
  const v = parsed.data;
  return {
    version: row.version,
    values: v,
    requireVerifiedBase: v.flags.require_verified_base,
    eval: {
      thresholds: { ...v.thresholds },
      require_verified_base: v.flags.require_verified_base,
      acceptedPublicSources: new Set(sources.rows.map((r) => r.key)),
    },
  };
}

export interface RoutingPolicyCache {
  get(): Promise<RoutingPolicy>;
  invalidate(): void;
}

export function createRoutingPolicyCache(
  db: Queryable,
  { ttlMs = POLICY_CACHE_TTL_MS, now = Date.now }: { ttlMs?: number; now?: () => number } = {},
): RoutingPolicyCache {
  let cached: { at: number; value: RoutingPolicy } | null = null;
  let inflight: Promise<RoutingPolicy> | null = null;
  return {
    async get() {
      if (cached && now() - cached.at < ttlMs) return cached.value;
      inflight ??= loadRoutingPolicy(db)
        .then((value) => {
          cached = { at: now(), value };
          return value;
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
    invalidate() {
      cached = null;
    },
  };
}
