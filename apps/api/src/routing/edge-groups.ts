import {
  EDGE_GROUP_EVIDENCE_MAX,
  type EdgeGroupEvidenceResponse,
  type EvidenceAttribute,
  type EvidenceSourceType,
  type EvidenceStatus,
} from '@modu/contracts';
import {
  classify,
  effectiveValidUntil,
  isFresh,
  isOkSource,
  koreaToday,
  type EvidenceRow,
} from '@modu/core';
import type { Queryable } from './area.sql.ts';
import type { RoutingPolicy } from './policy.ts';

type Item = EdgeGroupEvidenceResponse['attributes'][number];

const GROUP_SQL = `select eg.id::int as id, eg.public_id, eg.name from core.edge_group eg where eg.public_id = $1`;

const EVIDENCE_SQL = `
select e.attribute, e.status, e.source_type, e.source_ref, e.value_num, e.value_text, e.confidence,
  to_char(e.observed_at, 'YYYY-MM-DD') as observed_at,
  to_char(e.verified_at, 'YYYY-MM-DD') as verified_at,
  to_char(e.valid_until, 'YYYY-MM-DD') as valid_until
from core.edge_attribute_evidence e
join core.ped_edge pe on pe.id = e.edge_id
where pe.edge_group_id = $1 and e.superseded_by is null and e.source_type <> 'SATELLITE_DERIVED'
order by e.attribute, coalesce(e.verified_at, e.observed_at) desc, e.id desc
limit 500`;

const ISSUES_SQL = `
select count(*)::int as n from core.segment_issue
where edge_group_id = $1 and status not in ('RESOLVED', 'NOT_CONFIRMED')`;

const REPORTS_SQL = `
select exists (
  select 1 from core.report r, core.edge_group eg
  where eg.id = $1 and r.status in ('RECEIVED', 'IN_REVIEW') and r.deleted_at is null
    and r.observed_at >= $2::timestamptz - interval '14 days'
    and st_dwithin(r.geom::geography, eg.geom::geography, 30)
) as nearby`;

function displayValue(row: EvidenceRow, status: EvidenceStatus): string | number | null {
  if (row.attribute === 'STAIRS') {
    if (status === 'CONFIRMED_VIOLATION') return 'PRESENT';
    if (status === 'CONFIRMED_OK') return 'NONE';
    return null;
  }
  return row.valueNum ?? row.valueText ?? null;
}

export async function getEdgeGroupEvidence(
  db: Queryable,
  publicId: string,
  policy: RoutingPolicy,
  now: Date,
): Promise<EdgeGroupEvidenceResponse | null> {
  const group = await db.query<{ id: number; public_id: string; name: string | null }>(GROUP_SQL, [
    publicId,
  ]);
  const g = group.rows[0];
  if (!g) return null;
  const today = koreaToday(now);
  const [ev, issues, reports] = await Promise.all([
    db.query<{
      attribute: EvidenceAttribute;
      status: EvidenceStatus;
      source_type: EvidenceSourceType;
      source_ref: string;
      value_num: number | null;
      value_text: string | null;
      confidence: Item['confidence'];
      observed_at: string;
      verified_at: string | null;
      valid_until: string | null;
    }>(EVIDENCE_SQL, [g.id]),
    db.query<{ n: number }>(ISSUES_SQL, [g.id]),
    db.query<{ nearby: boolean }>(REPORTS_SQL, [g.id, now.toISOString()]),
  ]);

  const seen = new Set<string>();
  const items: Item[] = [];
  for (const r of ev.rows) {
    const row: EvidenceRow = {
      attribute: r.attribute,
      status: r.status,
      sourceType: r.source_type,
      sourceRef: r.source_ref,
      valueNum: r.value_num,
      valueText: r.value_text,
      observedAt: r.observed_at,
      verifiedAt: r.verified_at,
      validUntil: r.valid_until,
      supersededBy: null,
    };
    let status: EvidenceStatus;
    let reason: Item['reason'] = null;
    if (!isFresh(row, today, policy.eval.validityDays)) {
      status = 'UNKNOWN';
      reason = 'EXPIRED';
    } else {
      status = classify(row, policy.eval);
      if (status === 'CONFIRMED_OK' && !isOkSource(row, policy.eval)) status = 'UNKNOWN';
    }
    const item: Item = {
      attribute: row.attribute,
      value: displayValue(row, status),
      status,
      reason,
      source_type: row.sourceType,
      observed_at: row.observedAt,
      verified_at: row.verifiedAt,
      valid_until: effectiveValidUntil(row, policy.eval.validityDays),
      confidence: r.confidence,
    };
    const key = JSON.stringify([
      item.attribute,
      item.value,
      item.status,
      item.source_type,
      item.observed_at,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= EDGE_GROUP_EVIDENCE_MAX) break;
  }

  return {
    edge_group_id: g.public_id,
    name: g.name,
    attributes: items,
    open_issue_count: issues.rows[0]?.n ?? 0,
    unverified_report_nearby: reports.rows[0]?.nearby ?? false,
  };
}
