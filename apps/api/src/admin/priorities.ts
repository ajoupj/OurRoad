import {
  PriorityFactorKey,
  type AdminPrioritiesQuery,
  type AdminPrioritiesResponse,
  type AdminPriorityItem,
  type IssueStatus,
  type PriorityCategory,
  type ReportCategory,
  type VulnerabilityLevel,
} from '@modu/contracts';
import { priorityCategoryOf, type CategoryScore } from '@modu/core';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import type { ScoreBreakdown } from '../priority/recompute.ts';
import { notInScope, type GuardDeps } from './guard.ts';

const KEYS = PriorityFactorKey.options;

interface SnapshotRow {
  edge_group_id: string;
  segment_id: string;
  name: string | null;
  score: number;
  vulnerability_level: VulnerabilityLevel;
  priority_category: PriorityCategory | null;
  score_breakdown: ScoreBreakdown;
  policy_version: string;
  computed_at: Date;
  is_demo: boolean;
}

export function createAdminPriorityHandlers({ pool, guard }: { pool: Pool; guard: GuardDeps }) {
  async function regionInScope(req: FastifyRequest, code: string): Promise<number> {
    const { rows } = await pool.query<{ id: string }>(
      'select id from core.region where code = $1',
      [code],
    );
    const id = rows[0] ? Number(rows[0].id) : null;
    const scope = req.admin!.regionIds;
    if (id === null || (scope !== null && !scope.includes(id))) {
      return notInScope(guard, req, { type: 'region', id: code });
    }
    return id;
  }

  async function list(req: FastifyRequest): Promise<AdminPrioritiesResponse> {
    const { regionCode } = req.params as { regionCode: string };
    const q = req.query as AdminPrioritiesQuery;
    const regionId = await regionInScope(req, regionCode);
    const offset = q.cursor ? Number.parseInt(q.cursor, 10) || 0 : 0;
    const cat = q.category ?? null;
    const scoreExpr = cat
      ? `(s.score_breakdown -> 'categories' -> $2::text ->> 'score')::float8`
      : 's.score::float8';
    const levelExpr = cat
      ? `(s.score_breakdown -> 'categories' -> $2::text ->> 'level')`
      : 's.vulnerability_level';
    const base = `from core.priority_snapshot s join core.edge_group eg on eg.id = s.edge_group_id
                  where s.region_id = $1 and s.is_latest`;
    const args: unknown[] = cat ? [regionId, cat] : [regionId];
    const counts = await pool.query<{ no_data: string; computed_at: Date | null }>(
      `select greatest(0, (select count(*) from core.edge_group where region_id = $1)
                          - count(*) filter (where ${levelExpr} <> 'NO_DATA'))::text as no_data,
              max(s.computed_at) as computed_at ${base}`,
      args,
    );
    const page = await pool.query<SnapshotRow>(
      `select s.edge_group_id, eg.public_id as segment_id, eg.name, ${scoreExpr} as score,
              ${levelExpr} as vulnerability_level, s.priority_category, s.score_breakdown,
              s.policy_version, s.computed_at, s.is_demo
         ${base} and ${levelExpr} <> 'NO_DATA'
        order by ${scoreExpr} desc, eg.public_id
        limit $${args.length + 1} offset $${args.length + 2}`,
      [...args, q.limit + 1, offset],
    );
    const more = page.rows.length > q.limit;
    const rows = page.rows.slice(0, q.limit);
    const ids = rows.map((r) => Number(r.edge_group_id));

    const issues = ids.length
      ? await pool.query<{
          edge_group_id: string;
          public_id: string;
          category: ReportCategory;
          status: IssueStatus;
        }>(
          `select edge_group_id, public_id, category, status from core.segment_issue
            where edge_group_id = any($1::bigint[]) and status not in ('RESOLVED', 'NOT_CONFIRMED')
            order by opened_at, id`,
          [ids],
        )
      : { rows: [] };
    const inspected = ids.length
      ? await pool.query<{ edge_group_id: string; last: string }>(
          `select si.edge_group_id, max((i.inspected_at at time zone 'Asia/Seoul')::date)::text as last
             from core.inspection i join core.segment_issue si on si.id = i.issue_id
            where si.edge_group_id = any($1::bigint[]) group by 1`,
          [ids],
        )
      : { rows: [] };
    const lastBy = new Map(inspected.rows.map((r) => [r.edge_group_id, r.last]));

    const items: AdminPriorityItem[] = rows.map((r, i) => {
      const b = r.score_breakdown;
      const shownCat = cat ?? r.priority_category;
      const cs: CategoryScore | undefined = shownCat ? b.categories[shownCat] : undefined;
      const pick = (f: (k: (typeof KEYS)[number]) => number) =>
        Object.fromEntries(KEYS.map((k) => [k, f(k)])) as AdminPriorityItem['breakdown'];
      return {
        rank: offset + i + 1,
        segment_id: r.segment_id,
        name: r.name,
        priority_category: shownCat,
        vulnerability_level: r.vulnerability_level,
        score: Math.round(Number(r.score) * 10) / 10,
        breakdown: pick((k) => cs?.factors[k].points ?? 0),
        values: pick((k) => cs?.factors[k].value ?? 0),
        missing: KEYS.filter((k) => cs?.factors[k].missing ?? true),
        report_count: cs?.report_count ?? 0,
        usage: b.usage,
        open_issues: issues.rows
          .filter(
            (x) =>
              x.edge_group_id === r.edge_group_id &&
              (!cat || priorityCategoryOf(x.category) === cat),
          )
          .map((x) => ({ issue_id: x.public_id, category: x.category, status: x.status })),
        last_inspected_on: lastBy.get(r.edge_group_id) ?? null,
        is_demo: r.is_demo,
      };
    });

    const latest = await pool.query<{ policy_version: string; score_breakdown: ScoreBreakdown }>(
      `select s.policy_version, s.score_breakdown ${base} order by s.computed_at desc, s.id desc limit 1`,
      [regionId],
    );
    const top = latest.rows[0];
    const c = counts.rows[0]!;
    return {
      policy_version: top?.policy_version ?? null,
      computed_at: c.computed_at ? c.computed_at.toISOString() : null,
      weights_status: top?.score_breakdown.weights_status ?? null,
      weights: top?.score_breakdown.weights ?? null,
      category: cat,
      items,
      no_data_count: Number(c.no_data),
      next_cursor: more ? String(offset + q.limit) : null,
    };
  }

  return { list };
}
