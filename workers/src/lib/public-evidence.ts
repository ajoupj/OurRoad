import type { PoolClient } from 'pg';

export interface PublicEvidenceDraft {
  edgeId: number;
  ref: string;
  attribute: 'PASSABLE' | 'WIDTH' | 'SURFACE' | 'STAIRS';
  status: 'CONFIRMED_OK' | 'CONFIRMED_VIOLATION';
  valueNum: number | null;
  valueText: string | null;
  observedAt: string;
  validUntil: string;
}

export interface PublicEvidenceWrite {
  inserted: number;
  superseded: number;
  withdrawn: number;
}

export async function writePublicEvidence(
  c: PoolClient,
  opts: {
    regionId: number;
    prefix: string;
    drafts: readonly PublicEvidenceDraft[];
    withdrawnAt: string;
    policyVersion: string;
  },
): Promise<PublicEvidenceWrite> {
  const { regionId, prefix, drafts, policyVersion } = opts;
  const ins = await c.query<{ id: string; edge_id: string; attribute: string }>(
    `insert into core.edge_attribute_evidence
       (edge_id, attribute, value_num, value_text, status, source_type, source_ref, observed_at, valid_until,
        confidence, policy_version, is_demo)
     select e, a, n, t, s, 'PUBLIC_DATA', $7 || r, o::date, v::date, 'MEDIUM', $10, false
       from unnest($1::bigint[], $2::text[], $3::float8[], $4::text[], $5::text[], $6::text[], $8::text[], $9::text[])
            as x(e, a, n, t, s, r, o, v)
     returning id, edge_id, attribute`,
    [
      drafts.map((d) => d.edgeId),
      drafts.map((d) => d.attribute),
      drafts.map((d) => d.valueNum),
      drafts.map((d) => d.valueText),
      drafts.map((d) => d.status),
      drafts.map((d) => d.ref),
      prefix,
      drafts.map((d) => d.observedAt),
      drafts.map((d) => d.validUntil),
      policyVersion,
    ],
  );
  const fresh = new Map(ins.rows.map((r) => [`${r.edge_id}:${r.attribute}`, Number(r.id)]));
  const newIds = ins.rows.map((r) => Number(r.id));
  const old = await c.query<{ id: string; edge_id: string; attribute: string; withdrawn: boolean }>(
    `select ev.id, ev.edge_id, ev.attribute, (ev.status = 'UNKNOWN' and ev.value_text = 'WITHDRAWN') as withdrawn
       from core.edge_attribute_evidence ev
       join core.ped_edge pe on pe.id = ev.edge_id and pe.region_id = $1
      where ev.source_type = 'PUBLIC_DATA' and starts_with(ev.source_ref, $2)
        and ev.superseded_by is null and not (ev.id = any($3::bigint[]))`,
    [regionId, prefix, newIds],
  );
  const out: PublicEvidenceWrite = { inserted: ins.rows.length, superseded: 0, withdrawn: 0 };
  for (const o of old.rows) {
    const key = `${o.edge_id}:${o.attribute}`;
    let by = fresh.get(key);
    if (by === undefined && o.withdrawn) continue;
    if (by === undefined) {
      const w = await c.query<{ id: string }>(
        `insert into core.edge_attribute_evidence
           (edge_id, attribute, value_text, status, source_type, source_ref, observed_at, confidence, policy_version, is_demo)
         values ($1, $2, 'WITHDRAWN', 'UNKNOWN', 'PUBLIC_DATA', $3, $4, 'MEDIUM', $5, false) returning id`,
        [o.edge_id, o.attribute, `${prefix}withdrawn`, opts.withdrawnAt, policyVersion],
      );
      by = Number(w.rows[0]!.id);
      fresh.set(key, by);
      out.withdrawn += 1;
    }
    await c.query('update core.edge_attribute_evidence set superseded_by = $2 where id = $1', [
      o.id,
      by,
    ]);
    out.superseded += 1;
  }
  return out;
}

export async function refreshConstraintFlags(pool: {
  query: (sql: string) => Promise<unknown>;
}): Promise<void> {
  await pool
    .query('refresh materialized view concurrently core.mv_edge_constraint_flags')
    .catch(() =>
      pool.query('refresh materialized view core.mv_edge_constraint_flags').catch(() => undefined),
    );
}
