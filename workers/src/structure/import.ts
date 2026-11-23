import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { activeThresholds } from '../lib/policy.ts';
import {
  refreshConstraintFlags,
  writePublicEvidence,
  type PublicEvidenceDraft,
} from '../lib/public-evidence.ts';
import { ROADWAY_HIGHWAYS } from '../sidewalk/import.ts';
import {
  structureDigest,
  type StructureKind,
  type StructureRecord,
  type StructureSidewalk,
} from './parse.ts';

export const STRUCTURE_JOB = 'structure_evidence';
export const STRUCTURE_DEFAULT_SOURCE_KEY = 'ngii_structure';
export const STRUCTURE_MIN_INSIDE_M = 30;
export const STRUCTURE_MIN_INSIDE_RATIO = 0.5;
export const STRUCTURE_VALID_MONTHS = 12;
const KEY = /^[a-z][a-z0-9_]{1,40}$/;

export interface StructureImportInput {
  regionCode: string;
  structures: StructureRecord[];
  tunnelWayIds: number[];
  bridgeWayIds: number[];
  observedAt: string;
  srid?: number;
  sourceKey?: string;
  minInsideM?: number;
  minInsideRatio?: number;
  apply?: boolean;
  now?: Date;
}

export interface StructurePreviewItem {
  ufid: string;
  name: string | null;
  kind: StructureKind;
  sidewalk: StructureSidewalk;
  lengthM: number | null;
  inside: boolean;
  targeted: boolean;
  lat: number | null;
  lng: number | null;
  evidenceEdges: number;
  evidenceLengthM: number;
  shortEdges: number;
  untaggedRoadwayEdges: number;
  pedestrianEdges: number;
}

export interface StructureImportSummary {
  structures: number;
  outside_area: number;
  in_area: number;
  by_kind: Record<StructureKind, number>;
  by_sidewalk: Record<StructureSidewalk, number>;
  sidewalk_rule: 'NO_ONLY';
  targeted_structures: number;
  matched_structures: number;
  evidence_edges: number;
  evidence_length_m: number;
  short_edges: number;
  untagged_roadway_edges: number;
  pedestrian_edges: number;
  tunnel_way_ids: number;
  bridge_way_ids: number;
  superseded: number;
  withdrawn: number;
}

export interface StructureImportResult {
  status: 'DRY_RUN' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number | null;
  error?: string;
  sourceKey: string;
  summary?: StructureImportSummary;
  items?: StructurePreviewItem[];
}

const addMonths = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export function structureChecksum(
  regionCode: string,
  sourceKey: string,
  input: Pick<
    StructureImportInput,
    'structures' | 'tunnelWayIds' | 'bridgeWayIds' | 'observedAt' | 'srid'
  >,
  minInsideM: number,
  minInsideRatio: number,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        regionCode,
        sourceKey,
        input.structures.map(structureDigest).sort(),
        input.tunnelWayIds,
        input.bridgeWayIds,
        input.observedAt,
        input.srid ?? 5179,
        'NO_ONLY',
        minInsideM,
        minInsideRatio,
      ]),
    )
    .digest('hex');
}

