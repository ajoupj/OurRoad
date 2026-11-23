import {
  type JobName,
  OPS_STALE_MONTHS,
  policyRuleViolations,
  type JobRunMode,
  type MetaDataSourcesResponse,
  type OpsDataSourcesResponse,
  type OpsJob,
  type OpsJobRunResponse,
  type OpsJobsResponse,
  type OpsPoliciesResponse,
  type OpsPolicyCreatedResponse,
  type OpsPolicyCreateRequest,
  PolicyValues,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pruneUsageAndSnapshots, recomputeAllRegions } from '../priority/recompute.ts';
import { ProblemError } from '../platform/problem.ts';
import { writeAudit } from './audit.ts';
import { ipHashOf } from './guard.ts';

export const JOB_CATALOG: { id: string; name: JobName; mode: JobRunMode; hint?: string }[] = [
  { id: 'JOB-01', name: 'osm_import', mode: 'none' },
  { id: 'JOB-02', name: 'crossings_import', mode: 'none' },
  { id: 'JOB-03', name: 'facilities_import', mode: 'none' },
  { id: 'JOB-04', name: 'field_survey_import', mode: 'none' },
  {
    id: 'JOB-05',
    name: 'gbis_reference_sync',
    mode: 'manual',
    hint: '매일 04:00 작업자가 자동 실행. 바로 하려면 작업자에서 `pnpm -F @modu/workers gbis:sync <지역 코드>`',
  },
  {
    id: 'JOB-06',
    name: 'satellite_lst_ndvi',
    mode: 'manual',
    hint: '위성 배치는 수동 실행: `make satellite-run`(workers-py/satellite)',
  },
  {
    id: 'JOB-07',
    name: 'dem_reference',
    mode: 'manual',
    hint: '위성 배치는 수동 실행: `make satellite-run`(workers-py/satellite)',
  },
  { id: 'JOB-08', name: 'report_classify', mode: 'none' },
  { id: 'JOB-09', name: 'priority_recompute', mode: 'inline' },
  { id: 'JOB-10', name: 'usage_aggregate', mode: 'inline' },
  { id: 'JOB-11', name: 'evidence_freshness_sweep', mode: 'none' },
  { id: 'JOB-12', name: 'retention_cleanup', mode: 'none' },
];

const USED_FOR: Record<string, string[]> = {
  osm: ['NETWORK'],
  gbis_reference: ['TRANSIT'],
  fixture_public_ok: ['NETWORK_DEMO'],
  fixture_public_raw: ['NETWORK_DEMO'],
  demo_busroad_ok: ['NETWORK_DEMO'],
  demo_busroad_raw: ['NETWORK_DEMO'],
  landsat_c2_l2: ['ENV_HEAT'],
  sentinel2_l2a: ['ENV_GREEN'],
  cop_dem_glo30: ['ENV_TERRAIN'],
};

