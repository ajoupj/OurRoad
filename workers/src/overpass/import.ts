import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { activeThresholds } from '../lib/policy.ts';
import {
  refreshConstraintFlags,
  writePublicEvidence,
  type PublicEvidenceDraft,
} from '../lib/public-evidence.ts';
import type { OverpassAccess, OverpassRecord } from './parse.ts';

export const OVERPASS_JOB = 'overpass_evidence';
export const OVERPASS_DEFAULT_SOURCE_KEY = 'std_overpass';
export const OVERPASS_RADIUS_M = 30;
export const OVERPASS_MAX_WAY_LENGTH_M = 200;
export const OVERPASS_VALID_MONTHS = 12;
export const PREVIEW_CONTEXT_M = 120;
export const PREVIEW_CANDIDATE_M = 400;
const KEY = /^[a-z][a-z0-9_]{1,40}$/;

type Line = [number, number][];

export interface OverpassImportInput {
  regionCode: string;
  records: OverpassRecord[];
  bridgeWayIds: number[];
  manualWays?: Record<string, number[]>;
  sourceKey?: string;
  radiusM?: number;
  maxWayLengthM?: number;
  apply?: boolean;
  withPreview?: boolean;
  now?: Date;
}

export interface OverpassWayMatch {
  wayId: number;
  distanceM: number;
  lengthM: number;
  edges: number;
  manual?: boolean;
}

export interface OverpassPreviewItem {
  row: number;
  ref: string;
  name: string;
  access: OverpassAccess;
  facilities: string;
  lat: number;
  lng: number;
  inside: boolean;
  ways: OverpassWayMatch[];
  skippedLongWays: OverpassWayMatch[];
  evidenceEdges: number;
  matchedLines?: Line[];
  contextLines?: Line[];
  candidates?: (OverpassWayMatch & { lines: Line[] })[];
  contextM?: number;
}

export interface OverpassImportSummary {
  overpasses: number;
  outside_area: number;
  in_area: number;
  by_access: Record<OverpassAccess, number>;
  matched_overpasses: number;
  manual_overpasses: number;
  unmatched_stairs_only: number;
  evidence_edges: number;
  evidence_length_m: number;
  skipped_long_ways: number;
  manual_ways_missing: number;
  bridge_way_ids: number;
  superseded: number;
  withdrawn: number;
}

export interface OverpassImportResult {
  status: 'DRY_RUN' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number | null;
  error?: string;
  sourceKey: string;
  summary?: OverpassImportSummary;
  items?: OverpassPreviewItem[];
}

const addMonths = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export function overpassChecksum(
  regionCode: string,
  sourceKey: string,
  records: readonly OverpassRecord[],
  bridgeWayIds: readonly number[],
  manualWays: Record<string, number[]>,
  radiusM: number,
  maxWayLengthM: number,
): string {
  const rows = [...records]
    .sort((a, b) => a.ref.localeCompare(b.ref))
    .map((r) => [r.ref, r.access, r.observedAt]);
  const manual = Object.keys(manualWays)
    .sort()
    .map((k) => [k, [...manualWays[k]!].sort((a, b) => a - b)]);
  return createHash('sha256')
    .update(
      JSON.stringify([regionCode, sourceKey, rows, bridgeWayIds, manual, radiusM, maxWayLengthM]),
    )
    .digest('hex');
}

