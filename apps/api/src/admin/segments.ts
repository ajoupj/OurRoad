import {
  PriorityFactorKey,
  SEGMENTS_BBOX_MAX_KM2,
  SEGMENTS_MAX,
  type AdminSegmentDetail,
  type AdminSegmentsQuery,
  type AdminSegmentsResponse,
} from '@modu/contracts';
import { koreaToday } from '@modu/core';
import type { ScoreBreakdown } from '../priority/recompute.ts';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import { ProblemError } from '../platform/problem.ts';
import { PASSED_30D_SQL } from '../routing/passed.ts';
import { notInScope, type GuardDeps } from './guard.ts';

const SEGMENTS_SQL = `
with box as (
  select case when $2::float8 is null
              then (select st_envelope(boundary) from core.region where id = $1)
              else st_makeenvelope($2, $3, $4, $5, 4326) end as g),
area as (select st_area(g::geography) / 1e6 as km2, st_xmin(g) as x1, st_ymin(g) as y1, st_xmax(g) as x2, st_ymax(g) as y2 from box)
select (select km2 from area) as km2, (select x1 from area) as x1, (select y1 from area) as y1,
       (select x2 from area) as x2, (select y2 from area) as y2,
       coalesce(json_agg(r order by r.segment_id) filter (where r.segment_id is not null), '[]') as rows
  from (
    select eg.public_id as segment_id, eg.name, st_asgeojson(eg.geom, 6)::json as geom, eg.length_m,
           coalesce(ps.vulnerability_level, 'NO_DATA') as level, ps.score, ps.priority_category,
           (eg.is_demo or coalesce(ps.is_demo, false)) as is_demo,
           (select count(*)::int from core.segment_issue si
             where si.edge_group_id = eg.id and si.status not in ('RESOLVED', 'NOT_CONFIRMED')) as open_issues,
           (select count(*)::int from core.report r
             where r.edge_group_id = eg.id and r.deleted_at is null and r.created_at >= $7::timestamptz - interval '30 days') as reports_30d,
           (select to_char(max(i.inspected_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') from core.inspection i
              join core.segment_issue si on si.id = i.issue_id where si.edge_group_id = eg.id) as last_inspected,
           coalesce((select bool_and(exists (
                        select 1 from core.v_edge_attribute_current v
                         where v.edge_id = pe.id and v.attribute = 'PASSABLE' and v.effective_status = 'CONFIRMED_OK'))
                       from core.ped_edge pe where pe.edge_group_id = eg.id), false) as passable,
           ${PASSED_30D_SQL('eg.id', '$8')} as passed_30d
      from core.edge_group eg
      left join core.priority_snapshot ps on ps.edge_group_id = eg.id and ps.is_latest
     where eg.region_id = $1 and st_intersects(eg.geom, (select g from box))
       and ($6::text is null or coalesce(ps.vulnerability_level, 'NO_DATA') = $6)
     limit ${SEGMENTS_MAX + 1}
  ) r`;

