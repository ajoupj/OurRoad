import { createHash } from 'node:crypto';
import {
  issue,
  parseFieldSurvey,
  type FieldSurveyIssue,
  type FieldSurveyRow,
} from '@modu/contracts';
import type { Pool, PoolClient } from 'pg';
import { activeThresholds } from '../lib/policy.ts';

export const FIELD_SURVEY_JOB = 'field_survey_import';
export const FIELD_SURVEY_SOURCE_KEY = 'field_survey';
export const MATCH_RADIUS_M = 15;
export const END_MAX_M = 300;
export const EVIDENCE_VALID_MONTHS = 12;

type Attribute =
  | 'PASSABLE'
  | 'STAIRS'
  | 'SLOPE'
  | 'KERB'
  | 'WIDTH'
  | 'DISCONTINUITY'
  | 'CONSTRUCTION'
  | 'TACTILE'
  | 'SURFACE';
type Status = 'CONFIRMED_OK' | 'CONFIRMED_VIOLATION' | 'UNKNOWN';

export interface EvidenceDraft {
  attribute: Attribute;
  valueNum: number | null;
  valueText: string | null;
  status: Status;
  validUntil: string;
}

export interface Thresholds {
  maxAbsSlopePct: number;
  maxKerbCm: number;
  minWidthM: number;
}

export const kstDate = (iso: string) =>
  new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10);

const addMonths = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export function evidenceDrafts(row: FieldSurveyRow, t: Thresholds): EvidenceDraft[] {
  const until = addMonths(kstDate(row.surveyed_at), EVIDENCE_VALID_MONTHS);
  const out: EvidenceDraft[] = [];
  const push = (
    a: Attribute,
    status: Status,
    num: number | null = null,
    text: string | null = null,
  ) => out.push({ attribute: a, valueNum: num, valueText: text, status, validUntil: until });
  const ok = (bad: boolean): Status => (bad ? 'CONFIRMED_VIOLATION' : 'CONFIRMED_OK');
  if (row.passable !== null) push('PASSABLE', ok(!row.passable));
  if (row.stairs_present !== null) push('STAIRS', ok(row.stairs_present), row.step_count);
  if (row.slope_pct !== null)
    push('SLOPE', ok(Math.abs(row.slope_pct) > t.maxAbsSlopePct), row.slope_pct);
  if (row.kerb_height_cm !== null)
    push('KERB', ok(row.kerb_height_cm > t.maxKerbCm), row.kerb_height_cm);
  if (row.effective_width_m !== null)
    push('WIDTH', ok(row.effective_width_m < t.minWidthM), row.effective_width_m);
  if (row.discontinuity !== null) push('DISCONTINUITY', ok(row.discontinuity));
  if (row.construction_until !== null && row.construction_until >= kstDate(row.surveyed_at))
    out.push({
      attribute: 'CONSTRUCTION',
      valueNum: null,
      valueText: null,
      status: 'CONFIRMED_VIOLATION',
      validUntil: row.construction_until,
    });
  if (row.tactile_paving !== null) push('TACTILE', 'CONFIRMED_OK', null, row.tactile_paving);
  if (row.surface !== null) push('SURFACE', 'CONFIRMED_OK', null, row.surface);
  return out;
}

export const rowSha = (row: FieldSurveyRow) =>
  createHash('sha256').update(JSON.stringify(row)).digest('hex');

interface GroupEdge {
  id: number;
  source: number;
  target: number;
  length: number;
}

export function pathWithinGroup(
  edges: GroupEdge[],
  startEdge: number,
  endEdge: number,
): { edges: number[]; lengthM: number } | null {
  const byId = new Map(edges.map((e) => [e.id, e]));
  const s = byId.get(startEdge);
  const t = byId.get(endEdge);
  if (!s || !t) return null;
  if (startEdge === endEdge) return { edges: [startEdge], lengthM: s.length };
  const adj = new Map<number, GroupEdge[]>();
  for (const e of edges) {
    if (e.id === startEdge || e.id === endEdge) continue;
    for (const n of [e.source, e.target]) adj.set(n, [...(adj.get(n) ?? []), e]);
  }
  const dist = new Map<number, number>([
    [s.source, 0],
    [s.target, 0],
  ]);
  const via = new Map<number, number[]>([
    [s.source, []],
    [s.target, []],
  ]);
  const done = new Set<number>();
  const goal = new Set([t.source, t.target]);
  for (;;) {
    let u: number | null = null;
    for (const [n, d] of dist) if (!done.has(n) && (u === null || d < dist.get(u)!)) u = n;
    if (u === null) return null;
    if (goal.has(u)) {
      const mid = via.get(u)!;
      const lengthM = s.length + t.length + dist.get(u)!;
      return { edges: [startEdge, ...mid, endEdge], lengthM };
    }
    done.add(u);
    for (const e of adj.get(u) ?? []) {
      const v = e.source === u ? e.target : e.source;
      const nd = dist.get(u)! + e.length;
      if (nd < (dist.get(v) ?? Infinity)) {
        dist.set(v, nd);
        via.set(v, [...via.get(u)!, e.id]);
      }
    }
  }
}