async function ensureDataSource(c: PoolClient, key: string): Promise<number> {
  await c.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, '전국육교정보표준데이터', '공공데이터포털(지자체 제공)', '공공데이터포털 이용허락(확인 필요)',
             'https://www.data.go.kr/data/15025444/standard.do', 'manual', false)
     on conflict (key) do nothing`,
    [key],
  );
  const { rows } = await c.query<{ id: string }>('select id from ops.data_source where key = $1', [
    key,
  ]);
  return Number(rows[0]!.id);
}

const lines = (gj: string | null): Line[] => {
  if (!gj) return [];
  const g = JSON.parse(gj) as { type: string; coordinates: unknown; geometries?: unknown[] };
  if (g.type === 'LineString') return [g.coordinates as Line];
  if (g.type === 'MultiLineString') return g.coordinates as Line[];
  return [];
};

interface EdgeRow {
  row: number;
  way_id: string;
  dist: number;
  way_len: number;
  edge_id: string;
  length_m: number;
}

export async function importOverpassEvidence(
  pool: Pool,
  input: OverpassImportInput,
): Promise<OverpassImportResult> {
  const sourceKey = input.sourceKey ?? OVERPASS_DEFAULT_SOURCE_KEY;
  if (!KEY.test(sourceKey)) throw new Error('bad source key');
  const radiusM = input.radiusM ?? OVERPASS_RADIUS_M;
  const maxWay = input.maxWayLengthM ?? OVERPASS_MAX_WAY_LENGTH_M;
  const manualWays = input.manualWays ?? {};
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  if (input.records.length === 0)
    return { status: 'FAILED', ingestRunId: null, error: 'no-valid-records', sourceKey };

  const th = await activeThresholds(pool);
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '15min'`);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [
      `${OVERPASS_JOB}:${regionId}:${sourceKey}`,
    ]);
    const recs = input.records;
    await c.query(
      `create temp table tmp_overpass (row int primary key, geom geometry(Point, 4326), inside boolean) on commit drop`,
    );
    await c.query(
      `insert into tmp_overpass (row, geom)
       select r, st_setsrid(st_makepoint(x, y), 4326) from unnest($1::int[], $2::float8[], $3::float8[]) as t(r, x, y)`,
      [recs.map((r) => r.row), recs.map((r) => r.lng), recs.map((r) => r.lat)],
    );
    await c.query(
      `update tmp_overpass t set inside = st_dwithin(g.boundary::geography, t.geom::geography, g.service_buffer_m)
         from core.region g where g.id = $1`,
      [regionId],
    );
    const inside = new Set(
      (await c.query<{ row: number }>('select row from tmp_overpass where inside')).rows.map(
        (r) => r.row,
      ),
    );
    const auto = await c.query<EdgeRow>(
      `with near as (
         select t.row, e.osm_way_id, min(st_distance(e.geom::geography, t.geom::geography)) as dist
           from tmp_overpass t
           join core.ped_edge e
             on e.region_id = $1 and e.osm_way_id = any($2::bigint[]) and e.geom && st_expand(t.geom, $4)
          where t.inside and st_dwithin(e.geom::geography, t.geom::geography, $3)
          group by t.row, e.osm_way_id
       ), way_len as (
         select osm_way_id, sum(length_m) as way_len from core.ped_edge
          where region_id = $1 and osm_way_id in (select osm_way_id from near) group by osm_way_id
       )
       select n.row, n.osm_way_id as way_id, n.dist, w.way_len, e.id as edge_id, e.length_m
         from near n join way_len w using (osm_way_id)
         join core.ped_edge e on e.region_id = $1 and e.osm_way_id = n.osm_way_id
        order by n.row, n.dist, e.id`,
      [regionId, input.bridgeWayIds, radiusM, radiusM / 80_000],
    );
    const manualRows: EdgeRow[] = [];
    const manualRowsOf = new Set<number>();
    let manualMissing = 0;
    for (const r of recs) {
      const ids = manualWays[r.name];
      if (!ids?.length || !inside.has(r.row)) continue;
      const q = await c.query<EdgeRow>(
        `select $3::int as row, e.osm_way_id as way_id,
                st_distance(e.geom::geography, st_setsrid(st_makepoint($4, $5), 4326)::geography) as dist,
                (select sum(x.length_m) from core.ped_edge x where x.region_id = $1 and x.osm_way_id = e.osm_way_id) as way_len,
                e.id as edge_id, e.length_m
           from core.ped_edge e where e.region_id = $1 and e.osm_way_id = any($2::bigint[]) order by e.id`,
        [regionId, ids, r.row, r.lng, r.lat],
      );
      const found = new Set(q.rows.map((x) => Number(x.way_id)));
      manualMissing += ids.filter((id) => !found.has(id)).length;
      if (q.rows.length > 0) manualRowsOf.add(r.row);
      manualRows.push(...q.rows);
    }

    const byRecord = new Map(recs.map((r) => [r.row, r]));
    const owner = new Map<number, { row: number; rank: number; len: number }>();
    const ways = new Map<number, Map<number, OverpassWayMatch>>();
    const longWays = new Map<number, Map<number, OverpassWayMatch>>();
    const addWay = (
      target: Map<number, Map<number, OverpassWayMatch>>,
      r: EdgeRow,
      manual: boolean,
    ) => {
      const wayId = Number(r.way_id);
      const m = target.get(r.row) ?? new Map<number, OverpassWayMatch>();
      const w = m.get(wayId) ?? {
        wayId,
        distanceM: Math.round(r.dist * 10) / 10,
        lengthM: Math.round(r.way_len),
        edges: 0,
        ...(manual ? { manual: true } : {}),
      };
      w.distanceM = Math.min(w.distanceM, Math.round(r.dist * 10) / 10);
      w.edges += 1;
      m.set(wayId, w);
      target.set(r.row, m);
    };
    for (const r of manualRows) {
      addWay(ways, r, true);
      owner.set(Number(r.edge_id), { row: r.row, rank: -1, len: r.length_m });
    }
    for (const r of auto.rows) {
      if (manualRowsOf.has(r.row)) continue;
      if (r.way_len > maxWay) {
        addWay(longWays, r, false);
        continue;
      }
      addWay(ways, r, false);
      const edgeId = Number(r.edge_id);
      const prev = owner.get(edgeId);
      if (!prev || r.dist < prev.rank)
        owner.set(edgeId, { row: r.row, rank: r.dist, len: r.length_m });
    }
    const drafts: PublicEvidenceDraft[] = [];
    let evidenceLen = 0;
    const ownEdges = new Map<number, number[]>();
    for (const [edgeId, o] of owner) ownEdges.set(o.row, [...(ownEdges.get(o.row) ?? []), edgeId]);
    for (const [edgeId, o] of owner) {
      const rec = byRecord.get(o.row)!;
      if (rec.access !== 'STAIRS_ONLY') continue;
      drafts.push({
        edgeId,
        ref: rec.ref,
        attribute: 'STAIRS',
        status: 'CONFIRMED_VIOLATION',
        valueNum: null,
        valueText: null,
        observedAt: rec.observedAt,
        validUntil: addMonths(rec.observedAt, OVERPASS_VALID_MONTHS),
      });
      evidenceLen += o.len;
    }
    drafts.sort((a, b) => a.edgeId - b.edgeId);

    const byAccess: Record<OverpassAccess, number> = { STEP_FREE: 0, STAIRS_ONLY: 0, UNKNOWN: 0 };
    for (const r of recs) if (inside.has(r.row)) byAccess[r.access] += 1;
    const items: OverpassPreviewItem[] = recs.map((r) => ({
      row: r.row,
      ref: r.ref,
      name: r.name,
      access: r.access,
      facilities: r.facilities,
      lat: r.lat,
      lng: r.lng,
      inside: inside.has(r.row),
      ways: [...(ways.get(r.row)?.values() ?? [])],
      skippedLongWays: [...(longWays.get(r.row)?.values() ?? [])],
      evidenceEdges: r.access === 'STAIRS_ONLY' ? (ownEdges.get(r.row)?.length ?? 0) : 0,
    }));
    if (input.withPreview) {
      for (const it of items) {
        if (!it.inside) continue;
        const own = ownEdges.get(it.row) ?? [];
        const needsCandidates = it.access === 'STAIRS_ONLY' && it.ways.length === 0;
        const contextM = needsCandidates ? PREVIEW_CANDIDATE_M : PREVIEW_CONTEXT_M;
        const g = await c.query<{ matched: string | null; context: string | null }>(
          `select
             (select st_asgeojson(st_collect(geom), 7) from core.ped_edge where id = any($1::bigint[])) as matched,
             (select st_asgeojson(st_collect(e.geom), 7) from core.ped_edge e
               where e.region_id = $2 and not (e.id = any($1::bigint[]))
                 and st_dwithin(e.geom::geography, st_setsrid(st_makepoint($3, $4), 4326)::geography, $5)) as context`,
          [own, regionId, it.lng, it.lat, contextM],
        );
        it.contextM = contextM;
        it.matchedLines = lines(g.rows[0]?.matched ?? null);
        it.contextLines = lines(g.rows[0]?.context ?? null);
        if (needsCandidates) {
          const cand = await c.query<{
            way_id: string;
            dist: number;
            way_len: number;
            edges: string;
            gj: string;
          }>(
            `select e.osm_way_id as way_id,
                    min(st_distance(e.geom::geography, p.g::geography)) as dist,
                    (select sum(x.length_m) from core.ped_edge x where x.region_id = $1 and x.osm_way_id = e.osm_way_id) as way_len,
                    count(*) as edges, st_asgeojson(st_collect(e.geom), 7) as gj
               from core.ped_edge e, (select st_setsrid(st_makepoint($3, $4), 4326) as g) p
              where e.region_id = $1 and e.osm_way_id = any($2::bigint[])
                and st_dwithin(e.geom::geography, p.g::geography, $5)
              group by e.osm_way_id order by dist limit 6`,
            [regionId, input.bridgeWayIds, it.lng, it.lat, PREVIEW_CANDIDATE_M],
          );
          it.candidates = cand.rows.map((x) => ({
            wayId: Number(x.way_id),
            distanceM: Math.round(x.dist),
            lengthM: Math.round(x.way_len),
            edges: Number(x.edges),
            lines: lines(x.gj),
          }));
        }
      }
    }
    const summary: OverpassImportSummary = {
      overpasses: recs.length,
      outside_area: recs.length - inside.size,
      in_area: inside.size,
      by_access: byAccess,
      matched_overpasses: items.filter((i) => i.inside && i.ways.length > 0).length,
      manual_overpasses: manualRowsOf.size,
      unmatched_stairs_only: items.filter(
        (i) => i.inside && i.access === 'STAIRS_ONLY' && i.ways.length === 0,
      ).length,
      evidence_edges: drafts.length,
      evidence_length_m: Math.round(evidenceLen),
      skipped_long_ways: new Set([...longWays.values()].flatMap((m) => [...m.keys()])).size,
      manual_ways_missing: manualMissing,
      bridge_way_ids: input.bridgeWayIds.length,
      superseded: 0,
      withdrawn: 0,
    };
    if (!input.apply) {
      await c.query('rollback');
      return { status: 'DRY_RUN', ingestRunId: null, sourceKey, summary, items };
    }

    const sourceId = await ensureDataSource(c, sourceKey);
    const sha = overpassChecksum(
      input.regionCode,
      sourceKey,
      recs,
      input.bridgeWayIds,
      manualWays,
      radiusM,
      maxWay,
    );
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [sourceId, OVERPASS_JOB, now],
    );
    const runId = Number(run.rows[0]!.id);
    const last = await c.query<{ sha: string | null }>(
      `select stats->>'input_sha' as sha from ops.ingest_run
        where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
        order by finished_at desc nulls last, id desc limit 1`,
      [sourceId, OVERPASS_JOB, input.regionCode],
    );
    if (last.rows[0]?.sha === sha) {
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify({ region: input.regionCode, input_sha: sha })],
      );
      await c.query('commit');
      return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId, sourceKey };
    }
    const latest = recs
      .map((r) => r.observedAt)
      .sort()
      .at(-1)!;
    const written = await writePublicEvidence(c, {
      regionId,
      prefix: `data_source:${sourceKey}:`,
      drafts,
      withdrawnAt: latest,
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
          radius_m: radiusM,
          max_way_length_m: maxWay,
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
