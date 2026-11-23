import type { WalkRouteResponse } from '@modu/contracts';
import type { Queryable } from './area.sql.ts';

export const REPORT_FLAG_RADIUS_M = 30;
export const REPORT_FLAG_WINDOW_DAYS = 14;

const REPORT_HIT_SQL = `
with line as materialized (
  select l.n::int - 1 as r, st_setsrid(st_geomfromgeojson(l.gj), 4326)::geography as gg
  from unnest($1::text[]) with ordinality as l(gj, n)
)
select line.r, exists (
    select 1 from core.report rp
     where rp.status in ('RECEIVED', 'IN_REVIEW', 'LINKED')
       and rp.deleted_at is null
       and rp.created_at >= $2::timestamptz - make_interval(days => $3)
       and st_dwithin(rp.geom::geography, line.gg, $4)
       and not exists (
         select 1 from core.segment_issue si
          where si.id = rp.issue_id and si.status in ('CONFIRMED', 'NOT_CONFIRMED', 'RESOLVED')
       )
  ) as hit
from line
order by line.r`;

export async function flagNearbyReports(
  db: Queryable,
  response: WalkRouteResponse,
  now: Date,
): Promise<WalkRouteResponse> {
  if (response.routes.length === 0) return response;
  const { rows } = await db.query<{ r: number; hit: boolean }>(REPORT_HIT_SQL, [
    response.routes.map((r) => JSON.stringify(r.geometry)),
    now,
    REPORT_FLAG_WINDOW_DAYS,
    REPORT_FLAG_RADIUS_M,
  ]);
  const hit = new Set(rows.filter((row) => row.hit).map((row) => row.r));
  return {
    ...response,
    routes: response.routes.map((r, i) =>
      hit.has(i) ? { ...r, report_flags: ['UNVERIFIED_REPORT_NEARBY' as const] } : r,
    ),
  };
}
