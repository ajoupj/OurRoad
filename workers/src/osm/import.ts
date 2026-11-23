import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { activeThresholds } from '../lib/policy.ts';
import { buildGraph, type OsmGraph, type OverpassJson } from './build.ts';

export const OSM_JOB = 'osm_import';
export const IMPORT_STATEMENT_TIMEOUT = '15min';
export const OSM_SOURCE_KEY = 'osm';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(ms: number): string {
  let time = '';
  let t = ms;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32]! + time;
    t = Math.floor(t / 32);
  }
  const rand = randomBytes(16);
  let r = '';
  for (let i = 0; i < 16; i++) r += CROCKFORD[rand[i]! % 32];
  return time + r;
}

export interface OsmImportResult {
  status: 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number;
  error?: string;
  networkVersion?: string;
  stats?: OsmGraph['stats'] & {
    outside_area_edges: number;
    nodes: number;
    edges: number;
    groups: number;
    total_length_m: number;
    stairs_violation_edges: number;
    slope_violation_edges: number;
    width_violation_edges: number;
    ok_evidence: 0;
  };
}

async function ensureDataSource(pool: Pool): Promise<number> {
  await pool.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, 'OpenStreetMap 보행망', 'OpenStreetMap 기여자', 'ODbL 1.0 — © OpenStreetMap contributors',
             'https://www.openstreetmap.org/copyright', 'manual', false)
     on conflict (key) do nothing`,
    [OSM_SOURCE_KEY],
  );
  const { rows } = await pool.query<{ id: string }>(
    'select id from ops.data_source where key = $1',
    [OSM_SOURCE_KEY],
  );
  return Number(rows[0]!.id);
}

export async function importOsm(
  pool: Pool,
  input: { regionCode: string; json: OverpassJson; now?: Date },
): Promise<OsmImportResult> {
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const sourceId = await ensureDataSource(pool);
  const run = await pool.query<{ id: string }>(
    `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
    [sourceId, OSM_JOB, now],
  );
  const runId = Number(run.rows[0]!.id);
  const fail = async (code: string, stats: unknown = {}): Promise<OsmImportResult> => {
    await pool.query(
      `update ops.ingest_run set status = 'FAILED', finished_at = now(), error = $2, stats = $3 where id = $1`,
      [runId, code, JSON.stringify(stats)],
    );
    return { status: 'FAILED', ingestRunId: runId, error: code };
  };

  const th = await activeThresholds(pool);
  const g = buildGraph(input.json, th);
  if (g.edges.length === 0) return fail('empty', g.stats);
  const last = await pool.query<{ sha: string | null }>(
    `select stats->>'input_sha' as sha from ops.ingest_run
      where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
      order by finished_at desc nulls last, id desc limit 1`,
    [sourceId, OSM_JOB, input.regionCode],
  );
  if (last.rows[0]?.sha === g.checksum) {
    await pool.query(
      `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
      [runId, JSON.stringify({ region: input.regionCode, input_sha: g.checksum })],
    );
    return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId };
  }
  const existing = await pool.query<{ n: string }>(
    'select count(*) as n from core.ped_edge where region_id = $1',
    [regionId],
  );
  if (Number(existing.rows[0]!.n) > 0) return fail('network-exists', g.stats);

  const networkVersion = `osm-${g.checksum.slice(0, 12)}`;
  const observed = g.observedAt ?? now.toISOString().slice(0, 10);
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '${IMPORT_STATEMENT_TIMEOUT}'`);
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${OSM_JOB}:${regionId}`]);
    const stats = await load(c, regionId, g, networkVersion, observed, th.version, now);
    await c.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3 where id = $1`,
      [
        runId,
        stats.edges,
        JSON.stringify({
          region: input.regionCode,
          input_sha: g.checksum,
          network_version: networkVersion,
          ...stats,
        }),
      ],
    );
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    await fail(e instanceof Error ? e.name : 'unknown');
    throw e;
  } finally {
    c.release();
  }
  await pool
    .query('refresh materialized view concurrently core.mv_edge_constraint_flags')
    .catch(() =>
      pool.query('refresh materialized view core.mv_edge_constraint_flags').catch(() => undefined),
    );
  const done = await pool.query<{ stats: OsmImportResult['stats'] }>(
    'select stats from ops.ingest_run where id = $1',
    [runId],
  );
  return { status: 'SUCCEEDED', ingestRunId: runId, networkVersion, stats: done.rows[0]!.stats };
}

