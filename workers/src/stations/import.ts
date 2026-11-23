import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ulid } from '../lib/ulid.ts';
import type { StationElevator, StationStd, StationTransfer } from './parse.ts';

export const STATION_JOB = 'station_guide_import';
export const STATION_SOURCE_KEY = 'station_guide';

export interface StationImportInput {
  regionCode: string;
  stations: StationStd[];
  elevators: Map<string, StationElevator[]>;
  transfers: Map<string, StationTransfer[]>;
  observedAt: string;
  apply?: boolean;
  now?: Date;
}

export interface StationImportSummary {
  stations_read: number;
  in_area: number;
  with_guide: number;
  elevators: number;
  transfers: number;
  unmatched_guide_keys: number;
  inserted: number;
  updated: number;
  deactivated: number;
}

export interface StationImportResult {
  status: 'DRY_RUN' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number | null;
  error?: string;
  summary?: StationImportSummary;
  stations?: { name: string; elevators: number; transfers: number }[];
}

async function ensureDataSource(c: PoolClient): Promise<number> {
  await c.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, '철도역 안내(역 위치·엘리베이터·환승 이동경로)',
             '공공데이터포털 도시철도역사 표준데이터(15013205) · 철도산업정보센터 역 엘리베이터 · 국토교통부 환승 이동경로(15130556)',
             '공공데이터포털·철도산업정보센터 이용허락(확인 필요)', 'https://data.kric.go.kr', 'manual', false)
     on conflict (key) do nothing`,
    [STATION_SOURCE_KEY],
  );
  const { rows } = await c.query<{ id: string }>('select id from ops.data_source where key = $1', [
    STATION_SOURCE_KEY,
  ]);
  return Number(rows[0]!.id);
}

export function stationChecksum(input: StationImportInput, regionFingerprint = ''): string {
  const sorted = (m: Map<string, unknown[]>) =>
    [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return createHash('sha256')
    .update(
      JSON.stringify([
        `${input.regionCode}@${regionFingerprint}`,
        [...input.stations].sort((a, b) => a.key.localeCompare(b.key)),
        sorted(input.elevators),
        sorted(input.transfers),
        input.observedAt,
      ]),
    )
    .digest('hex');
}

export async function importStationGuides(
  pool: Pool,
  input: StationImportInput,
): Promise<StationImportResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.observedAt)) throw new Error('bad observedAt');
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string; fp: string }>(
    `select id, md5(st_asbinary(boundary)) || ':' || service_buffer_m as fp
       from core.region where code = $1 and boundary is not null`,
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const regionFp = region.rows[0].fp;
  if (input.stations.length === 0)
    return { status: 'FAILED', ingestRunId: null, error: 'no-stations' };

  const stdKeys = new Set(input.stations.map((s) => s.key));
  const guideKeys = new Set([...input.elevators.keys(), ...input.transfers.keys()]);
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${STATION_JOB}:${regionId}`]);
    const inside = await c.query<{ key: string }>(
      `select t.key from unnest($1::text[], $2::float8[], $3::float8[]) as t(key, x, y), core.region g
        where g.id = $4
          and st_dwithin(g.boundary::geography, st_setsrid(st_makepoint(t.x, t.y), 4326)::geography, g.service_buffer_m)`,
      [
        input.stations.map((s) => s.key),
        input.stations.map((s) => s.lng),
        input.stations.map((s) => s.lat),
        regionId,
      ],
    );
    const inArea = new Set(inside.rows.map((r) => r.key));
    const rows = input.stations
      .filter((s) => inArea.has(s.key))
      .map((s) => ({
        s,
        elevators: input.elevators.get(s.key) ?? [],
        transfers: input.transfers.get(s.key) ?? [],
      }))
      .filter((r) => r.elevators.length > 0 || r.transfers.length > 0)
      .sort((a, b) => a.s.key.localeCompare(b.s.key));
    const summary: StationImportSummary = {
      stations_read: input.stations.length,
      in_area: inArea.size,
      with_guide: rows.length,
      elevators: rows.reduce((n, r) => n + r.elevators.length, 0),
      transfers: rows.reduce((n, r) => n + r.transfers.length, 0),
      unmatched_guide_keys: [...guideKeys].filter((k) => !stdKeys.has(k)).length,
      inserted: 0,
      updated: 0,
      deactivated: 0,
    };
    const stations = rows.map((r) => ({
      name: r.s.name,
      elevators: r.elevators.length,
      transfers: r.transfers.length,
    }));
    if (!input.apply) {
      await c.query('rollback');
      return { status: 'DRY_RUN', ingestRunId: null, summary, stations };
    }
    const sourceId = await ensureDataSource(c);
    const sha = stationChecksum(input, regionFp);
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [sourceId, STATION_JOB, now],
    );
    const runId = Number(run.rows[0]!.id);
    const last = await c.query<{ sha: string | null }>(
      `select stats->>'input_sha' as sha from ops.ingest_run
        where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
        order by finished_at desc nulls last, id desc limit 1`,
      [sourceId, STATION_JOB, input.regionCode],
    );
    if (last.rows[0]?.sha === sha) {
      await c.query(
        `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
        [runId, JSON.stringify({ region: input.regionCode, input_sha: sha })],
      );
      await c.query('commit');
      return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId };
    }
    for (const r of rows) {
      const up = await c.query<{ inserted: boolean }>(
        `insert into core.station_guide
           (public_id, region_id, station_key, name, lines, geom, elevators, transfers, observed_at, is_active)
         values ($1, $2, $3, $4, $5::jsonb, st_setsrid(st_makepoint($6, $7), 4326), $8::jsonb, $9::jsonb, $10::date, true)
         on conflict (region_id, station_key) do update
           set name = excluded.name, lines = excluded.lines, geom = excluded.geom, elevators = excluded.elevators,
               transfers = excluded.transfers, observed_at = excluded.observed_at, is_active = true, updated_at = now()
         returning (xmax = 0) as inserted`,
        [
          `st_${ulid(now.getTime())}`,
          regionId,
          r.s.key,
          r.s.name,
          JSON.stringify(r.s.lines),
          r.s.lng,
          r.s.lat,
          JSON.stringify(r.elevators),
          JSON.stringify(r.transfers),
          r.s.observedAt && r.s.observedAt > input.observedAt ? r.s.observedAt : input.observedAt,
        ],
      );
      if (up.rows[0]!.inserted) summary.inserted += 1;
      else summary.updated += 1;
    }
    const off = await c.query(
      `update core.station_guide set is_active = false, updated_at = now()
        where region_id = $1 and is_active and not (station_key = any($2::text[]))`,
      [regionId, rows.map((r) => r.s.key)],
    );
    summary.deactivated = off.rowCount ?? 0;
    await c.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3 where id = $1`,
      [
        runId,
        rows.length,
        JSON.stringify({ region: input.regionCode, input_sha: sha, ...summary }),
      ],
    );
    await c.query('commit');
    return { status: 'SUCCEEDED', ingestRunId: runId, summary, stations };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
