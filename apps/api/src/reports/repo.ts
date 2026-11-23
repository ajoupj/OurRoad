import type { MyReportsResponse, ReportStatusResponse } from '@modu/contracts';
import type { Pool } from '@modu/db';
import { isoSeconds } from '../platform/ids.ts';
import type { ObjectStore } from '../platform/object-store.ts';
import type { ReportBuckets } from './deps.ts';

interface Row {
  id: string;
  public_id: string;
  public_code: string;
  status: ReportStatusResponse['status'];
  ai_status: ReportStatusResponse['ai_status'];
  ai_category: ReportStatusResponse['ai_category'];
  ai_confidence: number | null;
  final_type: ReportStatusResponse['final_type'];
  issue_status: ReportStatusResponse['issue_status'];
  created_at: Date;
  updated_at: Date;
}

const SELECT = `
  select r.id, r.public_id, r.public_code, r.status, r.ai_status, r.ai_category, r.ai_confidence, r.final_type,
         si.status as issue_status, r.created_at, r.updated_at
  from core.report r left join core.segment_issue si on si.id = r.issue_id`;

const classified = (r: Row) => r.ai_status === 'CLASSIFIED';

export async function getMyReport(
  pool: Pool,
  deviceId: number,
  publicId: string,
): Promise<ReportStatusResponse | null> {
  const { rows } = await pool.query<Row>(
    `${SELECT} where r.public_id = $1 and r.device_id = $2 and r.deleted_at is null`,
    [publicId, deviceId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    report_id: r.public_id,
    public_code: r.public_code,
    status: r.status,
    ai_status: r.ai_status,
    ai_category: classified(r) ? r.ai_category : null,
    ai_confidence:
      classified(r) && r.ai_confidence !== null ? Math.round(r.ai_confidence * 100) / 100 : null,
    final_type: r.final_type,
    issue_status: r.issue_status,
    deleted: false,
    created_at: isoSeconds(r.created_at),
    updated_at: isoSeconds(r.updated_at),
  };
}

const encodeCursor = (r: Row) =>
  Buffer.from(`${r.created_at.toISOString()}|${r.id}`).toString('base64url');
function decodeCursor(c: string | undefined): { at: string; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  if (!at || !id || !/^\d+$/.test(id) || Number.isNaN(Date.parse(at))) return null;
  return { at, id };
}

export async function listMyReports(
  pool: Pool,
  deviceId: number,
  q: { cursor?: string; limit: number },
): Promise<MyReportsResponse | 'bad-cursor'> {
  const cur = decodeCursor(q.cursor);
  if (q.cursor && !cur) return 'bad-cursor';
  const { rows } = await pool.query<Row>(
    `${SELECT} where r.device_id = $1 and r.deleted_at is null
       and ($2::timestamptz is null or (r.created_at, r.id) < ($2::timestamptz, $3::bigint))
     order by r.created_at desc, r.id desc limit $4`,
    [deviceId, cur?.at ?? null, cur?.id ?? null, q.limit + 1],
  );
  const page = rows.slice(0, q.limit);
  return {
    items: page.map((r) => ({
      report_id: r.public_id,
      public_code: r.public_code,
      category: r.final_type ?? (classified(r) ? r.ai_category : null),
      ai_status: r.ai_status,
      status: r.status,
      issue_status: r.issue_status,
      created_at: isoSeconds(r.created_at),
      updated_at: isoSeconds(r.updated_at),
    })),
    next_cursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]!) : null,
  };
}

export async function deleteMyReport(
  pool: Pool,
  store: ObjectStore | null,
  buckets: ReportBuckets | null,
  deviceId: number,
  publicId: string,
): Promise<boolean> {
  const client = await pool.connect();
  let keys: { quarantine: string | null; object: string | null };
  try {
    await client.query('begin');
    const found = await client.query<{ id: string; status: string }>(
      `select id, status from core.report where public_id = $1 and device_id = $2 and deleted_at is null for update`,
      [publicId, deviceId],
    );
    const r = found.rows[0];
    if (!r) {
      await client.query('rollback');
      return false;
    }
    const photo = await client.query<{ quarantine_key: string | null; object_key: string | null }>(
      `delete from core.report_photo where report_id = $1 returning quarantine_key, object_key`,
      [r.id],
    );
    keys = {
      quarantine: photo.rows[0]?.quarantine_key ?? null,
      object: photo.rows[0]?.object_key ?? null,
    };
    await client.query(
      `update core.report set note = null, device_id = null, deleted_at = now() where id = $1`,
      [r.id],
    );
    await client.query(
      `insert into core.report_transition (report_id, from_status, to_status, actor_type, actor_id, reason)
       values ($1, $2, $2, 'DEVICE', $3, 'DELETED_BY_REPORTER')`,
      [r.id, r.status, deviceId],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (store && buckets) {
    if (keys.quarantine) await store.delete(buckets.quarantine, keys.quarantine);
    if (keys.object) await store.delete(buckets.reports, keys.object);
  }
  return true;
}
