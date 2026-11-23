import type { Pool, PoolClient } from 'pg';
import { activeThresholds } from '../lib/policy.ts';
import { refreshConstraintFlags, writePublicEvidence } from '../lib/public-evidence.ts';
import { sidewalkChecksum, type SidewalkFeature } from './parse.ts';

export const SIDEWALK_JOB = 'sidewalk_import';
export const SIDEWALK_DEFAULT_SOURCE_KEY = 'ngii_sidewalk';
export const SIDEWALK_TOLERANCE_M = 3;
export const SIDEWALK_ROAD_TOLERANCE_M = 15;
export const SIDEWALK_MIN_COVERAGE = 0.6;
export const SIDEWALK_MAX_ANGLE_DEG = 30;
export const SIDEWALK_VALID_MONTHS = 12;
export const PEDESTRIAN_HIGHWAYS = new Set(['footway', 'path', 'pedestrian', 'corridor']);
export const ROADWAY_HIGHWAYS = new Set([
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'road',
]);
const COARSE_DEG = 0.0006;
const MIN_DIRECTION_LEN_M = 3;
const KEY = /^[a-z][a-z0-9_]{1,40}$/;

export interface SidewalkMatch {
  edgeId: number;
  highway: string;
  row: number;
  ref: string;
  coverage: number;
  angleDeg: number | null;
}

export interface SidewalkDraft {
  edgeId: number;
  ref: string;
  attribute: 'PASSABLE' | 'WIDTH' | 'SURFACE';
  status: 'CONFIRMED_OK' | 'CONFIRMED_VIOLATION';
  valueNum: number | null;
  valueText: string | null;
}

const addMonths = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export function sidewalkDrafts(
  match: Pick<SidewalkMatch, 'edgeId' | 'highway' | 'ref'>,
  feature: Pick<SidewalkFeature, 'widthM' | 'surface'>,
  minWidthM: number,
): SidewalkDraft[] {
  const base = { edgeId: match.edgeId, ref: match.ref };
  const out: SidewalkDraft[] = [
    { ...base, attribute: 'PASSABLE', status: 'CONFIRMED_OK', valueNum: null, valueText: null },
  ];
  if (
    feature.widthM !== null &&
    feature.widthM < minWidthM &&
    PEDESTRIAN_HIGHWAYS.has(match.highway)
  )
    out.push({
      ...base,
      attribute: 'WIDTH',
      status: 'CONFIRMED_VIOLATION',
      valueNum: feature.widthM,
      valueText: null,
    });
  if (feature.surface && !ROADWAY_HIGHWAYS.has(match.highway))
    out.push({
      ...base,
      attribute: 'SURFACE',
      status: 'CONFIRMED_OK',
      valueNum: null,
      valueText: feature.surface,
    });
  return out;
}

export interface SidewalkImportInput {
  regionCode: string;
  features: SidewalkFeature[];
  srid: number;
  observedAt: string;
  sourceKey?: string;
  sourceName?: string;
  toleranceM?: number;
  roadToleranceM?: number;
  apply?: boolean;
  now?: Date;
}

export interface SidewalkImportSummary {
  features: number;
  outside_area: number;
  in_area: number;
  matched_features: number;
  unmatched_features: number;
  matched_edges: number;
  matched_roadway_edges: number;
  rejected_by_angle: number;
  evidence: { PASSABLE: number; WIDTH: number; SURFACE: number };
  width_known_features: number;
  superseded: number;
  withdrawn: number;
}

export interface SidewalkImportResult {
  status: 'DRY_RUN' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number | null;
  error?: string;
  sourceKey: string;
  acceptedForOk?: boolean;
  summary?: SidewalkImportSummary;
}

