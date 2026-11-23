import type { Pool } from 'pg';
import { isoDate } from '../facilities/normalize.ts';
import { IMPORT_STATEMENT_TIMEOUT } from './import.ts';

export const CROSSINGS_JOB = 'crossings_import';
export const CROSSINGS_SOURCE_KEY = 'gg_crossings';
export const CROSSINGS_STD_SOURCE_KEY = 'crossings_std';
export const CROSSING_MATCH_M = 30;
export const MATCH_BOX_DEG = 0.0005;

const COLS = {
  lat: ['위도', 'WGS84위도', '위도(WGS84)', 'LAT', 'latitude'],
  lng: ['경도', 'WGS84경도', '경도(WGS84)', 'LON', 'LNG', 'longitude'],
  signal: ['보행자신호등유무', '보행신호등유무', '신호등유무', '보행자신호등설치여부'],
  audio: ['음향신호기설치여부', '음향신호기유무', '시각장애인용음향신호기'],
  tactile: ['점자블록유무', '점자블록설치여부'],
  raised: ['고원식적용여부'],
  island: ['교통섬유무'],
  date: ['데이터기준일자', '기준일자'],
};
const STD_MARKER = '횡단보도관리번호';

export const first = (r: Record<string, string>, names: string[]) => {
  for (const n of names) if (r[n] !== undefined && r[n] !== '') return r[n];
  return undefined;
};
export const yn = (v: string | undefined) => {
  if (!v) return null;
  const u = v.trim().toUpperCase();
  if (['Y', '있음', '유', '설치', 'O', '1', 'TRUE'].includes(u)) return true;
  if (['N', '없음', '무', '미설치', 'X', '0', 'FALSE'].includes(u)) return false;
  return null;
};

export interface CrossingsResult {
  status: 'SUCCEEDED' | 'FAILED';
  ingestRunId: number;
  error?: string;
  stats?: {
    read: number;
    no_coordinates: number;
    matched: number;
    unmatched: number;
    duplicate_node: number;
    match_rate: number;
    known: { tactile: number; raised: number; island: number; audio: number };
    source: string;
  };
}

