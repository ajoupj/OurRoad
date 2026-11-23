import type { AdminRole, AuditAction } from '@modu/contracts';
import type { Pool } from '@modu/db';

export type Queryable = Pick<Pool, 'query'>;

export interface AuditActor {
  id: number;
  role: AdminRole;
}

export interface AuditEntry {
  actor: AuditActor | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  summary?: Record<string, unknown>;
  ipHash?: Buffer | null;
  requestId?: string | null;
}

const SECRET_KEY = /pass|token|secret|totp|otp|cookie|csrf|hash|authorization/i;

export function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !SECRET_KEY.test(k))
        .map(([k, v]) => [k, scrub(v)]),
    );
  }
  return value;
}

export async function writeAudit(db: Queryable, e: AuditEntry): Promise<void> {
  await db.query(
    `insert into ops.audit_log (actor_id, actor_role, action, target_type, target_id, summary, ip_hash, request_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      e.actor?.id ?? null,
      e.actor?.role ?? null,
      e.action,
      e.targetType,
      e.targetId,
      JSON.stringify(scrub(e.summary ?? {})),
      e.ipHash ?? null,
      e.requestId ?? null,
    ],
  );
}

export interface AuditListInput {
  organizationId: number | null;
  cursor?: string;
  limit: number;
  action?: string;
}

export async function listAudit(pool: Pool, q: AuditListInput) {
  if (q.cursor !== undefined && !/^\d{1,19}$/.test(q.cursor)) return 'bad-cursor' as const;
  const params: unknown[] = [q.limit + 1];
  const where: string[] = [];
  if (q.organizationId !== null) {
    params.push(q.organizationId);
    where.push(`u.organization_id = $${params.length}`);
  }
  if (q.cursor !== undefined) {
    params.push(q.cursor);
    where.push(`a.id < $${params.length}`);
  }
  if (q.action) {
    params.push(q.action);
    where.push(`a.action = $${params.length}`);
  }
  const { rows } = await pool.query<{
    id: string;
    at: Date;
    actor_public_id: string | null;
    actor_role: AdminRole | null;
    action: string;
    target_type: string;
    target_id: string;
    summary: Record<string, unknown>;
    request_id: string | null;
  }>(
    `select a.id, a.at, u.public_id as actor_public_id, a.actor_role, a.action, a.target_type, a.target_id,
            a.summary, a.request_id
       from ops.audit_log a
       left join core.admin_user u on u.id = a.actor_id
      ${where.length ? `where ${where.join(' and ')}` : ''}
      order by a.id desc
      limit $1`,
    params,
  );
  const page = rows.slice(0, q.limit);
  return {
    items: page.map((r) => ({
      at: r.at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      actor:
        r.actor_public_id && r.actor_role
          ? { user_id: r.actor_public_id, role: r.actor_role }
          : null,
      action: r.action,
      target_type: r.target_type,
      target_id: r.target_id,
      summary: r.summary,
      request_id: r.request_id,
    })),
    next_cursor: rows.length > q.limit ? page.at(-1)!.id : null,
  };
}