async function ensureDataSource(
  db: PoolClient,
  key: string,
  name: string,
): Promise<{ id: number; accepted: boolean }> {
  await db.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, $2, '국토지리정보원 수치지형도 v2.0 인도(보도) 또는 같은 형식의 시 보도 자료',
             '공공누리 제1유형(출처 표시) — 자료마다 확인', 'https://map.ngii.go.kr', 'manual', false)
     on conflict (key) do nothing`,
    [key, name],
  );
  const { rows } = await db.query<{ id: string; accepted_for_ok: boolean }>(
    'select id, accepted_for_ok from ops.data_source where key = $1',
    [key],
  );
  return { id: Number(rows[0]!.id), accepted: rows[0]!.accepted_for_ok };
}

async function matchInTx(
  c: PoolClient,
  regionId: number,
  input: SidewalkImportInput,
): Promise<{ inArea: Set<number>; matches: SidewalkMatch[]; rejectedByAngle: number }> {
  const tol = input.toleranceM ?? SIDEWALK_TOLERANCE_M;
  const roadTol = input.roadToleranceM ?? SIDEWALK_ROAD_TOLERANCE_M;
  await c.query(
    `create temp table tmp_sidewalk (
       row int primary key, ref text not null, shape text not null, width_m float8,
       geom geometry, area geometry, inside boolean
     ) on commit drop`,
  );
  const f = input.features;
  await c.query(
    `insert into tmp_sidewalk (row, ref, shape, width_m, geom)
     select r, ref, shape, w, st_transform(st_geomfromtext(wkt, $6::int), 4326)
       from unnest($1::int[], $2::text[], $3::text[], $4::float8[], $5::text[]) as t(r, ref, shape, w, wkt)`,
    [
      f.map((x) => x.row),
      f.map((x) => x.ref),
      f.map((x) => x.shape),
      f.map((x) => x.widthM),
      f.map((x) => x.wkt),
      input.srid,
    ],
  );
  await c.query(
    `update tmp_sidewalk t
        set inside = st_dwithin(g.boundary::geography, t.geom::geography, g.service_buffer_m),
            area = case when t.shape = 'AREA' then st_makevalid(st_transform(t.geom, 5186))
                        else st_buffer(st_transform(t.geom, 5186), least(coalesce(t.width_m / 2, 1.0), 25)) end
       from core.region g where g.id = $1`,
    [regionId],
  );
  await c.query('create index on tmp_sidewalk using gist (geom)');
  await c.query('analyze tmp_sidewalk');
  const inside = await c.query<{ row: number }>('select row from tmp_sidewalk where inside');
  const { rows } = await c.query<{
    edge_id: string;
    highway: string;
    row: number;
    ref: string;
    coverage: number;
    angle_deg: number | null;
  }>(
    `with cand as (
       select e.id as edge_id, e.highway, t.row, t.ref, st_transform(e.geom, 5186) as eg, t.area,
              case when e.highway = any($5::text[]) then $6::float8 else $2::float8 end as band
         from tmp_sidewalk t
         join core.ped_edge e
           on e.region_id = $1 and not e.is_crossing and e.geom && st_expand(t.geom, $4)
        where t.inside
     ), scored as (
       select edge_id, highway, row, ref, eg, area, band, st_length(eg) as len,
              st_length(st_intersection(eg, st_buffer(area, band))) / nullif(st_length(eg), 0) as coverage
         from cand
     ), oriented as (
       select s.*, st_orientedenvelope(st_intersection(s.area, st_buffer(s.eg, greatest(10, s.band + 5)))) as env
         from scored s where s.coverage >= $3
     ), corners as (
       select o.*,
              case when st_geometrytype(env) = 'ST_Polygon' then st_pointn(st_exteriorring(env), 1) end as p1,
              case when st_geometrytype(env) = 'ST_Polygon' then st_pointn(st_exteriorring(env), 2) end as p2,
              case when st_geometrytype(env) = 'ST_Polygon' then st_pointn(st_exteriorring(env), 3) end as p3
         from oriented o
     ), axes as (
       -- 보도 조각의 긴 변 방향(sa)과 간선 방향(ea). 정사각형에 가까우면(긴 변 < 짧은 변 × 1.5) 방향을 따지지 않는다.
       select k.*,
              st_azimuth(st_startpoint(eg), st_endpoint(eg)) as ea,
              case when st_distance(p1, p2) >= st_distance(p2, p3) then st_azimuth(p1, p2) else st_azimuth(p2, p3) end as sa,
              greatest(st_distance(p1, p2), st_distance(p2, p3))
                >= 1.5 * least(st_distance(p1, p2), st_distance(p2, p3)) as elongated
         from corners k
     ), angles as (
       -- 방향 차(0~90°, 선의 앞뒤는 같다): d = |ea − sa| mod π, angle = min(d, π − d).
       select edge_id, highway, row, ref, coverage,
              case when len < ${MIN_DIRECTION_LEN_M} or p1 is null or ea is null or sa is null or not elongated then null
                   else degrees(least(d, pi() - d)) end as angle_deg
         from (select a.*, abs(a.ea - a.sa) - pi() * floor(abs(a.ea - a.sa) / pi()) as d from axes a) z
     )
     select edge_id, highway, row, ref, coverage, angle_deg from angles order by edge_id, coverage desc, row`,
    [regionId, tol, SIDEWALK_MIN_COVERAGE, COARSE_DEG, [...ROADWAY_HIGHWAYS], roadTol],
  );
  const best = new Map<number, SidewalkMatch>();
  const angleRejected = new Set<number>();
  for (const r of rows) {
    const edgeId = Number(r.edge_id);
    if (r.angle_deg !== null && r.angle_deg > SIDEWALK_MAX_ANGLE_DEG) {
      angleRejected.add(edgeId);
      continue;
    }
    if (best.has(edgeId)) continue;
    best.set(edgeId, {
      edgeId,
      highway: r.highway,
      row: r.row,
      ref: r.ref,
      coverage: r.coverage,
      angleDeg: r.angle_deg,
    });
  }
  for (const id of best.keys()) angleRejected.delete(id);
  return {
    inArea: new Set(inside.rows.map((r) => r.row)),
    matches: [...best.values()],
    rejectedByAngle: angleRejected.size,
  };
}

export async function importSidewalks(
  pool: Pool,
  input: SidewalkImportInput,
): Promise<SidewalkImportResult> {
  const sourceKey = input.sourceKey ?? SIDEWALK_DEFAULT_SOURCE_KEY;
  if (!KEY.test(sourceKey)) throw new Error('bad source key');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.observedAt)) throw new Error('bad observedAt');
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  if (input.features.length === 0)
    return { status: 'FAILED', ingestRunId: null, error: 'no-valid-features', sourceKey };

  const th = await activeThresholds(pool);
  const byRow = new Map(input.features.map((f) => [f.row, f]));
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '15min'`);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [
      `${SIDEWALK_JOB}:${regionId}:${sourceKey}`,
    ]);
    const m = await matchInTx(c, regionId, input);
    const drafts = m.matches.flatMap((x) => sidewalkDrafts(x, byRow.get(x.row)!, th.minWidthM));
    const count = (a: SidewalkDraft['attribute']) => drafts.filter((d) => d.attribute === a).length;
    const matchedRows = new Set(m.matches.map((x) => x.row));
    const summary: SidewalkImportSummary = {
      features: input.features.length,
      outside_area: input.features.length - m.inArea.size,
      in_area: m.inArea.size,
      matched_features: matchedRows.size,
      unmatched_features: m.inArea.size - matchedRows.size,
      matched_edges: m.matches.length,
      matched_roadway_edges: m.matches.filter((x) => ROADWAY_HIGHWAYS.has(x.highway)).length,
      rejected_by_angle: m.rejectedByAngle,
      evidence: { PASSABLE: count('PASSABLE'), WIDTH: count('WIDTH'), SURFACE: count('SURFACE') },
      width_known_features: input.features.filter((f) => f.widthM !== null).length,
      superseded: 0,
      withdrawn: 0,
    };
    if (!input.apply) {
      await c.query('rollback');
      const src = await pool.query<{ accepted_for_ok: boolean }>(
        'select accepted_for_ok from ops.data_source where key = $1',
        [sourceKey],
      );
      return {
        status: 'DRY_RUN',
        ingestRunId: null,
        sourceKey,
        acceptedForOk: src.rows[0]?.accepted_for_ok ?? false,
        summary,
      };
    }

    const src = await ensureDataSource(c, sourceKey, input.sourceName ?? '보도(인도) 공간자료');
    const sha = sidewalkChecksum(
      input.regionCode,
      sourceKey,
      input.srid,
      input.observedAt,
      input.features,
      {
        toleranceM: input.toleranceM ?? SIDEWALK_TOLERANCE_M,
        roadToleranceM: input.roadToleranceM ?? SIDEWALK_ROAD_TOLERANCE_M,
      },
    );
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [src.id, SIDEWALK_JOB, now],
    );
    const runId = Number(run.rows[0]!.id);
    const last = await c.query<{ sha: string | null }>(
      `select stats->>'input_sha' as sha from ops.ingest_run
        where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
        order by finished_at desc nulls last, id desc limit 1`,
      [src.id, SIDEWALK_JOB, input.regionCode],
    );
    if (last.rows[0]?.sha === sha) {
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify({ region: input.regionCode, input_sha: sha })],
      );
      await c.query('commit');
      return {
        status: 'SKIPPED_DUPLICATE',
        ingestRunId: runId,
        sourceKey,
        acceptedForOk: src.accepted,
      };
    }

    const validUntil = addMonths(input.observedAt, SIDEWALK_VALID_MONTHS);
    const written = await writePublicEvidence(c, {
      regionId,
      prefix: `data_source:${sourceKey}:`,
      drafts: drafts.map((d) => ({ ...d, observedAt: input.observedAt, validUntil })),
      withdrawnAt: input.observedAt,
      policyVersion: th.version,
    });
    summary.superseded = written.superseded;
    summary.withdrawn = written.withdrawn;
    await c.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3 where id = $1`,
      [
        runId,
        drafts.length,
        JSON.stringify({
          region: input.regionCode,
          input_sha: sha,
          srid: input.srid,
          observed_at: input.observedAt,
          tolerance_m: input.toleranceM ?? SIDEWALK_TOLERANCE_M,
          road_tolerance_m: input.roadToleranceM ?? SIDEWALK_ROAD_TOLERANCE_M,
          ...summary,
        }),
      ],
    );
    await c.query('commit');
    await refreshConstraintFlags(pool);
    return {
      status: 'SUCCEEDED',
      ingestRunId: runId,
      sourceKey,
      acceptedForOk: src.accepted,
      summary,
    };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