export async function importCrossings(
  pool: Pool,
  input: { regionCode: string; records: Record<string, string>[]; now?: Date },
): Promise<CrossingsResult> {
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const header = input.records[0] ? Object.keys(input.records[0]) : [];
  const std = header.includes(STD_MARKER);
  const sourceKey = std ? CROSSINGS_STD_SOURCE_KEY : CROSSINGS_SOURCE_KEY;
  await pool.query(
    `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
     values ($1, $2, $3, $4, 'manual', false)
     on conflict (key) do nothing`,
    std
      ? [
          sourceKey,
          '전국횡단보도표준데이터',
          '공공데이터포털(지자체 제공)',
          '이용허락범위 제한 없음',
        ]
      : [sourceKey, '경기도 횡단보도 현황', '경기데이터드림', '공공누리(유형 확인 필요)'],
  );
  const src = await pool.query<{ id: string }>('select id from ops.data_source where key = $1', [
    sourceKey,
  ]);
  const run = await pool.query<{ id: string }>(
    `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
    [Number(src.rows[0]!.id), CROSSINGS_JOB, now],
  );
  const runId = Number(run.rows[0]!.id);
  if (!COLS.lat.some((c) => header.includes(c)) || !COLS.lng.some((c) => header.includes(c))) {
    await pool.query(
      `update ops.ingest_run set status = 'FAILED', finished_at = now(), error = 'schema-mismatch' where id = $1`,
      [runId],
    );
    return { status: 'FAILED', ingestRunId: runId, error: 'schema-mismatch' };
  }

  let noCoords = 0;
  const points: {
    i: number;
    lat: number;
    lng: number;
    signal: boolean | null;
    audio: boolean | null;
    tactile: boolean | null;
    raised: boolean | null;
    island: boolean | null;
    date: string | null;
  }[] = [];
  input.records.forEach((r, i) => {
    const lat = Number(first(r, COLS.lat));
    const lng = Number(first(r, COLS.lng));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) {
      noCoords += 1;
      return;
    }
    points.push({
      i,
      lat,
      lng,
      signal: yn(first(r, COLS.signal)),
      audio: yn(first(r, COLS.audio)),
      tactile: yn(first(r, COLS.tactile)),
      raised: yn(first(r, COLS.raised)),
      island: yn(first(r, COLS.island)),
      date: isoDate(first(r, COLS.date)),
    });
  });
  const dates = input.records.map((r) => isoDate(first(r, COLS.date))).filter(Boolean);

  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '${IMPORT_STATEMENT_TIMEOUT}'`);
    const matched = await c.query<{ i: number; node_id: string; d: number }>(
      `select p.i, n.id as node_id, n.d
         from jsonb_to_recordset($2::jsonb) as p(i int, lat float8, lng float8)
         cross join lateral (
           select pn.id, st_distance(pn.geom::geography, st_setsrid(st_makepoint(p.lng, p.lat), 4326)::geography) as d
             from core.ped_node pn
            where pn.region_id = $1
              and pn.geom && st_expand(st_setsrid(st_makepoint(p.lng, p.lat), 4326), $4)
              and st_dwithin(pn.geom::geography, st_setsrid(st_makepoint(p.lng, p.lat), 4326)::geography, $3)
            order by d limit 1) n`,
      [regionId, JSON.stringify(points), CROSSING_MATCH_M, MATCH_BOX_DEG],
    );
    const best = new Map<string, { i: number; d: number }>();
    for (const m of matched.rows) {
      const cur = best.get(m.node_id);
      if (!cur || m.d < cur.d) best.set(m.node_id, { i: m.i, d: m.d });
    }
    const byI = new Map(points.map((p) => [p.i, p]));
    const known = { tactile: 0, raised: 0, island: 0, audio: 0 };
    for (const [nodeId, { i }] of best) {
      const p = byI.get(i)!;
      if (p.tactile !== null) known.tactile += 1;
      if (p.raised !== null) known.raised += 1;
      if (p.island !== null) known.island += 1;
      if (p.audio !== null) known.audio += 1;
      await c.query(
        `update core.ped_node set node_kind = 'CROSSING',
                crossing_signal = coalesce($2, crossing_signal),
                has_audio_signal = coalesce($3, has_audio_signal),
                tactile_paving = coalesce($4, tactile_paving),
                raised_crossing = coalesce($5, raised_crossing),
                traffic_island = coalesce($6, traffic_island),
                crossing_source = $7,
                crossing_data_date = coalesce($8::date, crossing_data_date)
          where id = $1`,
        [
          nodeId,
          p.signal === null ? null : p.signal ? 'TRAFFIC_SIGNALS' : 'UNCONTROLLED',
          p.audio,
          p.tactile,
          p.raised,
          p.island,
          sourceKey,
          p.date,
        ],
      );
    }
    const stats = {
      read: input.records.length,
      no_coordinates: noCoords,
      matched: best.size,
      unmatched: points.length - matched.rows.length,
      duplicate_node: matched.rows.length - best.size,
      match_rate: points.length
        ? Math.round((matched.rows.length / points.length) * 1000) / 1000
        : 0,
      known,
      source: sourceKey,
    };
    await c.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3 where id = $1`,
      [
        runId,
        best.size,
        JSON.stringify({ region: input.regionCode, data_date: dates[0] ?? null, ...stats }),
      ],
    );
    await c.query('commit');
    return { status: 'SUCCEEDED', ingestRunId: runId, stats };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    await pool.query(
      `update ops.ingest_run set status = 'FAILED', finished_at = now(), error = $2 where id = $1`,
      [runId, e instanceof Error ? e.name : 'unknown'],
    );
    throw e;
  } finally {
    c.release();
  }
}
