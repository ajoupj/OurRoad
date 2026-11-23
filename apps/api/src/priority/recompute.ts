import {
  DEFAULT_PRIORITY_POLICY,
  PolicyValues,
  type EvidenceAttribute,
  type EvidenceSourceType,
  type EvidenceStatus,
  type PriorityCategory,
  type PriorityPolicy,
  type ReportCategory,
} from '@modu/contracts';
import {
  EMPTY_CATEGORY_INPUTS,
  FIELD_SOURCES,
  PRIORITY_CATEGORIES,
  SECONDARY_SOURCES,
  isFresh,
  koreaToday,
  priorityCategoryOf,
  priorityCategoryOfAttribute,
  scoreGroup,
  usagePercentiles,
  validatePriorityPolicy,
  type CategoryInputs,
  type GroupInputs,
  type GroupScore,
} from '@modu/core';
import type { Pool, PoolClient } from 'pg';

export type PriorityPolicyProblem = 'missing' | 'invalid' | 'weights_sum' | 'grade_cuts';

export class PriorityPolicyError extends Error {
  readonly reason: PriorityPolicyProblem;
  constructor(reason: PriorityPolicyProblem) {
    super(`priority policy ${reason}`);
    this.name = 'PriorityPolicyError';
    this.reason = reason;
  }
}

export interface ActivePriorityPolicy {
  version: string;
  policy: PriorityPolicy;
  source: 'policy' | 'default';
}

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export async function loadPriorityPolicy(db: Queryable): Promise<ActivePriorityPolicy> {
  const { rows } = await db.query<{ version: string; values: unknown }>(
    'select version, values from ops.policy_version where is_active',
  );
  const row = rows[0];
  if (!row) throw new PriorityPolicyError('missing');
  const parsed = PolicyValues.safeParse(row.values);
  if (!parsed.success) throw new PriorityPolicyError('invalid');
  const own = parsed.data.server.priority;
  const policy = own ?? DEFAULT_PRIORITY_POLICY;
  const check = validatePriorityPolicy(policy);
  if (!check.ok) throw new PriorityPolicyError(check.reason);
  return { version: row.version, policy, source: own ? 'policy' : 'default' };
}

export interface ScoreBreakdown {
  policy_version: string;
  weights_source: 'policy' | 'default';
  weights_status: PriorityPolicy['weights_status'];
  weights: PriorityPolicy['weights'];
  grade_cuts: PriorityPolicy['grade_cuts'];
  categories: GroupScore['categories'];
  usage: GroupScore['usage'];
}

export interface RecomputeResult {
  regionId: number;
  policyVersion: string;
  written: number;
}

const FIELD = new Set<EvidenceSourceType>(FIELD_SOURCES);
const SECONDARY = new Set<EvidenceSourceType>(SECONDARY_SOURCES);
const OPEN_ISSUE = `si.status not in ('RESOLVED', 'NOT_CONFIRMED')`;

function emptyGroup(): GroupInputs {
  const categories = Object.fromEntries(
    PRIORITY_CATEGORIES.map((c) => [c, { ...EMPTY_CATEGORY_INPUTS }]),
  ) as Record<PriorityCategory, CategoryInputs>;
  return {
    categories,
    usageAvgDaily: null,
    usagePercentile: null,
    heatPercentile: null,
    greenPercentile: null,
    shelterNearby: null,
  };
}

