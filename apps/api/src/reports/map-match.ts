import type { ReportCategory } from '@modu/contracts';
import type { Queryable } from '../routing/area.sql.ts';

export const MAP_MATCH_RADIUS_M = 30;
export const DUPLICATE_RADIUS_M = 30;
export const DUPLICATE_WINDOW_DAYS = 14;

export async function mapMatch(
  db: Queryable,
  regionId: number,
  loc: { lat: number; lng: number; accuracy_m: number },
): Promise<number | null> {
  if (loc.accuracy_m > MAP_MATCH_RADIUS_M) return null;
  const { rows } = await db.query<{ id: string }>(
    `with p as (select st_setsrid(st_makepoint($2, $3), 4326) as g)
     select eg.id from core.edge_group eg, p
     where eg.region_id = $1 and st_dwithin(eg.geom::geography, p.g::geography, $4)
     order by st_distance(eg.geom::geography, p.g::geography), eg.id
     limit 1`,
    [regionId, loc.lng, loc.lat, MAP_MATCH_RADIUS_M],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export async function recordDuplicateCandidates(
  db: Queryable,
  reportId: number,
  category: ReportCategory,
): Promise<number[]> {
  const { rows } = await db.query<{ ids: string[] | null }>(
    `with me as (select id, edge_group_id, geom, created_at from core.report where id = $1),
     c as (
       select r.id from core.report r, me
       where r.id <> me.id and me.edge_group_id is not null and r.edge_group_id = me.edge_group_id
         and r.deleted_at is null
         and coalesce(r.final_type, case when r.ai_status = 'CLASSIFIED' then r.ai_category end) = $2
         and st_dwithin(r.geom::geography, me.geom::geography, $3)
         and r.created_at >= me.created_at - make_interval(days => $4)
       order by r.id
     )
     update core.report set duplicate_candidate_ids = coalesce((select array_agg(id) from c), '{}')
     where id = $1
     returning duplicate_candidate_ids::text[] as ids`,
    [reportId, category, DUPLICATE_RADIUS_M, DUPLICATE_WINDOW_DAYS],
  );
  return (rows[0]?.ids ?? []).map(Number);
}
