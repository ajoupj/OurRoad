import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  GbisUpstreamError,
  type RefRoute,
  type RefRouteStation,
  type RefStation,
  type ReferenceSource,
} from './reference-client.ts';

export const GBIS_DATA_SOURCE_KEY = 'gbis_reference';
export const GBIS_SYNC_JOB_NAME = 'gbis_reference_sync';
export const MOVE_LOG_THRESHOLD_M = 50;

export class EmptyReferenceError extends Error {
  constructor() {
    super('gbis reference empty');
    this.name = 'EmptyReferenceError';
  }
}

export interface RouteChange {
  route_id: string;
  kind: 'added' | 'changed' | 'removed';
  added_stations?: string[];
  removed_stations?: string[];
  reordered?: boolean;
}

export interface SyncStats {
  snapshot_sha: string;
  mode: 'mock' | 'real';
  stations: {
    total: number;
    added: number;
    updated: number;
    removed: number;
    moved_over_50m: string[];
  };
  routes: { total: number; added: number; changed: number; removed: number; unchanged: number };
  route_changes: RouteChange[];
  stations_without_coord: string[];
  kept_routes: string[];
}

export interface ShapeStats {
  fetched: number;
  missing: string[];
  failed: string[];
}

export interface SyncResult {
  status: 'SUCCEEDED' | 'SKIPPED_DUPLICATE';
  ingestRunId: number;
  stats: SyncStats | { snapshot_sha: string; changes: 0; kept_routes: string[] };
  shapes: ShapeStats;
}

export const SHAPE_REFRESH_DAYS = 30;

async function syncShapes(
  pool: Pool,
  source: ReferenceSource,
  routeIds: string[],
  changed: Set<string>,
  now: Date,
): Promise<ShapeStats> {
  const out: ShapeStats = { fetched: 0, missing: [], failed: [] };
  if (routeIds.length === 0) return out;
  const stale = await pool.query<{ route_id: string }>(
    `select r.route_id from core.bus_route r left join core.bus_route_shape s using (route_id)
      where r.route_id = any($1::text[])
        and (s.route_id is null or s.synced_at < $2::timestamptz - make_interval(days => $3))`,
    [routeIds, now, SHAPE_REFRESH_DAYS],
  );
  const need = new Set(stale.rows.map((r) => r.route_id));
  for (const id of changed) if (routeIds.includes(id)) need.add(id);
  for (const id of [...need].sort()) {
    let line: [number, number][];
    try {
      line = await source.routeLine(id);
    } catch {
      out.failed.push(id);
      continue;
    }
    if (line.length < 2) {
      out.missing.push(id);
      continue;
    }
    await pool.query(
      `insert into core.bus_route_shape (route_id, geom, point_count, synced_at)
       values ($1, st_setsrid(st_makeline(array(
                 select st_makepoint(x, y) from unnest($2::float8[], $3::float8[]) with ordinality as t(x, y, i)
                  order by i)), 4326), $4, $5)
       on conflict (route_id) do update set geom = excluded.geom, point_count = excluded.point_count,
         synced_at = excluded.synced_at`,
      [id, line.map((p) => p[0]), line.map((p) => p[1]), line.length, now],
    );
    out.fetched += 1;
  }
  return out;
}

interface Snapshot {
  aoi: RefStation[];
  routes: { info: RefRoute; stations: RefRouteStation[] }[];
}

async function fetchSnapshot(
  source: ReferenceSource,
  bbox: { minX: number; minY: number; maxX: number; maxY: number },
): Promise<Snapshot> {
  const aoi = await source.stationsInArea(bbox);
  if (aoi.length === 0) throw new EmptyReferenceError();
  const routeIds = new Set<string>();
  for (const s of aoi)
    for (const r of await source.routesThroughStation(s.station_id)) routeIds.add(r);
  const routes: Snapshot['routes'] = [];
  for (const id of [...routeIds].sort()) {
    const info = await source.route(id);
    const stations = await source.routeStations(id);
    if (!info || stations.length === 0) throw new EmptyReferenceError();
    routes.push({ info, stations });
  }
  aoi.sort((a, b) => a.station_id.localeCompare(b.station_id));
  return { aoi, routes };
}

