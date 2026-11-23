import { createHash } from 'node:crypto';
import type { ReferenceAreaKind } from '@modu/contracts';
import type { Pool } from 'pg';
import { ZONE_RADIUS_M, type AreaRecord } from './parse.ts';

export const AREA_JOB = 'reference_area_import';
export const AREA_SOURCE_KEY = 'reference_area';

export interface AreaImportInput {
  regionCode: string;
  records: AreaRecord[];
  defaultObservedAt: string;
  apply?: boolean;
  now?: Date;
}

export interface AreaImportSummary {
  read: number;
  in_area: number;
  by_kind: Partial<Record<ReferenceAreaKind, number>>;
  inserted: number;
  updated: number;
  deactivated: number;
}

export interface AreaImportResult {
  status: 'DRY_RUN' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number | null;
  error?: string;
  summary?: AreaImportSummary;
}

export async function importReferenceAreas(
  pool: Pool,
  input: AreaImportInput,
): Promise<AreaImportResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.defaultObservedAt)) throw new Error('bad observedAt');
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string; fp: string }>(
    `select id, md5(st_asbinary(boundary)) || ':' || service_buffer_m as fp
       from core.region where code = $1 and boundary is not null`,
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const regionFp = region.rows[0].fp;
  if (input.records.length === 0)
    return { status: 'FAILED', ingestRunId: null, error: 'no-records' };
  const recs = input.records;
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '5min'`);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${AREA_JOB}:${regionId}`]);
    await c.query(
      `create temp table tmp_area (ref text primary key, kind text, name text, stats jsonb, observed date, geom geometry(MultiPolygon, 4326))
       on commit drop`,
    );
    await c.query(
      `insert into tmp_area (ref, kind, name, stats, observed, geom)
       select t.ref, t.kind, t.name, t.stats::jsonb, t.observed::date,
              st_multi(case when t.poly is not null
                            then st_collectionextract(st_makevalid(st_setsrid(st_geomfromgeojson(t.poly), 4326)), 3)
                            else st_buffer(st_setsrid(st_makepoint(t.x, t.y), 4326)::geography, $8)::geometry end)
         from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::float8[], $9::float8[])
              as t(ref, kind, name, stats, observed, poly, x, y)
       on conflict (ref) do nothing`,
      [
        recs.map((r) => r.ref),
        recs.map((r) => r.kind),
        recs.map((r) => r.name),
        recs.map((r) => JSON.stringify(r.stats)),
        recs.map((r) => r.observedAt ?? input.defaultObservedAt),
        recs.map((r) => r.polygon),
        recs.map((r) => r.point?.lng ?? null),
        ZONE_RADIUS_M,
        recs.map((r) => r.point?.lat ?? null),
      ],
    );
    await c.query(
      `delete from tmp_area t using core.region g
        where g.id = $1 and not st_dwithin(g.boundary::geography, t.geom::geography, g.service_buffer_m)`,
      [regionId],
    );
    const inside = await c.query<{ kind: ReferenceAreaKind; n: string }>(
      'select kind, count(*) as n from tmp_area group by kind order by kind',
    );
    const byKind: AreaImportSummary['by_kind'] = {};
    for (const r of inside.rows) byKind[r.kind] = Number(r.n);
    const summary: AreaImportSummary = {
      read: recs.length,
      in_area: inside.rows.reduce((n, r) => n + Number(r.n), 0),
      by_kind: byKind,
      inserted: 0,
      updated: 0,
      deactivated: 0,
    };
    if (!input.apply) {
      await c.query('rollback');
      return { status: 'DRY_RUN', ingestRunId: null, summary };
    }
    await c.query(
      `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
       values ($1, '조사 우선순위 참고 영역(사고다발지역·보호구역)',
               '한국도로교통공단 사고다발지역 · 공공데이터포털 노인장애인보호구역(15034532)·어린이보호구역(15012891) 표준데이터',
               '공공데이터포털·도로교통공단 이용허락(확인 필요)', 'https://opendata.koroad.or.kr', 'manual', false)
       on conflict (key) do nothing`,
      [AREA_SOURCE_KEY],
    );
    const src = await c.query<{ id: string }>('select id from ops.data_source where key = $1', [
      AREA_SOURCE_KEY,
    ]);
    const sourceId = Number(src.rows[0]!.id);
    const sha = createHash('sha256')
      .update(
        JSON.stringify([
          `${input.regionCode}@${regionFp}`,
          [...recs].sort((a, b) => a.ref.localeCompare(b.ref)),
          input.defaultObservedAt,
        ]),
      )
      .digest('hex');
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [sourceId, AREA_JOB, now],
    );
    const runId = Number(run.rows[0]!.id);
    const last = await c.query<{ sha: string | null }>(
      `select stats->>'input_sha' as sha from ops.ingest_run
        where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
        order by finished_at desc nulls last, id desc limit 1`,
      [sourceId, AREA_JOB, input.regionCode],
    );
    if (last.rows[0]?.sha === sha) {
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify({ region: input.regionCode, input_sha: sha })],
      );
      await c.query('commit');
      return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId };
    }
    const up = await c.query<{ inserted: boolean }>(
      `insert into core.reference_area (region_id, kind, source_ref, name, geom, stats, observed_at, is_active)
       select $1, kind, ref, name, geom, stats, observed, true from tmp_area
       on conflict (region_id, source_ref) do update
         set kind = excluded.kind, name = excluded.name, geom = excluded.geom, stats = excluded.stats,
             observed_at = excluded.observed_at, is_active = true, updated_at = now()
       returning (xmax = 0) as inserted`,
      [regionId],
    );
    summary.inserted = up.rows.filter((r) => r.inserted).length;
    summary.updated = up.rows.length - summary.inserted;
    const kinds = [...new Set(recs.map((r) => r.kind))];
    const off = await c.query(
      `update core.reference_area a set is_active = false, updated_at = now()
        where a.region_id = $1 and a.is_active and a.kind = any($2::text[])
          and not exists (select 1 from tmp_area t where t.ref = a.source_ref)`,
      [regionId, kinds],
    );
    summary.deactivated = off.rowCount ?? 0;
    await c.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3 where id = $1`,
      [
        runId,
        up.rows.length,
        JSON.stringify({ region: input.regionCode, input_sha: sha, ...summary }),
      ],
    );
    await c.query('commit');
    return { status: 'SUCCEEDED', ingestRunId: runId, summary };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