async function load(
  c: PoolClient,
  regionId: number,
  g: OsmGraph,
  networkVersion: string,
  observed: string,
  policyVersion: string,
  now: Date,
): Promise<NonNullable<OsmImportResult['stats']>> {
  await c.query(
    `create temp table osm_e (key text primary key, way_id bigint, src bigint, tgt bigint, geom geometry(LineString, 4326),
       highway text, name text, steps boolean, crossing boolean, grp int, evidence jsonb, inside boolean) on commit drop`,
  );
  await c.query(
    `insert into osm_e
     select e->>'key', (e->>'way')::bigint, (e->>'src')::bigint, (e->>'tgt')::bigint,
            st_setsrid(st_geomfromgeojson(e->>'geom'), 4326), e->>'hw', e->>'name',
            (e->>'steps')::boolean, (e->>'crossing')::boolean, (e->>'grp')::int, e->'ev', false
       from jsonb_array_elements($1::jsonb) e`,
    [
      JSON.stringify(
        g.edges.map((e) => ({
          key: e.key,
          way: e.wayId,
          src: e.source,
          tgt: e.target,
          geom: JSON.stringify({ type: 'LineString', coordinates: e.coords }),
          hw: e.highway,
          name: e.name,
          steps: e.isSteps,
          crossing: e.isCrossing,
          grp: e.group,
          ev: e.evidence,
        })),
      ),
    ],
  );
  await c.query(
    `update osm_e e set inside = st_dwithin(r.boundary::geography, e.geom::geography, r.service_buffer_m)
       from core.region r where r.id = $1`,
    [regionId],
  );
  await c.query(`create temp table osm_n (osm_id bigint primary key, id bigint) on commit drop`);
  const used = await c.query<{ id: string }>(
    `select distinct x as id from osm_e, lateral (values (src), (tgt)) v(x) where inside`,
  );
  const usedSet = new Set(used.rows.map((r) => Number(r.id)));
  const nodePayload = [...g.nodes.values()]
    .filter((n) => usedSet.has(n.osmId))
    .map((n) => ({
      osm: n.osmId,
      lat: n.lat,
      lng: n.lng,
      kind: n.crossing ? 'CROSSING' : 'PLAIN',
      signal: n.crossingSignal,
      audio: n.audio,
    }));
  await c.query(
    `with ins as (
       insert into core.ped_node (region_id, geom, node_kind, osm_node_id, crossing_signal, has_audio_signal)
       select $1, st_setsrid(st_makepoint((n->>'lng')::float8, (n->>'lat')::float8), 4326), n->>'kind',
              (n->>'osm')::bigint, n->>'signal', (n->>'audio')::boolean
         from jsonb_array_elements($2::jsonb) n
       returning id, osm_node_id)
     insert into osm_n select osm_node_id, id from ins`,
    [regionId, JSON.stringify(nodePayload)],
  );
  await c.query(
    'update core.ped_node set osm_node_id = null where region_id = $1 and osm_node_id < 0',
    [regionId],
  );
  const groups = await c.query<{ grp: number }>(
    'select distinct grp from osm_e where inside order by grp',
  );
  await c.query(
    `create temp table osm_g (grp int primary key, pid text, id bigint) on commit drop`,
  );
  await c.query(
    `insert into osm_g (grp, pid) select (x->>'grp')::int, x->>'pid' from jsonb_array_elements($1::jsonb) x`,
    [JSON.stringify(groups.rows.map((r) => ({ grp: r.grp, pid: `eg_${ulid(now.getTime())}` })))],
  );
  await c.query(
    `with ins as (
       insert into core.edge_group (public_id, region_id, name, geom, length_m)
       select g.pid, $1, min(e.name), st_multi(st_collect(e.geom)), sum(st_length(e.geom::geography))
         from osm_g g join osm_e e on e.grp = g.grp and e.inside
        group by g.pid
       returning id, public_id)
     update osm_g g set id = ins.id from ins where ins.public_id = g.pid`,
    [regionId],
  );
  await c.query(
    `create temp table osm_pe (key text primary key, id bigint, way_id bigint, ev jsonb) on commit drop`,
  );
  await c.query(
    `with src as (
       select e.*, s.id as sid, t.id as tid, g.id as gid, st_length(e.geom::geography) as len
         from osm_e e join osm_n s on s.osm_id = e.src join osm_n t on t.osm_id = e.tgt join osm_g g on g.grp = e.grp
        where e.inside and st_length(e.geom::geography) > 0),
     ins as (
       insert into core.ped_edge (region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost,
                                  highway, is_steps, is_crossing, osm_way_id, network_version)
       select $1, sid, tid, gid, geom, len, len, len, highway, steps, crossing, way_id, $2 from src
       returning id, osm_way_id, geom)
     insert into osm_pe (key, id, way_id, ev)
     select s.key, ins.id, ins.osm_way_id, s.evidence from ins join src s on s.way_id = ins.osm_way_id and st_equals(s.geom, ins.geom)`,
    [regionId, networkVersion],
  );
  await c.query(
    `insert into core.edge_attribute_evidence
       (edge_id, attribute, value_num, status, source_type, source_ref, observed_at, confidence, policy_version)
     select p.id, x.item->>'attribute', (x.item->>'valueNum')::float8, 'CONFIRMED_VIOLATION', 'OSM',
            'osm_way:' || p.way_id, $1::date, 'LOW', $2
       from osm_pe p, jsonb_array_elements(p.ev) as x(item)`,
    [observed, policyVersion],
  );
  const agg = await c.query<{
    nodes: string;
    edges: string;
    groups: string;
    len: number | null;
    outside: string;
    stairs: string;
    slope: string;
    width: string;
  }>(
    `select (select count(*) from osm_n) as nodes, (select count(*) from osm_pe) as edges,
            (select count(*) from osm_g) as groups,
            (select sum(length_m) from core.ped_edge where region_id = $1) as len,
            (select count(*) from osm_e where not inside) as outside,
            (select count(*) from osm_pe where ev @> '[{"attribute":"STAIRS"}]') as stairs,
            (select count(*) from osm_pe where ev @> '[{"attribute":"SLOPE"}]') as slope,
            (select count(*) from osm_pe where ev @> '[{"attribute":"WIDTH"}]') as width`,
    [regionId],
  );
  const a = agg.rows[0]!;
  return {
    ...g.stats,
    outside_area_edges: Number(a.outside),
    nodes: Number(a.nodes),
    edges: Number(a.edges),
    groups: Number(a.groups),
    total_length_m: Math.round(a.len ?? 0),
    stairs_violation_edges: Number(a.stairs),
    slope_violation_edges: Number(a.slope),
    width_violation_edges: Number(a.width),
    ok_evidence: 0,
  };
}