const daysAgo = (today: string, n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export async function gatherPriorityInputs(
  db: Queryable,
  regionId: number,
  policy: PriorityPolicy,
  today: string,
  only?: number[],
): Promise<Map<number, { publicId: string; isDemo: boolean; inputs: GroupInputs }>> {
  const filter = only ? 'and eg.id = any($2::bigint[])' : '';
  const args = (extra: unknown[] = []) =>
    only ? [regionId, only, ...extra] : [regionId, ...extra];
  const n = only ? 3 : 2;

  const groups = await db.query<{ id: string; public_id: string; is_demo: boolean }>(
    `select eg.id, eg.public_id, eg.is_demo from core.edge_group eg where eg.region_id = $1 ${filter} order by eg.id`,
    args(),
  );
  const out = new Map<number, { publicId: string; isDemo: boolean; inputs: GroupInputs }>();
  for (const g of groups.rows) {
    out.set(Number(g.id), { publicId: g.public_id, isDemo: g.is_demo, inputs: emptyGroup() });
  }
  if (out.size === 0) return out;

  const ev = await db.query<{
    gid: string;
    attribute: EvidenceAttribute;
    status: EvidenceStatus;
    source_type: EvidenceSourceType;
    observed_at: string;
    verified_at: string | null;
    valid_until: string | null;
  }>(
    `select pe.edge_group_id as gid, e.attribute, e.status, e.source_type, e.observed_at::text as observed_at,
            e.verified_at::text as verified_at, e.valid_until::text as valid_until
       from core.edge_attribute_evidence e
       join core.ped_edge pe on pe.id = e.edge_id
       join core.edge_group eg on eg.id = pe.edge_group_id
      where eg.region_id = $1 ${filter} and e.superseded_by is null and e.source_type <> 'SATELLITE_DERIVED'`,
    args(),
  );
  for (const r of ev.rows) {
    const cat = priorityCategoryOfAttribute(r.attribute);
    const g = out.get(Number(r.gid));
    if (!cat || !g) continue;
    const fresh = isFresh(
      {
        attribute: r.attribute,
        status: r.status,
        sourceType: r.source_type,
        sourceRef: '',
        valueNum: null,
        observedAt: r.observed_at,
        verifiedAt: r.verified_at,
        validUntil: r.valid_until,
        supersededBy: null,
      },
      today,
    );
    if (!fresh || r.status === 'UNKNOWN') continue;
    const c = g.inputs.categories[cat];
    c.hasEvidence = true;
    if (r.status === 'CONFIRMED_VIOLATION') {
      if (FIELD.has(r.source_type)) c.fieldViolation = true;
      else if (SECONDARY.has(r.source_type)) c.secondaryViolation = true;
    }
  }

  const insp = await db.query<{
    gid: string;
    type: ReportCategory;
    result: string;
    severity: number | null;
    open: boolean;
  }>(
    `select si.edge_group_id as gid, coalesce(i.defect_category, si.category) as type, i.result, i.severity,
            (${OPEN_ISSUE}) as open
       from core.inspection i
       join core.segment_issue si on si.id = i.issue_id
       join core.edge_group eg on eg.id = si.edge_group_id
      where eg.region_id = $1 ${filter}
      order by i.inspected_at, i.id`,
    args(),
  );
  for (const r of insp.rows) {
    const cat = priorityCategoryOf(r.type);
    const g = out.get(Number(r.gid));
    if (!cat || !g) continue;
    const c = g.inputs.categories[cat];
    c.inspected = true;
    if (r.open && r.result === 'DEFECT_CONFIRMED' && r.severity !== null) {
      c.latestSeverity = Math.min(3, Math.max(1, r.severity)) as 1 | 2 | 3;
    }
  }

  const rep = await db.query<{ gid: string; type: ReportCategory; n: string }>(
    `select r.edge_group_id as gid,
            coalesce(r.final_type, case when r.ai_status = 'CLASSIFIED' then r.ai_category end) as type,
            count(*)::text as n
       from core.report r
       join core.edge_group eg on eg.id = r.edge_group_id
      where eg.region_id = $1 ${filter}
        and r.status not in ('REJECTED', 'DUPLICATE') and r.deleted_at is null
        and (r.created_at at time zone 'Asia/Seoul')::date > $${n}::date
      group by 1, 2`,
    args([daysAgo(today, policy.report_window_days)]),
  );
  for (const r of rep.rows) {
    if (!r.type) continue;
    const cat = priorityCategoryOf(r.type);
    const g = out.get(Number(r.gid));
    if (cat && g) g.inputs.categories[cat].reportCount += Number(r.n);
  }

  const usage = await db.query<{ gid: string; total: string }>(
    `select pe.edge_group_id as gid, max(u.total)::text as total
       from (select edge_id, sum(request_count) as total from core.usage_daily_edge
              where day > $2::date and day <= $3::date group by edge_id) u
       join core.ped_edge pe on pe.id = u.edge_id
       join core.edge_group eg on eg.id = pe.edge_group_id
      where eg.region_id = $1
      group by 1`,
    [regionId, daysAgo(today, policy.usage_window_days), today],
  );
  const avg = new Map<string, number>();
  for (const r of usage.rows) avg.set(r.gid, Number(r.total) / policy.usage_window_days);
  const visible = new Map([...avg].filter(([, v]) => v >= policy.usage_k_min));
  const pct = usagePercentiles(visible);
  for (const [gid, v] of avg) {
    const g = out.get(Number(gid));
    if (!g) continue;
    g.inputs.usageAvgDaily = v;
    g.inputs.usagePercentile = pct.get(gid) ?? null;
  }

  const env = await db.query<{ gid: string; metric: string; p: number | null }>(
    `select pe.edge_group_id as gid, m.metric, avg(m.percentile)::float8 as p
       from (select distinct on (edge_id, metric) edge_id, metric, percentile
               from core.edge_env_metric where metric in ('LST_C', 'NDVI') and percentile is not null
              order by edge_id, metric, observed_date_to desc nulls last, created_at desc) m
       join core.ped_edge pe on pe.id = m.edge_id
       join core.edge_group eg on eg.id = pe.edge_group_id
      where eg.region_id = $1 ${filter}
      group by 1, 2`,
    args(),
  );
  for (const r of env.rows) {
    const g = out.get(Number(r.gid));
    if (!g || r.p === null) continue;
    if (r.metric === 'LST_C') g.inputs.heatPercentile = Math.round(r.p * 1000) / 1000;
    else g.inputs.greenPercentile = Math.round(r.p * 1000) / 1000;
  }
  const shelters = await db.query<{ gid: string; near: boolean }>(
    `select eg.id as gid,
            exists (select 1 from core.facility f
                     where f.region_id = eg.region_id and f.type in ('REST_AREA', 'SHELTER')
                       and st_dwithin(f.geom::geography, eg.geom::geography, $${n})) as near
       from core.edge_group eg
      where eg.region_id = $1 ${filter}
        and exists (select 1 from core.facility f2 where f2.region_id = eg.region_id and f2.type in ('REST_AREA', 'SHELTER'))`,
    args([policy.shelter_radius_m]),
  );
  for (const r of shelters.rows) {
    const g = out.get(Number(r.gid));
    if (g) g.inputs.shelterNearby = r.near;
  }
  return out;
}

export async function priorityCandidates(db: Queryable, regionId: number): Promise<number[]> {
  const { rows } = await db.query<{ gid: string }>(
    `select pe.edge_group_id as gid
       from core.edge_attribute_evidence e
       join core.ped_edge pe on pe.id = e.edge_id
      where pe.region_id = $1 and pe.edge_group_id is not null
        and e.superseded_by is null and e.source_type <> 'SATELLITE_DERIVED' and e.status <> 'UNKNOWN'
     union
     select si.edge_group_id
       from core.segment_issue si join core.edge_group eg on eg.id = si.edge_group_id
      where eg.region_id = $1 and exists (select 1 from core.inspection i where i.issue_id = si.id)
     union
     select r.edge_group_id
       from core.report r join core.edge_group eg on eg.id = r.edge_group_id
      where eg.region_id = $1 and r.deleted_at is null and r.status not in ('REJECTED', 'DUPLICATE')
     union
     select pe.edge_group_id
       from core.edge_env_metric m join core.ped_edge pe on pe.id = m.edge_id
      where pe.region_id = $1 and pe.edge_group_id is not null
        and m.metric in ('LST_C', 'NDVI') and m.percentile is not null
     union
     select s.edge_group_id
       from core.priority_snapshot s join core.edge_group eg on eg.id = s.edge_group_id
      where eg.region_id = $1 and s.is_latest and s.vulnerability_level <> 'NO_DATA'`,
    [regionId],
  );
  return rows.map((r) => Number(r.gid)).sort((a, b) => a - b);
}

export async function recomputePriorities(
  pool: Pool,
  regionId: number,
  { now = new Date(), only }: { now?: Date; only?: number[] } = {},
): Promise<RecomputeResult> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`select pg_advisory_xact_lock(hashtext('priority_recompute'), $1::int)`, [
      regionId,
    ]);
    const active = await loadPriorityPolicy(client);
    const today = koreaToday(now);
    const targets = only ?? (await priorityCandidates(client, regionId));
    const groups = await gatherPriorityInputs(client, regionId, active.policy, today, targets);
    const ids: number[] = [];
    const scores: number[] = [];
    const levels: string[] = [];
    const cats: (string | null)[] = [];
    const breakdowns: string[] = [];
    const demo: boolean[] = [];
    for (const [id, g] of groups) {
      const s = scoreGroup(g.inputs, active.policy);
      const breakdown: ScoreBreakdown = {
        policy_version: active.version,
        weights_source: active.source,
        weights_status: active.policy.weights_status,
        weights: active.policy.weights,
        grade_cuts: active.policy.grade_cuts,
        categories: s.categories,
        usage: s.usage,
      };
      ids.push(id);
      scores.push(s.score);
      levels.push(s.level);
      cats.push(s.category);
      breakdowns.push(JSON.stringify(breakdown));
      demo.push(g.isDemo);
    }
    if (ids.length > 0) {
      await client.query(
        'update core.priority_snapshot set is_latest = false where is_latest and edge_group_id = any($1::bigint[])',
        [ids],
      );
      await client.query(
        `insert into core.priority_snapshot
           (region_id, edge_group_id, policy_version, computed_at, score, vulnerability_level, priority_category,
            score_breakdown, is_latest, is_demo)
         select $1, t.id, $2, $3, t.score, t.level, t.cat, t.breakdown::jsonb, true, t.demo
           from unnest($4::bigint[], $5::real[], $6::text[], $7::text[], $8::text[], $9::bool[])
                as t(id, score, level, cat, breakdown, demo)`,
        [regionId, active.version, now, ids, scores, levels, cats, breakdowns, demo],
      );
    }
    await client.query('commit');
    return { regionId, policyVersion: active.version, written: ids.length };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function recomputeAllRegions(
  pool: Pool,
  now = new Date(),
): Promise<{ ok: RecomputeResult[]; failed: { regionId: number; reason: string }[] }> {
  const { rows } = await pool.query<{ id: string }>('select id from core.region order by id');
  const ok: RecomputeResult[] = [];
  const failed: { regionId: number; reason: string }[] = [];
  for (const r of rows) {
    try {
      ok.push(await recomputePriorities(pool, Number(r.id), { now }));
    } catch (e) {
      failed.push({ regionId: Number(r.id), reason: e instanceof Error ? e.message : 'unknown' });
    }
  }
  return { ok, failed };
}

export async function pruneUsageAndSnapshots(
  pool: Pool,
  now = new Date(),
): Promise<{ usageDeleted: number; snapshotsDeleted: number }> {
  const today = koreaToday(now);
  const usage = await pool.query('delete from core.usage_daily_edge where day < $1::date', [
    daysAgo(today, 400),
  ]);
  const snaps = await pool.query(
    `delete from core.priority_snapshot s
      where not s.is_latest and s.computed_at < $1::timestamptz
        and s.id <> (select s2.id from core.priority_snapshot s2
                      where s2.edge_group_id = s.edge_group_id
                        and (s2.computed_at at time zone 'Asia/Seoul')::date = (s.computed_at at time zone 'Asia/Seoul')::date
                      order by s2.computed_at desc, s2.id desc limit 1)`,
    [new Date(now.getTime() - 90 * 86_400_000)],
  );
  return { usageDeleted: usage.rowCount ?? 0, snapshotsDeleted: snaps.rowCount ?? 0 };
}