export function createAdminSegmentHandlers({
  pool,
  guard,
  now,
}: {
  pool: Pool;
  guard: GuardDeps;
  now: () => Date;
}) {
  async function segments(req: FastifyRequest): Promise<AdminSegmentsResponse> {
    const { regionCode } = req.params as { regionCode: string };
    const q = req.query as AdminSegmentsQuery;
    const { rows: reg } = await pool.query<{ id: string }>(
      'select id from core.region where code = $1',
      [regionCode],
    );
    const id = reg[0] ? Number(reg[0].id) : null;
    const scope = req.admin!.regionIds;
    if (id === null || (scope !== null && !scope.includes(id))) {
      return notInScope(guard, req, { type: 'region', id: regionCode });
    }
    const b = q.bbox ? q.bbox.split(',').map(Number) : null;
    if (b && (b[0]! >= b[2]! || b[1]! >= b[3]!)) {
      throw new ProblemError('validation-failed', { detail: 'bbox-invalid' });
    }
    const { rows } = await pool.query<{
      km2: number | null;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      rows: {
        segment_id: string;
        name: string | null;
        geom: { type: 'MultiLineString'; coordinates: [number, number][][] };
        length_m: number;
        level: AdminSegmentsResponse['features'][number]['properties']['vulnerability_level'];
        score: number | null;
        priority_category: AdminSegmentsResponse['features'][number]['properties']['priority_category'];
        is_demo: boolean;
        open_issues: number;
        reports_30d: number;
        last_inspected: string | null;
        passable: boolean;
        passed_30d: number | null;
      }[];
    }>(SEGMENTS_SQL, [
      id,
      b?.[0] ?? null,
      b?.[1] ?? null,
      b?.[2] ?? null,
      b?.[3] ?? null,
      q.level ?? null,
      now(),
      koreaToday(now()),
    ]);
    const r = rows[0]!;
    if (r.km2 === null)
      throw new ProblemError('validation-failed', { detail: 'region-without-boundary' });
    if (r.km2 > SEGMENTS_BBOX_MAX_KM2) {
      throw new ProblemError('validation-failed', { detail: 'bbox-too-large' });
    }
    if (r.rows.length > SEGMENTS_MAX) {
      throw new ProblemError('validation-failed', { detail: 'bbox-too-large' });
    }
    const pv = await pool.query<{ policy_version: string; computed_at: Date }>(
      `select policy_version, computed_at from core.priority_snapshot
        where region_id = $1 and is_latest order by computed_at desc limit 1`,
      [id],
    );
    return {
      type: 'FeatureCollection',
      policy_version: pv.rows[0]?.policy_version ?? null,
      computed_at: pv.rows[0]?.computed_at.toISOString() ?? null,
      bbox: [r.x1, r.y1, r.x2, r.y2],
      features: r.rows.map((s) => ({
        type: 'Feature' as const,
        geometry: { type: 'MultiLineString' as const, coordinates: s.geom.coordinates },
        properties: {
          segment_id: s.segment_id,
          name: s.name,
          vulnerability_level: s.level,
          priority_score: s.score === null ? null : Math.round(s.score * 10) / 10,
          priority_category: s.priority_category,
          open_issue_count: s.open_issues,
          report_count_30d: s.reports_30d,
          last_inspected_at: s.last_inspected,
          verified_passable: s.passable,
          length_m: Math.round(s.length_m),
          is_demo: s.is_demo,
          passed_30d: s.passed_30d,
        },
      })),
    };
  }
  async function detail(req: FastifyRequest): Promise<AdminSegmentDetail> {
    const { segmentId } = req.params as { segmentId: string };
    const { rows: base } = await pool.query<{
      id: string;
      region_id: string;
      region_code: string;
      name: string | null;
      length_m: number;
      is_demo: boolean;
      passable: boolean;
      passed_30d: number | null;
    }>(
      `select eg.id, eg.region_id, r.code as region_code, eg.name, eg.length_m, eg.is_demo,
              ${PASSED_30D_SQL('eg.id', '$2')} as passed_30d,
              coalesce((select bool_and(exists (
                          select 1 from core.v_edge_attribute_current v
                           where v.edge_id = pe.id and v.attribute = 'PASSABLE' and v.effective_status = 'CONFIRMED_OK'))
                         from core.ped_edge pe where pe.edge_group_id = eg.id), false) as passable
         from core.edge_group eg join core.region r on r.id = eg.region_id
        where eg.public_id = $1`,
      [segmentId, koreaToday(now())],
    );
    const g = base[0];
    const scope = req.admin!.regionIds;
    if (!g || (scope !== null && !scope.includes(Number(g.region_id)))) {
      return notInScope(guard, req, { type: 'segment', id: segmentId });
    }
    const id = g.id;
    const [snap, attrs, issues, timeline, env] = await Promise.all([
      pool.query<{
        score: number;
        vulnerability_level: AdminSegmentDetail['vulnerability_level'];
        priority_category: AdminSegmentDetail['priority_category'];
        policy_version: string;
        computed_at: Date;
        score_breakdown: ScoreBreakdown;
      }>(
        `select score, vulnerability_level, priority_category, policy_version, computed_at, score_breakdown
           from core.priority_snapshot where edge_group_id = $1 and is_latest
          order by computed_at desc limit 1`,
        [id],
      ),
      pool.query<{
        attribute: AdminSegmentDetail['attributes'][number]['attribute'];
        total: number;
        ok: number;
        violation: number;
        unknown: number;
        vmin: number | null;
        vmax: number | null;
        sources: AdminSegmentDetail['attributes'][number]['sources'];
        vfrom: string | null;
        vto: string | null;
        until: string | null;
      }>(
        `select v.attribute, count(*)::int as total,
                count(*) filter (where v.effective_status = 'CONFIRMED_OK')::int as ok,
                count(*) filter (where v.effective_status = 'CONFIRMED_VIOLATION')::int as violation,
                count(*) filter (where v.effective_status = 'UNKNOWN')::int as unknown,
                min(v.value_num) as vmin, max(v.value_num) as vmax,
                array_agg(distinct v.source_type order by v.source_type) as sources,
                to_char(min(v.verified_at), 'YYYY-MM-DD') as vfrom, to_char(max(v.verified_at), 'YYYY-MM-DD') as vto,
                to_char(min(v.valid_until), 'YYYY-MM-DD') as until
           from core.v_edge_attribute_current v
           join core.ped_edge pe on pe.id = v.edge_id
          where pe.edge_group_id = $1 and v.source_type <> 'SATELLITE_DERIVED'
          group by v.attribute order by v.attribute`,
        [id],
      ),
      pool.query<{
        issue_id: string;
        category: AdminSegmentDetail['issues'][number]['category'];
        status: AdminSegmentDetail['issues'][number]['status'];
        report_count: number;
        opened_on: string;
      }>(
        `select public_id as issue_id, category, status, report_count,
                to_char(opened_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as opened_on
           from core.segment_issue where edge_group_id = $1 order by opened_at desc, id desc limit 50`,
        [id],
      ),
      pool.query<{
        at: Date;
        kind: AdminSegmentDetail['timeline'][number]['kind'];
        issue_id: string;
        result: AdminSegmentDetail['timeline'][number]['result'];
      }>(
        `select * from (
           select i.inspected_at as at, 'INSPECTION' as kind, si.public_id as issue_id, i.result
             from core.inspection i join core.segment_issue si on si.id = i.issue_id where si.edge_group_id = $1
           union all
           select a.planned_at::timestamptz, 'ACTION_PLANNED', si.public_id, null
             from core.improvement_action a join core.segment_issue si on si.id = a.issue_id where si.edge_group_id = $1
           union all
           select a.done_at::timestamptz, 'ACTION_DONE', si.public_id, null
             from core.improvement_action a join core.segment_issue si on si.id = a.issue_id
            where si.edge_group_id = $1 and a.done_at is not null
           union all
           select a.recheck_at::timestamptz, 'RECHECK', si.public_id, a.recheck_result
             from core.improvement_action a join core.segment_issue si on si.id = a.issue_id
            where si.edge_group_id = $1 and a.recheck_at is not null
         ) t order by at desc limit 100`,
        [id],
      ),
      pool.query<{ metric: string; p: number | null; d: string | null }>(
        `select m.metric,
                sum(m.percentile * pe.length_m) / nullif(sum(pe.length_m) filter (where m.percentile is not null), 0) as p,
                to_char(max(coalesce(m.observed_date_to, m.observed_date_from)), 'YYYY-MM-DD') as d
           from core.edge_env_metric m join core.ped_edge pe on pe.id = m.edge_id
          where pe.edge_group_id = $1 and m.metric in ('LST_C', 'NDVI')
          group by m.metric`,
        [id],
      ),
    ]);
    const s = snap.rows[0];
    const cat = s?.priority_category ?? null;
    const cs = cat ? s?.score_breakdown.categories[cat] : undefined;
    const keys = PriorityFactorKey.options;
    const envBy = new Map(env.rows.map((r) => [r.metric, r]));
    const pct = (m: string) => {
      const v = envBy.get(m)?.p;
      return v === null || v === undefined
        ? null
        : Math.round(Math.min(1, Math.max(0, Number(v))) * 1000) / 1000;
    };
    return {
      segment_id: segmentId,
      name: g.name,
      region_code: g.region_code,
      length_m: Math.round(g.length_m),
      is_demo: g.is_demo,
      vulnerability_level: s?.vulnerability_level ?? 'NO_DATA',
      score: s ? Math.round(Number(s.score) * 10) / 10 : null,
      priority_category: cat,
      policy_version: s?.policy_version ?? null,
      computed_at: s?.computed_at.toISOString() ?? null,
      breakdown: cs
        ? (Object.fromEntries(
            keys.map((k) => [k, cs.factors[k].points]),
          ) as AdminSegmentDetail['breakdown'])
        : null,
      missing: cs ? keys.filter((k) => cs.factors[k].missing) : [],
      usage: s?.score_breakdown.usage ?? null,
      verified_passable: g.passable,
      passed_30d: g.passed_30d,
      attributes: attrs.rows.map((a) => ({
        attribute: a.attribute,
        total: a.total,
        ok: a.ok,
        violation: a.violation,
        unknown: a.unknown,
        value_min: a.vmin === null ? null : Math.round(Number(a.vmin) * 100) / 100,
        value_max: a.vmax === null ? null : Math.round(Number(a.vmax) * 100) / 100,
        sources: a.sources,
        verified_from: a.vfrom,
        verified_to: a.vto,
        valid_until: a.until,
      })),
      issues: issues.rows,
      timeline: timeline.rows.map((t) => ({
        at: t.at.toISOString(),
        kind: t.kind,
        issue_id: t.issue_id,
        result: t.result,
      })),
      environment:
        env.rows.length > 0
          ? {
              lst_percentile: pct('LST_C'),
              ndvi_percentile: pct('NDVI'),
              lst_observed: envBy.get('LST_C')?.d ?? null,
              ndvi_observed: envBy.get('NDVI')?.d ?? null,
              note_key: 'env.reference_only',
            }
          : null,
    };
  }

  return { segments, detail };
}