export interface PlannedRow {
  row: number;
  value: FieldSurveyRow;
  sha: string;
  matchedEdgeId: number | null;
  matchDistanceM: number | null;
  edges: number[];
  drafts: EvidenceDraft[];
  unchanged: boolean;
}

export interface FieldSurveyImportResult {
  status: 'REJECTED' | 'DRY_RUN_OK' | 'SUCCEEDED' | 'SKIPPED_DUPLICATE';
  ingestRunId: number | null;
  issues: FieldSurveyIssue[];
  summary: {
    rows: number;
    valid_rows: number;
    unchanged_rows: number;
    unmatched_rows: number;
    edges_touched: number;
    evidence_rows: number;
    superseded: number;
    withdrawn: number;
    errors: number;
    warnings: number;
  };
}

async function nearestEdge(db: Pool, regionId: number, lng: number, lat: number) {
  const { rows } = await db.query<{ id: string; group_id: string | null; d: number }>(
    `select pe.id, pe.edge_group_id as group_id,
            st_distance(pe.geom::geography, st_setsrid(st_makepoint($2, $3), 4326)::geography) as d
       from core.ped_edge pe
      where pe.region_id = $1
        and st_dwithin(pe.geom::geography, st_setsrid(st_makepoint($2, $3), 4326)::geography, $4)
      order by d limit 1`,
    [regionId, lng, lat, MATCH_RADIUS_M],
  );
  const r = rows[0];
  return r
    ? { id: Number(r.id), groupId: r.group_id === null ? null : Number(r.group_id), d: r.d }
    : null;
}

