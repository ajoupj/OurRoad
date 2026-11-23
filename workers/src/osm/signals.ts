import type { Pool } from 'pg';
import { isoDate } from '../facilities/normalize.ts';
import { first, MATCH_BOX_DEG, yn } from './crossings.ts';
import { IMPORT_STATEMENT_TIMEOUT } from './import.ts';

export const SIGNALS_JOB = 'signals_import';
export const SIGNALS_SOURCE_KEY = 'signals_std';
export const SIGNAL_MATCH_M = 30;

const COLS = {
  lat: ['위도', 'WGS84위도', 'LAT', 'latitude'],
  lng: ['경도', 'WGS84경도', 'LON', 'LNG', 'longitude'],
  audio: ['시각장애인용음향신호기유무', '음향신호기유무', '음향신호기설치여부'],
  remaining: ['잔여시간표시기유무'],
  button: ['보행자작동신호기유무'],
  date: ['데이터기준일자', '기준일자'],
};

export interface SignalsResult {
  status: 'SUCCEEDED' | 'FAILED';
  ingestRunId: number;
  error?: string;
  stats?: {
    read: number;
    no_coordinates: number;
    matched_signals: number;
    unmatched_signals: number;
    nodes_updated: number;
    conflicts: number;
    audio_true: number;
    remaining_true: number;
    button_true: number;
  };
}

export async function importSignals(
  pool: Pool,
  input: { regionCode: string; records: Record<string, string>[]; now?: Date },
): Promise<SignalsResult> {
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  await pool.query(
    `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
     values ($1, '전국신호등표준데이터', '공공데이터포털(지자체 제공)', '이용허락범위 제한 없음', 'manual', false)
     on conflict (key) do nothing`,
    [SIGNALS_SOURCE_KEY],
  );
  const src = await pool.query<{ id: string }>('select id from ops.data_source where key = $1', [
    SIGNALS_SOURCE_KEY,
  ]);
  const run = await pool.query<{ id: string }>(
    `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
    [Number(src.rows[0]!.id), SIGNALS_JOB, now],
  );
  const runId = Number(run.rows[0]!.id);
  const header = input.records[0] ? Object.keys(input.records[0]) : [];
  if (
    !COLS.lat.some((c) => header.includes(c)) ||
    !COLS.lng.some((c) => header.includes(c)) ||
    !COLS.audio.some((c) => header.includes(c))
  ) {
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
    audio: boolean | null;
    remaining: boolean | null;
    button: boolean | null;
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
      audio: yn(first(r, COLS.audio)),
      remaining: yn(first(r, COLS.remaining)),
      button: yn(first(r, COLS.button)),
      date: isoDate(first(r, COLS.date)),
    });
  });

  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '${IMPORT_STATEMENT_TIMEOUT}'`);
    const pairs = await c.query<{
      i: number;
      node_id: string;
      d: number;
      audio: boolean | null;
      remaining: boolean | null;
      button: boolean | null;
    }>(
      `select p.i, pn.id as node_id,
              st_distance(pn.geom::geography, st_setsrid(st_makepoint(p.lng, p.lat), 4326)::geography) as d,
              pn.has_audio_signal as audio, pn.remaining_time_display as remaining, pn.push_button_signal as button
         from jsonb_to_recordset($2::jsonb) as p(i int, lat float8, lng float8)
         join core.ped_node pn
           on pn.region_id = $1
          and pn.node_kind = 'CROSSING'
          and coalesce(pn.crossing_signal, '') <> 'UNCONTROLLED'
          and pn.geom && st_expand(st_setsrid(st_makepoint(p.lng, p.lat), 4326), $4)
          and st_dwithin(pn.geom::geography, st_setsrid(st_makepoint(p.lng, p.lat), 4326)::geography, $3)`,
      [regionId, JSON.stringify(points), SIGNAL_MATCH_M, MATCH_BOX_DEG],
    );
    const best = new Map<string, (typeof pairs.rows)[number]>();
    for (const m of pairs.rows) {
      const cur = best.get(m.node_id);
      if (!cur || m.d < cur.d) best.set(m.node_id, m);
    }
    const byI = new Map(points.map((p) => [p.i, p]));
    const usedSignals = new Set<number>();
    let conflicts = 0;
    let audioTrue = 0;
    let remainingTrue = 0;
    let buttonTrue = 0;
    const differs = (cur: boolean | null, next: boolean | null) =>
      cur !== null && next !== null && cur !== next;
    for (const [nodeId, m] of best) {
      const p = byI.get(m.i)!;
      usedSignals.add(m.i);
      if (
        differs(m.audio, p.audio) ||
        differs(m.remaining, p.remaining) ||
        differs(m.button, p.button)
      )
        conflicts += 1;
      if ((m.audio ?? p.audio) === true) audioTrue += 1;
      if ((m.remaining ?? p.remaining) === true) remainingTrue += 1;
      if ((m.button ?? p.button) === true) buttonTrue += 1;
      await c.query(
        `update core.ped_node set
                has_audio_signal = coalesce(has_audio_signal, $2),
                remaining_time_display = coalesce(remaining_time_display, $3),
                push_button_signal = coalesce(push_button_signal, $4),
                signal_source = $5,
                signal_data_date = coalesce($6::date, signal_data_date)
          where id = $1`,
        [nodeId, p.audio, p.remaining, p.button, SIGNALS_SOURCE_KEY, p.date],
      );
    }
    const dates = points.map((p) => p.date).filter(Boolean);
    const stats = {
      read: input.records.length,
      no_coordinates: noCoords,
      matched_signals: usedSignals.size,
      unmatched_signals: points.length - usedSignals.size,
      nodes_updated: best.size,
      conflicts,
      audio_true: audioTrue,
      remaining_true: remainingTrue,
      button_true: buttonTrue,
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
