import {
  HEAT_CANDIDATES_MAX,
  HEAT_MAX_SHADE_PCT,
  HEAT_MIN_PERCENTILE,
  type AdminHeatCandidate,
  type AdminHeatResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import { notInScope, type GuardDeps } from './guard.ts';

const VULNERABLE_KINDS = ['ZONE_ELDERLY', 'ZONE_DISABLED', 'ACCIDENT_ELDERLY'];

const HEAT_SQL = `
with m as (
  select pe.edge_group_id as gid,
    sum(pe.length_m * x.value) filter (where x.metric = 'LST_C')
      / nullif(sum(pe.length_m) filter (where x.metric = 'LST_C'), 0) as lst,
    sum(pe.length_m * x.percentile) filter (where x.metric = 'LST_C')
      / nullif(sum(pe.length_m) filter (where x.metric = 'LST_C'), 0) as lst_p,
    sum(pe.length_m * x.value) filter (where x.metric = 'SHADE_PCT')
      / nullif(sum(pe.length_m) filter (where x.metric = 'SHADE_PCT'), 0) as shade,
    sum(pe.length_m * x.value) filter (where x.metric = 'CANOPY_PCT')
      / nullif(sum(pe.length_m) filter (where x.metric = 'CANOPY_PCT'), 0) as canopy
  from core.ped_edge pe
  join core.edge_env_metric x on x.edge_id = pe.id
  where pe.region_id = $1 and pe.edge_group_id is not null
    and x.metric in ('LST_C', 'SHADE_PCT', 'CANOPY_PCT') and x.percentile is not null
  group by pe.edge_group_id
), hot as (
  select eg.id, eg.public_id, eg.name, eg.length_m, eg.geom, m.lst, m.lst_p, m.shade, m.canopy
  from m join core.edge_group eg on eg.id = m.gid
  where m.lst_p >= $2 and (m.shade is null or m.shade < $3) and eg.length_m >= 20
), z as (
  select h.id, array_remove(array_agg(distinct a.kind order by a.kind), null) as kinds
  from hot h
  left join core.reference_area a
    on a.region_id = $1 and a.is_active and a.kind = any($4::text[]) and st_intersects(h.geom, a.geom)
  group by h.id
), r as (
  select h.*, z.kinds,
    (select round(st_distance(f.geom::geography, h.geom::geography))::int
       from core.facility f
      where f.region_id = $1 and f.type = 'SHELTER' and f.status = 'ACTIVE'
      order by f.geom <-> st_centroid(h.geom) limit 1) as shelter_m
  from hot h join z on z.id = h.id
)
select r.public_id as segment_id, r.name, round(r.length_m::numeric, 1)::float8 as length_m,
       round(r.lst::numeric, 1)::float8 as lst_c, round(r.lst_p::numeric, 3)::float8 as heat_percentile,
       round(r.shade::numeric)::int as shade_pct, round(r.canopy::numeric)::int as canopy_pct,
       r.shelter_m, r.kinds as zone_kinds,
       st_asgeojson(st_multi(r.geom), 6)::json as geometry,
       count(*) over ()::int as total
  from r
 order by (cardinality(r.kinds) > 0) desc, r.shelter_m desc nulls first, r.lst desc, r.length_m desc, r.public_id
 limit ${HEAT_CANDIDATES_MAX}`;

const LST_DATES_SQL = `
select to_char(min(x.observed_date_from), 'YYYY-MM-DD') as d_from, to_char(max(x.observed_date_to), 'YYYY-MM-DD') as d_to
  from core.edge_env_metric x join core.ped_edge pe on pe.id = x.edge_id
 where pe.region_id = $1 and x.metric = 'LST_C'`;

export function createAdminHeatHandlers({ pool, guard }: { pool: Pool; guard: GuardDeps }) {
  async function heatPriorities(req: FastifyRequest): Promise<AdminHeatResponse> {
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
    const cand = await pool.query<AdminHeatCandidate & { total: number }>(HEAT_SQL, [
      id,
      HEAT_MIN_PERCENTILE,
      HEAT_MAX_SHADE_PCT,
      VULNERABLE_KINDS,
    ]);
    const dates = await pool.query<{ d_from: string | null; d_to: string | null }>(LST_DATES_SQL, [
      id,
    ]);
    return {
      region_code: regionCode,
      candidates: cand.rows.map(({ total: _t, ...c }) => c),
      candidates_total: cand.rows[0]?.total ?? 0,
      min_percentile: HEAT_MIN_PERCENTILE,
      max_shade_pct: HEAT_MAX_SHADE_PCT,
      lst_observed_from: dates.rows[0]?.d_from ?? null,
      lst_observed_to: dates.rows[0]?.d_to ?? null,
      note_key: 'heat.note',
    };
  }
  return { heatPriorities };
}