export async function planFieldSurvey(
  pool: Pool,
  input: { regionCode: string; records: Record<string, string>[]; now: Date },
): Promise<{ regionId: number; rows: PlannedRow[]; issues: FieldSurveyIssue[]; policy: string }> {
  const region = await pool.query<{ id: string }>(
    'select id from core.region where code = $1 and boundary is not null',
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const th = await activeThresholds(pool);
  const t: Thresholds = th;
  const version = th.version;
  const parsed = parseFieldSurvey(input.records, { now: input.now });
  const issues = [...parsed.issues];
  const rows: PlannedRow[] = [];
  for (const { row, value } of parsed.rows) {
    const add = (column: string | null, code: Parameters<typeof issue>[3]) =>
      issues.push(issue(row, value.record_id, column, code));
    const inside = await pool.query<{ ok: boolean }>(
      `select st_dwithin(g.boundary::geography, st_setsrid(st_makepoint($2, $3), 4326)::geography, g.service_buffer_m) as ok
         from core.region g where g.id = $1`,
      [regionId, value.lng, value.lat],
    );
    if (!inside.rows[0]?.ok) {
      add('lat', 'OUTSIDE_SERVICE_AREA');
      continue;
    }
    const start = await nearestEdge(pool, regionId, value.lng, value.lat);
    let edges: number[] = [];
    if (!start) add('lat', 'NO_EDGE_MATCH');
    else edges = [start.id];
    if (start && value.end_lat !== null && value.end_lng !== null) {
      const end = await nearestEdge(pool, regionId, value.end_lng, value.end_lat);
      let path: ReturnType<typeof pathWithinGroup> = null;
      if (end && start.groupId !== null && end.groupId === start.groupId) {
        const ge = await pool.query<{
          id: string;
          source: string;
          target: string;
          length_m: number;
        }>('select id, source, target, length_m from core.ped_edge where edge_group_id = $1', [
          start.groupId,
        ]);
        path = pathWithinGroup(
          ge.rows.map((e) => ({
            id: Number(e.id),
            source: Number(e.source),
            target: Number(e.target),
            length: e.length_m,
          })),
          start.id,
          end.id,
        );
      }
      if (!path || path.lengthM > END_MAX_M) {
        add('end_lat', 'END_POINT_INVALID');
        continue;
      }
      edges = path.edges;
    }
    if (value.point_kind === 'BUS_STOP' && value.stop_station_id) {
      const st = await pool.query('select 1 from core.bus_station where station_id = $1', [
        value.stop_station_id,
      ]);
      if (!st.rowCount) add('stop_station_id', 'STOP_NOT_FOUND');
    }
    const sha = rowSha(value);
    const prev = await pool.query<{ row_sha: string | null }>(
      `select row_sha from core.field_survey_record where region_id = $1 and record_id = $2
        order by id desc limit 1`,
      [regionId, value.record_id],
    );
    rows.push({
      row,
      value,
      sha,
      matchedEdgeId: start?.id ?? null,
      matchDistanceM: start ? Math.round(start.d * 10) / 10 : null,
      edges,
      drafts: edges.length > 0 ? evidenceDrafts(value, t) : [],
      unchanged: prev.rows[0]?.row_sha === sha,
    });
  }
  issues.sort((a, b) => a.row - b.row);
  return { regionId, rows, issues, policy: version };
}

async function ensureDataSource(db: PoolClient): Promise<number> {
  await db.query(
    `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
     values ($1, '현장 조사', '모두의 길 현장 조사(조사원 코드)', '자체 조사 자료', 'manual', true)
     on conflict (key) do nothing`,
    [FIELD_SURVEY_SOURCE_KEY],
  );
  const { rows } = await db.query<{ id: string }>('select id from ops.data_source where key = $1', [
    FIELD_SURVEY_SOURCE_KEY,
  ]);
  return Number(rows[0]!.id);
}

export async function importFieldSurvey(
  pool: Pool,
  input: {
    regionCode: string;
    records: Record<string, string>[];
    now?: Date;
    apply?: boolean;
    isDemo?: boolean;
  },
): Promise<FieldSurveyImportResult> {
  const now = input.now ?? new Date();
  const plan = await planFieldSurvey(pool, { ...input, now });
  const errors = plan.issues.filter((i) => i.severity === 'ERROR').length;
  const changed = plan.rows.filter((r) => !r.unchanged);
  const summary: FieldSurveyImportResult['summary'] = {
    rows: input.records.length,
    valid_rows: plan.rows.length,
    unchanged_rows: plan.rows.length - changed.length,
    unmatched_rows: plan.rows.filter((r) => r.edges.length === 0).length,
    edges_touched: new Set(changed.flatMap((r) => r.edges)).size,
    evidence_rows: changed.reduce((s, r) => s + r.edges.length * r.drafts.length, 0),
    superseded: 0,
    withdrawn: 0,
    errors,
    warnings: plan.issues.length - errors,
  };
  if (errors > 0) return { status: 'REJECTED', ingestRunId: null, issues: plan.issues, summary };
  if (!input.apply)
    return { status: 'DRY_RUN_OK', ingestRunId: null, issues: plan.issues, summary };

  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [
      `${FIELD_SURVEY_JOB}:${plan.regionId}`,
    ]);
    const sourceId = await ensureDataSource(c);
    const run = await c.query<{ id: string }>(
      `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
      [sourceId, FIELD_SURVEY_JOB, now],
    );
    const ingestRunId = Number(run.rows[0]!.id);
    const importId = `run-${ingestRunId}`;
    for (const r of changed) {
      const v = r.value;
      const rec = await c.query<{ id: string }>(
        `insert into core.field_survey_record
           (region_id, import_id, record_id, surveyor_code, surveyed_at, geom, end_geom, matched_edge_id, match_distance_m,
            passable, stairs_present, step_count, kerb_height_cm, slope_pct, effective_width_m, tactile_paving, surface,
            stop_facility, note, validation_errors, point_kind, cross_slope_pct, discontinuity, construction_until, row_sha, is_demo)
         values ($1, $2, $3, $4, $5, st_setsrid(st_makepoint($6, $7), 4326),
                 case when $8::float8 is null then null else st_setsrid(st_makepoint($8, $9), 4326) end,
                 $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
         returning id`,
        [
          plan.regionId,
          importId,
          v.record_id,
          v.surveyor_code,
          v.surveyed_at,
          v.lng,
          v.lat,
          v.end_lng,
          v.end_lat,
          r.matchedEdgeId,
          r.matchDistanceM,
          v.passable,
          v.stairs_present,
          v.step_count,
          v.kerb_height_cm,
          v.slope_pct,
          v.effective_width_m,
          v.tactile_paving,
          v.surface,
          v.point_kind === 'BUS_STOP'
            ? JSON.stringify({
                station_id: v.stop_station_id,
                has_shelter: v.stop_has_shelter,
                has_bis_display: v.stop_has_bis_display,
                has_audio_guide: v.stop_has_audio_guide,
                tactile_to_board: v.stop_tactile_to_board,
                boarding_space_ok: v.stop_boarding_space_ok,
              })
            : null,
          v.note,
          JSON.stringify(plan.issues.filter((i) => i.row === r.row)),
          v.point_kind,
          v.cross_slope_pct,
          v.discontinuity,
          v.construction_until,
          r.sha,
          input.isDemo ?? false,
        ],
      );
      const recordId = Number(rec.rows[0]!.id);
      const sourceRef = `field_survey_record:${recordId}`;
      const observed = kstDate(v.surveyed_at);
      const fresh = new Map<string, number>();
      for (const edgeId of r.edges) {
        for (const d of r.drafts) {
          const ins = await c.query<{ id: string }>(
            `insert into core.edge_attribute_evidence
               (edge_id, attribute, value_num, value_text, status, source_type, source_ref, observed_at, verified_at,
                valid_until, confidence, policy_version, is_demo)
             values ($1, $2, $3, $4, $5, 'FIELD_SURVEY', $6, $7, $7, $8, 'HIGH', $9, $10) returning id`,
            [
              edgeId,
              d.attribute,
              d.valueNum,
              d.valueText,
              d.status,
              sourceRef,
              observed,
              d.validUntil,
              plan.policy,
              input.isDemo ?? false,
            ],
          );
          fresh.set(`${edgeId}:${d.attribute}`, Number(ins.rows[0]!.id));
        }
      }
      const old = await c.query<{ id: string; edge_id: string; attribute: Attribute }>(
        `select e.id, e.edge_id, e.attribute
           from core.edge_attribute_evidence e
           join core.field_survey_record f on e.source_ref = 'field_survey_record:' || f.id
          where f.region_id = $1 and f.record_id = $2 and f.id <> $3 and e.superseded_by is null`,
        [plan.regionId, v.record_id, recordId],
      );
      for (const o of old.rows) {
        const key = `${o.edge_id}:${o.attribute}`;
        let by = fresh.get(key);
        if (by === undefined) {
          const w = await c.query<{ id: string }>(
            `insert into core.edge_attribute_evidence
               (edge_id, attribute, value_text, status, source_type, source_ref, observed_at, verified_at, confidence,
                policy_version, is_demo)
             values ($1, $2, 'WITHDRAWN', 'UNKNOWN', 'FIELD_SURVEY', $3, $4, $4, 'HIGH', $5, $6) returning id`,
            [o.edge_id, o.attribute, sourceRef, observed, plan.policy, input.isDemo ?? false],
          );
          by = Number(w.rows[0]!.id);
          fresh.set(key, by);
          summary.withdrawn += 1;
        }
        await c.query('update core.edge_attribute_evidence set superseded_by = $2 where id = $1', [
          o.id,
          by,
        ]);
        summary.superseded += 1;
      }
    }
    const status = changed.length === 0 ? 'SKIPPED_DUPLICATE' : 'SUCCEEDED';
    await c.query(
      `update ops.ingest_run set status = $2, finished_at = now(), record_count = $3, stats = $4 where id = $1`,
      [
        ingestRunId,
        status,
        changed.length,
        JSON.stringify({
          region: input.regionCode,
          ...summary,
          warnings_list: plan.issues.slice(0, 100),
        }),
      ],
    );
    await c.query('commit');
    if (changed.length > 0) {
      await pool
        .query('refresh materialized view concurrently core.mv_edge_constraint_flags')
        .catch(() =>
          pool
            .query('refresh materialized view core.mv_edge_constraint_flags')
            .catch(() => undefined),
        );
    }
    return { status, ingestRunId, issues: plan.issues, summary };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export function reportCsv(records: Record<string, string>[], issues: FieldSurveyIssue[]): string {
  const cols = records[0] ? Object.keys(records[0]) : [];
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [[...cols, 'error_codes'].join(',')];
  records.forEach((r, i) => {
    const codes = issues
      .filter((x) => x.row === i + 2)
      .map((x) => `${x.column ?? '-'}:${x.code}`)
      .join(' ');
    lines.push([...cols.map((c) => esc(r[c] ?? '')), esc(codes)].join(','));
  });
  return `${lines.join('\n')}\n`;
}
