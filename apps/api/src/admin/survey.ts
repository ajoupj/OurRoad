import {
  SURVEY_AREAS_MAX,
  SURVEY_CANDIDATES_MAX,
  type AdminSurveyArea,
  type AdminSurveyCandidate,
  type AdminSurveyResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import { notInScope, type GuardDeps } from './guard.ts';

const AREAS_SQL = `
select a.source_ref as area_id, a.kind, a.name,
       case when a.kind like 'ACCIDENT%' then (a.stats->>'accidents')::int end as accidents,
       case when a.kind like 'ACCIDENT%' then (a.stats->>'casualties')::int end as casualties,
       to_char(a.observed_at, 'YYYY-MM-DD') as observed_at,
       st_asgeojson(st_multi(st_simplifypreservetopology(a.geom, 0.00002)), 6)::json as geometry
  from core.reference_area a
 where a.region_id = $1 and a.is_active
 order by a.kind, a.name
 limit ${SURVEY_AREAS_MAX}`;

const CANDIDATES_SQL = `
with a as (
  select id, kind, geom, case when kind like 'ACCIDENT%' then coalesce((stats->>'accidents')::int, 0) else 0 end as acc
    from core.reference_area where region_id = $1 and is_active
), hit as (
  select eg.id, eg.public_id, eg.name, eg.length_m, eg.geom,
         array_agg(distinct a.kind order by a.kind) as kinds,
         sum(a.acc)::int as accidents, count(distinct a.id)::int as areas,
         bool_or(a.kind like 'ACCIDENT%') as on_accident
    from core.edge_group eg join a on st_intersects(eg.geom, a.geom)
   where eg.region_id = $1
   group by eg.id
), cand as (
  select h.* from hit h
   where not coalesce((select bool_and(exists (
                         select 1 from core.v_edge_attribute_current v
                          where v.edge_id = pe.id and v.attribute = 'PASSABLE' and v.effective_status = 'CONFIRMED_OK'))
                        from core.ped_edge pe where pe.edge_group_id = h.id), false)
)
select c.public_id as segment_id, c.name, round(c.length_m::numeric, 1)::float8 as length_m, c.kinds as area_kinds,
       c.accidents, c.areas,
       (select count(*)::int from core.report r
         where r.edge_group_id = c.id and r.deleted_at is null and r.created_at >= $2::timestamptz - interval '30 days') as reports_30d,
       st_asgeojson(st_multi(c.geom), 6)::json as geometry,
       count(*) over ()::int as total
  from cand c
 order by c.on_accident desc, c.accidents desc, c.areas desc, reports_30d desc, c.length_m desc, c.public_id
 limit ${SURVEY_CANDIDATES_MAX}`;

export function createAdminSurveyHandlers({
  pool,
  guard,
  now,
}: {
  pool: Pool;
  guard: GuardDeps;
  now: () => Date;
}) {
  async function surveyPriorities(req: FastifyRequest): Promise<AdminSurveyResponse> {
    const { regionCode } = req.params as { regionCode: string };
    const { rows: reg } = await pool.query<{ id: string }>(
      'select id from core.region where code = $1',
      [regionCode],
    );
    const id = reg[0] ? Number(reg[0].id) : null;
    const scope = req.admin!.regionIds;
    if (id === null || (scope !== null && !scope.includes(id))) {
      return notInScope(guard, req, { type: 'region', id: regionCode });
    }
    const areas = await pool.query<AdminSurveyArea>(AREAS_SQL, [id]);
    const cand = await pool.query<AdminSurveyCandidate & { total: number }>(CANDIDATES_SQL, [
      id,
      now(),
    ]);
    return {
      region_code: regionCode,
      areas: areas.rows,
      candidates: cand.rows.map(({ total: _t, ...c }) => c),
      candidates_total: cand.rows[0]?.total ?? 0,
      note_key: 'survey.note',
    };
  }
  return { surveyPriorities };
}
