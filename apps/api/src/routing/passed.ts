import type { Pool } from '@modu/db';

const KST_OFFSET_MS = 9 * 3600 * 1000;

export function kstDay(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

const ADD_SQL = `
  insert into ops.segment_passed_daily as d (edge_group_id, day, count)
  select eg.id, $2::date, 1 from core.edge_group eg where eg.public_id = any($1::text[])
  on conflict (edge_group_id, day) do update set count = d.count + 1`;

export async function addPassed(
  pool: Pool,
  publicIds: readonly string[],
  at: Date,
): Promise<number> {
  const ids = [...new Set(publicIds)];
  const { rowCount } = await pool.query(ADD_SQL, [ids, kstDay(at)]);
  return rowCount ?? 0;
}

export const PASSED_30D_SQL = (edgeGroupIdExpr: string, dayParam: string) => `(
  select case when coalesce(sum(p.count), 0) >= 3 then sum(p.count)::int end
  from ops.segment_passed_daily p
  where p.edge_group_id = ${edgeGroupIdExpr} and p.day > ${dayParam}::date - 30 and p.day <= ${dayParam}::date)`;