async function ensureDataSource(c: PoolClient, key: string): Promise<number> {
  await c.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, '입체교차부(지하차도·고가차도) — 보도 없는 구조물 차도', '국토지리정보원 연속수치지도 입체교차부(N3A_A0090000)',
             '공공누리 제1유형(출처 표시) — 자료마다 확인', 'https://map.ngii.go.kr', 'manual', false)
     on conflict (key) do nothing`,
    [key],
  );
  const { rows } = await c.query<{ id: string }>('select id from ops.data_source where key = $1', [
    key,
  ]);
  return Number(rows[0]!.id);
}

interface MatchRow {
  ufid: string;
  edge_id: string;
  length_m: number;
  inside_m: number;
  roadway: boolean;
  tagged: boolean;
}

export async function importStructureEvidence(
  pool: Pool,
  input: StructureImportInput,
): Promise<StructureImportResult> {
  const sourceKey = input.sourceKey ?? STRUCTURE_DEFAULT_SOURCE_KEY;
  if (!KEY.test(sourceKey)) throw new Error('bad source key');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.observedAt)) throw new Error('bad observed-at');
  const minInsideM = input.minInsideM ?? STRUCTURE_MIN_INSIDE_M;
  const minRatio = input.minInsideRatio ?? STRUCTURE_MIN_INSIDE_RATIO;
  const srid = input.srid ?? 5179;
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  if (input.structures.length === 0)
    return { status: 'FAILED', ingestRunId: null, error: 'no-structures', sourceKey };

  const th = await activeThresholds(pool);
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '15min'`);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [
      `${STRUCTURE_JOB}:${regionId}:${sourceKey}`,
    ]);
    const recs = input.structures;
    await c.query(
      `create temp table tmp_structure (
         ufid text primary key, kind text, geom geometry(MultiPolygon, 4326), inside boolean) on commit drop`,
    );
    await c.query(
      `insert into tmp_structure (ufid, kind, geom)
       select u, k, st_multi(st_collectionextract(st_makevalid(st_transform(st_setsrid(st_geomfromtext(w), $4), 4326)), 3))
         from unnest($1::text[], $2::text[], $3::text[]) as t(u, k, w)`,
      [recs.map((r) => r.ufid), recs.map((r) => r.kind), recs.map((r) => r.wkt), srid],
    );
    await c.query(
      `update tmp_structure t set inside = st_dwithin(g.boundary::geography, t.geom::geography, g.service_buffer_m)
         from core.region g where g.id = $1`,
      [regionId],
    );
    const meta = new Map(
      (
        await c.query<{ ufid: string; inside: boolean; lat: number | null; lng: number | null }>(
          `select ufid, coalesce(inside, false) as inside,
                  st_y(st_pointonsurface(geom)) as lat, st_x(st_pointonsurface(geom)) as lng
             from tmp_structure`,
        )
      ).rows.map((r) => [r.ufid, r]),
    );
    const match = await c.query<MatchRow>(
      `select s.ufid, e.id as edge_id, e.length_m,
              st_length(st_collectionextract(st_intersection(e.geom, s.geom), 2)::geography) as inside_m,
              (not e.is_crossing and e.highway <> 'living_street' and e.highway = any($2::text[])) as roadway,
              case when s.kind = 'UNDERPASS' then e.osm_way_id = any($3::bigint[])
                   else e.osm_way_id = any($4::bigint[]) end as tagged
         from tmp_structure s
         join core.ped_edge e on e.region_id = $1 and e.geom && s.geom and st_intersects(e.geom, s.geom)
        where s.inside
        order by e.id, s.ufid`,
      [regionId, [...ROADWAY_HIGHWAYS], input.tunnelWayIds, input.bridgeWayIds],
    );
    const byUfid = new Map(recs.map((r) => [r.ufid, r]));
    const targeted = (r: StructureRecord) => r.sidewalk === 'NO';
    const owner = new Map<number, { ufid: string; insideM: number; lengthM: number }>();
    const counts = new Map<string, { short: number; untagged: number; ped: number }>();
    const cnt = (u: string) =>
      counts.get(u) ?? counts.set(u, { short: 0, untagged: 0, ped: 0 }).get(u)!;
    for (const m of match.rows) {
      const insideM = Number(m.inside_m);
      if (insideM < 1) continue;
      if (!m.roadway) {
        cnt(m.ufid).ped += 1;
        continue;
      }
      if (!m.tagged) {
        cnt(m.ufid).untagged += 1;
        continue;
      }
      if (!(insideM >= minInsideM || insideM >= minRatio * Number(m.length_m))) {
        cnt(m.ufid).short += 1;
        continue;
      }
      if (!targeted(byUfid.get(m.ufid)!)) continue;
      const edgeId = Number(m.edge_id);
      const prev = owner.get(edgeId);
      if (!prev || insideM > prev.insideM)
        owner.set(edgeId, { ufid: m.ufid, insideM, lengthM: Number(m.length_m) });
    }
    const validUntil = addMonths(input.observedAt, STRUCTURE_VALID_MONTHS);
    const drafts: PublicEvidenceDraft[] = [...owner.entries()]
      .map(([edgeId, o]) => ({
        edgeId,
        ref: o.ufid,
        attribute: 'PASSABLE' as const,
        status: 'CONFIRMED_VIOLATION' as const,
        valueNum: null,
        valueText: null,
        observedAt: input.observedAt,
        validUntil,
      }))
      .sort((a, b) => a.edgeId - b.edgeId);
    const own = new Map<string, { edges: number; len: number }>();
    for (const o of owner.values()) {
      const x = own.get(o.ufid) ?? { edges: 0, len: 0 };
      x.edges += 1;
      x.len += o.lengthM;
      own.set(o.ufid, x);
    }
    const items: StructurePreviewItem[] = recs.map((r) => {
      const m = meta.get(r.ufid);
      const k = counts.get(r.ufid);
      const o = own.get(r.ufid);
      return {
        ufid: r.ufid,
        name: r.name,
        kind: r.kind,
        sidewalk: r.sidewalk,
        lengthM: r.lengthM,
        inside: !!m?.inside,
        targeted: targeted(r),
        lat: m?.lat ?? null,
        lng: m?.lng ?? null,
        evidenceEdges: o?.edges ?? 0,
        evidenceLengthM: Math.round(o?.len ?? 0),
        shortEdges: k?.short ?? 0,
        untaggedRoadwayEdges: k?.untagged ?? 0,
        pedestrianEdges: k?.ped ?? 0,
      };
    });
    const inArea = items.filter((i) => i.inside);
    const tally = <K extends string>(keys: readonly K[], f: (i: StructurePreviewItem) => K) =>
      Object.fromEntries(keys.map((k) => [k, inArea.filter((i) => f(i) === k).length])) as Record<
        K,
        number
      >;
    const summary: StructureImportSummary = {
      structures: recs.length,
      outside_area: recs.length - inArea.length,
      in_area: inArea.length,
      by_kind: tally(['OVERPASS', 'UNDERPASS'] as const, (i) => i.kind),
      by_sidewalk: tally(['YES', 'NO', 'UNKNOWN'] as const, (i) => i.sidewalk),
      sidewalk_rule: 'NO_ONLY',
      targeted_structures: inArea.filter((i) => i.targeted).length,
      matched_structures: inArea.filter((i) => i.evidenceEdges > 0).length,
      evidence_edges: drafts.length,
      evidence_length_m: Math.round([...owner.values()].reduce((s, o) => s + o.lengthM, 0)),
      short_edges: inArea.reduce((s, i) => s + i.shortEdges, 0),
      untagged_roadway_edges: inArea.reduce((s, i) => s + i.untaggedRoadwayEdges, 0),
      pedestrian_edges: inArea.reduce((s, i) => s + i.pedestrianEdges, 0),
      tunnel_way_ids: input.tunnelWayIds.length,
      bridge_way_ids: input.bridgeWayIds.length,
      superseded: 0,
      withdrawn: 0,
    };
    if (!input.apply) {
      await c.query('rollback');
      return { status: 'DRY_RUN', ingestRunId: null, sourceKey, summary, items };
    }
    if (drafts.length === 0) {
      await c.query('rollback');
      return {
        status: 'FAILED',
        ingestRunId: null,
        error: 'no-matched-roadway-edges',
        sourceKey,
        summary,
        items,
      };
    }

    const sourceId = await ensureDataSource(c, sourceKey);
    const sha = structureChecksum(input.regionCode, sourceKey, input, minInsideM, minRatio);
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [sourceId, STRUCTURE_JOB, now],
    );
    const runId = Number(run.rows[0]!.id);
    const last = await c.query<{ sha: string | null }>(
      `select stats->>'input_sha' as sha from ops.ingest_run
        where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
        order by finished_at desc nulls last, id desc limit 1`,
      [sourceId, STRUCTURE_JOB, input.regionCode],
    );
    if (last.rows[0]?.sha === sha) {
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify({ region: input.regionCode, input_sha: sha })],
      );
      await c.query('commit');
      return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId, sourceKey };
    }
    const written = await writePublicEvidence(c, {
      regionId,
      prefix: `data_source:${sourceKey}:`,
      drafts,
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
          observed_at: input.observedAt,
          min_inside_m: minInsideM,
          min_inside_ratio: minRatio,
          ...summary,
        }),
      ],
    );
    await c.query('commit');
    await refreshConstraintFlags(pool);
    return { status: 'SUCCEEDED', ingestRunId: runId, sourceKey, summary, items };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