const sha256 = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function distanceM(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function inTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

async function ensureDataSource(pool: Pool): Promise<number> {
  await pool.query(
    `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
     values ($1, 'GBIS 버스 기준정보', 'GBIS(경기도)', '공공데이터포털 이용허락(확인 필요)', 'daily', false)
     on conflict (key) do nothing`,
    [GBIS_DATA_SOURCE_KEY],
  );
  const { rows } = await pool.query<{ id: string }>(
    'select id from ops.data_source where key = $1',
    [GBIS_DATA_SOURCE_KEY],
  );
  return Number(rows[0]!.id);
}

export async function syncGbisReference(
  pool: Pool,
  source: ReferenceSource,
  { regionCode, now = new Date() }: { regionCode: string; now?: Date },
): Promise<SyncResult> {
  const region = await pool.query<{
    id: string;
    minx: number;
    miny: number;
    maxx: number;
    maxy: number;
  }>(
    `select id, st_xmin(boundary::box2d) as minx, st_ymin(boundary::box2d) as miny,
            st_xmax(boundary::box2d) as maxx, st_ymax(boundary::box2d) as maxy
       from core.region where code = $1 and boundary is not null`,
    [regionCode],
  );
  const r = region.rows[0];
  if (!r) throw new Error(`unknown region ${regionCode}`);
  const regionId = Number(r.id);
  const dataSourceId = await ensureDataSource(pool);
  const run = await pool.query<{ id: string }>(
    `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
    [dataSourceId, GBIS_SYNC_JOB_NAME, now],
  );
  const runId = Number(run.rows[0]!.id);
  const fail = async (e: unknown) => {
    const code =
      e instanceof GbisUpstreamError
        ? e.message
        : e instanceof EmptyReferenceError
          ? 'empty'
          : e instanceof Error
            ? e.name
            : 'unknown';
    await pool.query(
      `update ops.ingest_run set status = 'FAILED', finished_at = now(), error = $2 where id = $1`,
      [runId, code],
    );
  };

  let snap: Snapshot;
  try {
    snap = await fetchSnapshot(source, { minX: r.minx, minY: r.miny, maxX: r.maxx, maxY: r.maxy });
  } catch (e) {
    await fail(e);
    throw e;
  }
  const shaInput = {
    aoi: snap.aoi,
    routes: snap.routes.map((x) => ({ info: x.info, stations: x.stations })),
  };
  const sha = sha256(shaInput);

  const lock = await pool.connect();
  try {
    await lock.query(`select pg_advisory_lock(hashtext('gbis_reference_sync'), $1::int)`, [
      regionId,
    ]);
    const res = await apply(pool, {
      regionId,
      dataSourceId,
      runId,
      sha,
      snap,
      mode: source.mode,
      now,
    });
    const changed = new Set(
      'route_changes' in res.stats
        ? res.stats.route_changes.filter((c) => c.kind !== 'removed').map((c) => c.route_id)
        : [],
    );
    const kept = new Set(res.stats.kept_routes);
    const ids = snap.routes.map((x) => x.info.route_id).filter((id) => !kept.has(id));
    const shapes = await syncShapes(pool, source, ids, changed, now);
    await pool.query(
      `update ops.ingest_run set stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object('shapes', $2::jsonb)
        where id = $1`,
      [runId, JSON.stringify(shapes)],
    );
    return { ...res, shapes };
  } catch (e) {
    await fail(e);
    throw e;
  } finally {
    await lock
      .query(`select pg_advisory_unlock(hashtext('gbis_reference_sync'), $1::int)`, [regionId])
      .catch(() => undefined);
    lock.release();
  }
}

const NO_SHAPES: ShapeStats = { fetched: 0, missing: [], failed: [] };

async function apply(
  pool: Pool,
  a: {
    regionId: number;
    dataSourceId: number;
    runId: number;
    sha: string;
    snap: Snapshot;
    mode: 'mock' | 'real';
    now: Date;
  },
): Promise<SyncResult> {
  const { regionId, dataSourceId, runId, sha, snap, now } = a;
  const fresh = new Map<string, RefStation & { lng: number; lat: number }>();
  const noCoord = new Set<string>();
  const add = (s: RefStation) => {
    if (s.lng === null || s.lat === null) noCoord.add(s.station_id);
    else fresh.set(s.station_id, s as RefStation & { lng: number; lat: number });
  };
  snap.aoi.forEach(add);
  for (const rt of snap.routes) rt.stations.forEach((x) => add(x.station));
  for (const id of fresh.keys()) noCoord.delete(id);
  const kept = snap.routes
    .filter((rt) => rt.stations.some((x) => noCoord.has(x.station.station_id)))
    .map((rt) => rt.info.route_id);
  const keptSet = new Set(kept);
  const completeRoutes = snap.routes.filter((rt) => !keptSet.has(rt.info.route_id));

  const last = await pool.query<{ sha: string | null }>(
    `select stats->>'snapshot_sha' as sha from ops.ingest_run
      where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED'
      order by finished_at desc nulls last, id desc limit 1`,
    [dataSourceId, GBIS_SYNC_JOB_NAME],
  );
  if (last.rows[0]?.sha === sha) {
    const stats = { snapshot_sha: sha, changes: 0 as const, kept_routes: kept };
    await inTx(pool, async (c) => {
      if (completeRoutes.length > 0) {
        const observed = completeRoutes.map(({ info, stations }) => ({
          ...info,
          stops: stations.map(({ station, turn_point }, i) => ({
            ...fresh.get(station.station_id)!,
            seq: i + 1,
            turn_point,
          })),
        }));
        // Overlapping regions can sync the same routes. Check the persisted details after locking.
        await c.query(
          `select route_id from core.bus_route where route_id = any($1::text[])
            order by route_id for update`,
          [observed.map((route) => route.route_id)],
        );
        await c.query(
          `update core.bus_route r set synced_at = $3::timestamptz
             from jsonb_to_recordset($1::jsonb) as observed(
               route_id text, route_no text, route_type text,
               start_station_id text, end_station_id text, stops jsonb)
            where r.route_id = observed.route_id and r.synced_at < $3::timestamptz
              and r.route_no = observed.route_no and r.route_type = observed.route_type
              and r.start_station_id is not distinct from observed.start_station_id
              and r.end_station_id is not distinct from observed.end_station_id
              and exists (select 1 from core.bus_route_station rs
                            join core.bus_station s on s.station_id = rs.station_id
                           where rs.route_id = r.route_id and s.region_id = $2)
              and (select count(*) from core.bus_route_station rs where rs.route_id = r.route_id)
                  = jsonb_array_length(observed.stops)
              and not exists (
                select 1 from jsonb_to_recordset(observed.stops) as stop(
                  seq int, station_id text, turn_point boolean, name text, mobile_no text,
                  lng double precision, lat double precision)
                 left join core.bus_route_station rs on rs.route_id = r.route_id and rs.seq = stop.seq
                 left join core.bus_station s on s.station_id = rs.station_id
                where rs.station_id is distinct from stop.station_id
                   or rs.turn_point is distinct from stop.turn_point
                   or s.name is distinct from stop.name
                   or s.mobile_no is distinct from stop.mobile_no
                   or st_x(s.geom) is distinct from stop.lng
                   or st_y(s.geom) is distinct from stop.lat)`,
          [JSON.stringify(observed), regionId, now],
        );
      }
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify(stats)],
      );
    });
    return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId, stats, shapes: NO_SHAPES };
  }

  const dbStations = await pool.query<{
    station_id: string;
    name: string;
    mobile_no: string | null;
    lng: number;
    lat: number;
  }>(
    `select station_id, name, mobile_no, st_x(geom) as lng, st_y(geom) as lat from core.bus_station where region_id = $1`,
    [regionId],
  );
  const oldStation = new Map(dbStations.rows.map((s) => [s.station_id, s]));
  const dbSeq = await pool.query<{ route_id: string; seqs: { s: string; t: boolean }[] }>(
    `select rs.route_id, json_agg(json_build_object('s', rs.station_id, 't', rs.turn_point) order by rs.seq) as seqs
       from core.bus_route_station rs
      where rs.route_id in (select distinct rs2.route_id from core.bus_route_station rs2
                              join core.bus_station bs on bs.station_id = rs2.station_id where bs.region_id = $1)
      group by rs.route_id`,
    [regionId],
  );
  const oldRoute = new Map(dbSeq.rows.map((x) => [x.route_id, x.seqs]));

  const stats: SyncStats = {
    snapshot_sha: sha,
    mode: a.mode,
    stations: { total: fresh.size, added: 0, updated: 0, removed: 0, moved_over_50m: [] },
    routes: { total: snap.routes.length, added: 0, changed: 0, removed: 0, unchanged: 0 },
    route_changes: [],
    stations_without_coord: [...noCoord].sort(),
    kept_routes: kept,
  };

  await inTx(pool, async (c) => {
    for (const st of [...fresh.values()].sort((x, y) => x.station_id.localeCompare(y.station_id))) {
      const o = oldStation.get(st.station_id);
      if (!o) stats.stations.added += 1;
      else {
        const moved = distanceM(o, st);
        if (moved > MOVE_LOG_THRESHOLD_M) stats.stations.moved_over_50m.push(st.station_id);
        if (o.name !== st.name || o.mobile_no !== st.mobile_no || moved > 0.5)
          stats.stations.updated += 1;
      }
      await c.query(
        `insert into core.bus_station (station_id, region_id, name, mobile_no, geom, synced_at)
         values ($1, $2, $3, $4, st_setsrid(st_makepoint($5, $6), 4326), $7)
         on conflict (station_id) do update set region_id = excluded.region_id, name = excluded.name,
           mobile_no = excluded.mobile_no, geom = excluded.geom, synced_at = excluded.synced_at`,
        [st.station_id, regionId, st.name, st.mobile_no, st.lng, st.lat, now],
      );
    }
  });

  for (const rt of completeRoutes) {
    const id = rt.info.route_id;
    const next = rt.stations.map((x) => ({ s: x.station.station_id, t: x.turn_point }));
    const prev = oldRoute.get(id);
    const same = prev !== undefined && JSON.stringify(prev) === JSON.stringify(next);
    await inTx(pool, async (c) => {
      await c.query(
        `insert into core.bus_route (route_id, route_no, route_type, start_station_id, end_station_id, synced_at)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (route_id) do update set route_no = excluded.route_no, route_type = excluded.route_type,
           start_station_id = excluded.start_station_id, end_station_id = excluded.end_station_id, synced_at = excluded.synced_at`,
        [
          id,
          rt.info.route_no,
          rt.info.route_type,
          rt.info.start_station_id,
          rt.info.end_station_id,
          now,
        ],
      );
      if (same) return;
      await c.query('delete from core.bus_route_station where route_id = $1', [id]);
      await c.query(
        `insert into core.bus_route_station (route_id, seq, station_id, turn_point, synced_at)
         select $1, t.seq, t.station_id, t.turn, $5
           from unnest($2::int[], $3::text[], $4::bool[]) as t(seq, station_id, turn)`,
        [id, next.map((_, i) => i + 1), next.map((x) => x.s), next.map((x) => x.t), now],
      );
    });
    if (!prev) {
      stats.routes.added += 1;
      stats.route_changes.push({ route_id: id, kind: 'added' });
    } else if (same) stats.routes.unchanged += 1;
    else {
      const before = prev.map((x) => x.s);
      const after = next.map((x) => x.s);
      const removed = [...new Set(before)].filter((x) => !after.includes(x));
      const added = [...new Set(after)].filter((x) => !before.includes(x));
      const common = (xs: string[], other: string[]) => xs.filter((x) => other.includes(x));
      const reordered =
        JSON.stringify(common(before, after)) !== JSON.stringify(common(after, before));
      stats.routes.changed += 1;
      stats.route_changes.push({
        route_id: id,
        kind: 'changed',
        added_stations: added,
        removed_stations: removed,
        reordered,
      });
    }
  }

  const nowIds = new Set(snap.routes.map((x) => x.info.route_id));
  for (const id of [...oldRoute.keys()].sort()) {
    if (nowIds.has(id)) continue;
    await pool.query('delete from core.bus_route where route_id = $1', [id]);
    stats.routes.removed += 1;
    stats.route_changes.push({ route_id: id, kind: 'removed' });
  }

  const del = await pool.query(
    `delete from core.bus_station bs where bs.region_id = $1 and not (bs.station_id = any($2::text[]))
       and not exists (select 1 from core.bus_route_station rs where rs.station_id = bs.station_id)`,
    [regionId, [...fresh.keys(), ...noCoord]],
  );
  stats.stations.removed = del.rowCount ?? 0;

  const recordCount = fresh.size + completeRoutes.reduce((acc, x) => acc + x.stations.length, 0);
  const dup = await pool.query(
    `select 1 from ops.ingest_run where data_source_id = $1 and status = 'SUCCEEDED' and input_checksum = $2`,
    [dataSourceId, sha],
  );
  await pool.query(
    `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), input_checksum = $2, record_count = $3, stats = $4
      where id = $1`,
    [runId, dup.rowCount ? `${sha}:r${runId}` : sha, recordCount, JSON.stringify(stats)],
  );
  return { status: 'SUCCEEDED', ingestRunId: runId, stats, shapes: NO_SHAPES };
}