const staleSince = (now: Date) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - OPS_STALE_MONTHS);
  return d;
};
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function createOpsHandlers({
  pool,
  now,
  secret,
}: {
  pool: Pool;
  now: () => Date;
  secret: () => string | undefined;
}) {
  async function sourcesWithRuns() {
    const { rows } = await pool.query<{
      key: string;
      name: string;
      provider: string;
      license: string;
      refresh_policy: string | null;
      accepted_for_ok: boolean;
      last_success_at: Date | null;
      last_success_count: number | null;
      job_name: string | null;
      status: string | null;
      started_at: Date | null;
      finished_at: Date | null;
      record_count: number | null;
      error: string | null;
    }>(
      `select s.key, s.name, s.provider, s.license, s.refresh_policy, s.accepted_for_ok,
              ok.finished_at as last_success_at, ok.record_count as last_success_count,
              r.job_name, r.status, r.started_at, r.finished_at, r.record_count, r.error
         from ops.data_source s
         left join lateral (select finished_at, record_count from ops.ingest_run
                             where data_source_id = s.id and status in ('SUCCEEDED', 'SKIPPED_DUPLICATE')
                             order by finished_at desc nulls last, id desc limit 1) ok on true
         left join lateral (select job_name, status, started_at, finished_at, record_count, error from ops.ingest_run
                             where data_source_id = s.id order by started_at desc, id desc limit 1) r on true
        order by s.key`,
    );
    return rows;
  }

  async function dataSources(): Promise<OpsDataSourcesResponse> {
    const cut = staleSince(now());
    const rows = await sourcesWithRuns();
    return {
      sources: rows.map((r) => ({
        key: r.key,
        name: r.name,
        provider: r.provider,
        license: r.license,
        refresh_policy: r.refresh_policy,
        accepted_for_ok: r.accepted_for_ok,
        last_success_at: iso(r.last_success_at),
        last_run: r.job_name
          ? {
              job_name: r.job_name,
              status: r.status!,
              started_at: r.started_at!.toISOString(),
              finished_at: iso(r.finished_at),
              record_count: r.record_count,
              error: r.error ? r.error.slice(0, 120) : null,
            }
          : null,
        stale: r.last_success_at !== null && r.last_success_at < cut,
      })),
    };
  }

  async function publicSources(
    _req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<MetaDataSourcesResponse> {
    const cut = staleSince(now());
    const demoInUse = (
      await pool.query<{ used: boolean }>(
        `select exists (select 1 from core.ped_edge pe join core.region r on r.id = pe.region_id
                         where r.is_active and pe.is_demo) as used`,
      )
    ).rows[0]!.used;
    const rows = (await sourcesWithRuns()).filter(
      (r) => demoInUse || !(USED_FOR[r.key] ?? []).includes('NETWORK_DEMO'),
    );
    const sat = await pool.query<{ collection: string; observed: string; first: string }>(
      `with v as (select distinct on (collection) collection, processing_version from core.satellite_scene
                   order by collection, acquired_at desc)
       select s.collection,
              to_char(max(s.acquired_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as observed,
              to_char(min(s.acquired_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as first
         from core.satellite_scene s join v using (collection, processing_version)
        group by s.collection order by s.collection`,
    );
    reply.header('cache-control', 'public, max-age=300');
    return {
      sources: rows.map((r) => ({
        key: r.key,
        name: r.name,
        provider: r.provider,
        license: r.license,
        fetched_at: iso(r.last_success_at),
        record_count: r.last_success_count,
        used_for: USED_FOR[r.key] ?? ['OTHER'],
        stale: r.last_success_at !== null && r.last_success_at < cut,
      })),
      satellite: sat.rows.map((s) => ({
        collection: s.collection,
        observed_date: s.observed,
        composite_period: s.first !== s.observed ? `${s.first}/${s.observed}` : null,
      })),
      processors: [
        {
          key: 'report_vision_ai',
          provider: '결정 전',
          used_for: ['REPORT_CLASSIFY'],
          input: 'BLURRED_PHOTO',
        },
        {
          key: 'device_ai',
          provider: 'YOLOX(Apache-2.0)',
          used_for: ['REPORT_HINT'],
          input: 'ON_DEVICE',
        },
      ],
    };
  }

  async function queueCounts(
    queue: string,
  ): Promise<{ depth: number | null; dead: number | null }> {
    try {
      const { rows } = await pool.query<{ depth: string; dead: string }>(
        `select count(*) filter (where state in ('created', 'retry', 'active')) as depth,
                count(*) filter (where state = 'failed') as dead
           from pgboss.job where name = $1`,
        [queue],
      );
      return { depth: Number(rows[0]!.depth), dead: Number(rows[0]!.dead) };
    } catch {
      return { depth: null, dead: null };
    }
  }

  async function jobs(): Promise<OpsJobsResponse> {
    const runs = await pool.query<{
      job_name: string;
      status: string;
      started_at: Date;
      error: string | null;
    }>(
      `select distinct on (job_name) job_name, status, started_at, error
         from ops.ingest_run order by job_name, started_at desc, id desc`,
    );
    const byName = new Map(runs.rows.map((r) => [r.job_name, r]));
    const snap = await pool.query<{ at: Date | null }>(
      'select max(computed_at) as at from core.priority_snapshot',
    );
    const out: OpsJob[] = [];
    for (const j of JOB_CATALOG) {
      const r = byName.get(j.name);
      let lastAt = r?.started_at ?? null;
      let lastStatus = r?.status ?? null;
      if (j.name === 'priority_recompute' && snap.rows[0]?.at) {
        lastAt = snap.rows[0].at;
        lastStatus = 'SUCCEEDED';
      }
      const q =
        j.name === 'report_classify' || j.name === 'gbis_reference_sync'
          ? await queueCounts(j.name)
          : null;
      out.push({
        job_id: j.id,
        name: j.name,
        run_mode: j.mode,
        last_run_at: iso(lastAt),
        last_status: lastStatus,
        last_error: r?.error ? r.error.slice(0, 120) : null,
        queue_depth: q?.depth ?? null,
        dead_letter: q?.dead ?? null,
      });
    }
    const m = await pool.query<{
      blur_failed: string;
      pending: string;
      uncertain: string;
      judged: string;
    }>(
      `select (select count(*) from core.report_photo where blur_status = 'FAILED' and created_at > now() - interval '24 hours') as blur_failed,
              (select count(*) from core.report_photo where blur_status = 'PENDING') as pending,
              (select count(*) from core.report where ai_status = 'UNCERTAIN' and created_at > now() - interval '7 days') as uncertain,
              (select count(*) from core.report where ai_status in ('CLASSIFIED', 'UNCERTAIN') and created_at > now() - interval '7 days') as judged`,
    );
    const mm = m.rows[0]!;
    const judged = Number(mm.judged);
    return {
      jobs: out,
      report_classify: {
        blur_failed_24h: Number(mm.blur_failed),
        uncertain_ratio_7d:
          judged > 0 ? Math.round((Number(mm.uncertain) / judged) * 1000) / 1000 : null,
        quarantine_pending: Number(mm.pending),
      },
    };
  }

  async function run(req: FastifyRequest, reply: FastifyReply): Promise<OpsJobRunResponse> {
    const { jobName } = req.params as { jobName: JobName };
    const job = JOB_CATALOG.find((j) => j.name === jobName)!;
    if (job.mode === 'manual') {
      throw new ProblemError('conflict', { detail: `manual-only: ${job.hint ?? ''}` });
    }
    if (job.mode !== 'inline') {
      throw new ProblemError('conflict', { detail: 'not-available: 아직 만들지 않은 작업이에요' });
    }
    const lock = await pool.connect();
    let summary: string;
    try {
      const got = await lock.query<{ ok: boolean }>(
        `select pg_try_advisory_lock(hashtext('ops_job_run'), hashtext($1)) as ok`,
        [jobName],
      );
      if (!got.rows[0]!.ok) throw new ProblemError('conflict', { detail: 'already-running' });
      try {
        if (jobName === 'priority_recompute') {
          const r = await recomputeAllRegions(pool);
          if (r.failed.length > 0) throw new Error('priority recompute failed');
          summary = `지역 ${r.ok.length}곳 재계산`;
        } else {
          await pruneUsageAndSnapshots(pool);
          summary = '보관 기간이 지난 집계·이전 스냅샷 정리';
        }
      } finally {
        await lock.query(`select pg_advisory_unlock(hashtext('ops_job_run'), hashtext($1))`, [
          jobName,
        ]);
      }
    } finally {
      lock.release();
    }
    await writeAudit(pool, {
      actor: { id: req.admin!.id, role: req.admin!.role },
      action: 'JOB_RUN_REQUESTED',
      targetType: 'job',
      targetId: job.id,
      summary: { job: jobName, mode: 'inline' },
      ipHash: ipHashOf(secret(), req.ip),
      requestId: req.id,
    });
    reply.code(202);
    return { job: jobName, run_mode: 'inline', finished_at: now().toISOString(), summary };
  }

  async function policies(): Promise<OpsPoliciesResponse> {
    const { rows } = await pool.query<{
      version: string;
      based_on: string | null;
      reason: string;
      created_by: string | null;
      created_at: Date;
      is_active: boolean;
      values: unknown;
    }>(
      `select p.version, p.based_on, p.reason, u.name as created_by, p.created_at, p.is_active, p.values
         from ops.policy_version p left join core.admin_user u on u.id = p.created_by
        order by p.created_at desc, p.version desc`,
    );
    const active = rows.find((r) => r.is_active);
    const parsed = active ? PolicyValues.safeParse(active.values) : null;
    return {
      versions: rows.map((r) => ({
        version: r.version,
        based_on: r.based_on,
        reason: r.reason,
        created_by: r.created_by,
        created_at: r.created_at.toISOString(),
        is_active: r.is_active,
      })),
      active: active && parsed?.success ? { version: active.version, values: parsed.data } : null,
    };
  }

  async function createPolicy(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<OpsPolicyCreatedResponse> {
    const body = req.body as OpsPolicyCreateRequest;
    const violations = policyRuleViolations(body.values);
    if (violations.length)
      throw new ProblemError('validation-failed', { detail: violations.join('; ') });
    const t = now();
    const day = new Date(t.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
    const client = await pool.connect();
    try {
      await client.query('begin');
      const act = await client.query<{ version: string }>(
        'select version from ops.policy_version where is_active for update',
      );
      if (act.rows[0]?.version !== body.based_on) {
        throw new ProblemError('conflict', { detail: 'policy changed — reload' });
      }
      const seq = await client.query<{ n: number }>(
        `select coalesce(max(split_part(version, '.', 2)::int), 0) + 1 as n
           from ops.policy_version where split_part(version, '.', 1) = $1`,
        [day],
      );
      const version = `${day}.${seq.rows[0]!.n}`;
      await client.query('update ops.policy_version set is_active = false where is_active');
      await client.query(
        `insert into ops.policy_version (version, based_on, values, reason, created_by, created_at, is_active)
         values ($1, $2, $3, $4, $5, $6, true)`,
        [version, body.based_on, JSON.stringify(body.values), body.reason, req.admin!.id, t],
      );
      await writeAudit(client, {
        actor: { id: req.admin!.id, role: req.admin!.role },
        action: 'POLICY_CREATED',
        targetType: 'policy_version',
        targetId: version,
        summary: { based_on: body.based_on },
        ipHash: ipHashOf(secret(), req.ip),
        requestId: req.id,
      });
      await client.query('commit');
      reply.code(201);
      return { version, based_on: body.based_on };
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  return { dataSources, publicSources, jobs, run, policies, createPolicy };
}
