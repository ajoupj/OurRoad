import type { AdminRegionSummary } from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import { notInScope, type GuardDeps } from './guard.ts';

export function createAdminSummaryHandlers({
  pool,
  guard,
  now,
}: {
  pool: Pool;
  guard: GuardDeps;
  now: () => Date;
}) {
  async function summary(req: FastifyRequest): Promise<AdminRegionSummary> {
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
    const at = now();
    const { rows } = await pool.query<{
      levels: Record<string, number> | null;
      groups: number;
      received_7d: number;
      in_review: number;
      needs_review: number;
      inspection_pending: number;
      recheck_due: number;
      edges: number;
      passable_ok: number;
      priority_at: Date | null;
      bus_at: Date | null;
      demo: boolean;
    }>(
      `select
         (select json_object_agg(l, n) from (select s.vulnerability_level as l, count(*)::int as n
             from core.priority_snapshot s where s.region_id = $1 and s.is_latest group by 1) x) as levels,
         (select count(*)::int from core.edge_group where region_id = $1) as groups,
         (select count(*)::int from core.report where region_id = $1 and deleted_at is null
             and created_at >= $2::timestamptz - interval '7 days') as received_7d,
         (select count(*)::int from core.report where region_id = $1 and deleted_at is null and status = 'IN_REVIEW') as in_review,
         (select count(*)::int from core.report where region_id = $1 and deleted_at is null
             and status in ('RECEIVED', 'IN_REVIEW') and ai_status in ('UNCERTAIN', 'FAILED')) as needs_review,
         (select count(*)::int from core.segment_issue where region_id = $1 and status in ('OPEN', 'INSPECTION_PENDING')) as inspection_pending,
         (select count(*)::int from core.improvement_action a join core.segment_issue si on si.id = a.issue_id
             where si.region_id = $1 and a.recheck_result is null
               and a.recheck_due_at <= (($2::timestamptz at time zone 'Asia/Seoul')::date + 14)) as recheck_due,
         (select count(*)::int from core.ped_edge where region_id = $1) as edges,
         (select count(distinct e.edge_id)::int from core.edge_attribute_evidence e join core.ped_edge pe on pe.id = e.edge_id
             where pe.region_id = $1 and e.attribute = 'PASSABLE' and e.status = 'CONFIRMED_OK' and e.superseded_by is null) as passable_ok,
         (select max(computed_at) from core.priority_snapshot where region_id = $1) as priority_at,
         (select max(rs.synced_at) from core.bus_route_station rs join core.bus_station bs on bs.station_id = rs.station_id
             where bs.region_id = $1) as bus_at,
         (exists (select 1 from core.edge_group where region_id = $1 and is_demo)
           or exists (select 1 from core.segment_issue where region_id = $1 and is_demo)) as demo`,
      [id, at],
    );
    const r = rows[0]!;
    const lv = r.levels ?? {};
    const known = ['VERY_HIGH', 'HIGH', 'CAUTION', 'GOOD', 'NO_DATA'].reduce(
      (a, k) => a + (lv[k] ?? 0),
      0,
    );
    return {
      region_code: regionCode,
      segments_by_level: {
        VERY_HIGH: lv.VERY_HIGH ?? 0,
        HIGH: lv.HIGH ?? 0,
        CAUTION: lv.CAUTION ?? 0,
        GOOD: lv.GOOD ?? 0,
        NO_DATA: (lv.NO_DATA ?? 0) + Math.max(0, r.groups - known),
      },
      reports: {
        received_7d: r.received_7d,
        in_review: r.in_review,
        needs_human_review: r.needs_review,
      },
      issues: { inspection_pending: r.inspection_pending, recheck_due_14d: r.recheck_due },
      coverage: {
        verified_passable_ratio:
          r.edges > 0 ? Math.round((r.passable_ok / r.edges) * 1000) / 1000 : null,
      },
      data_freshness: {
        priority_computed_at: r.priority_at ? r.priority_at.toISOString() : null,
        bus_reference_synced_at: r.bus_at ? r.bus_at.toISOString() : null,
      },
      has_demo_data: r.demo,
    };
  }
  return { summary };
}
