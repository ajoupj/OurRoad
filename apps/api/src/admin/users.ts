import {
  ADMIN_INVITE_HOURS,
  TOTP_REQUIRED_ROLES,
  type AdminInviteAcceptRequest,
  type AdminInviteResponse,
  type AdminRole,
  type AdminUser,
  type AdminUserCreatedResponse,
  type AdminUserCreateRequest,
  type AdminUserPatchRequest,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  keyedHash,
  newOpaqueToken,
  newTotpSecret,
  otpauthUri,
  parseTotpKey,
  PENDING_PASSWORD_HASH,
  verifyTotp,
} from '../platform/admin-crypto.ts';
import type { AdminSessions } from '../platform/admin-session.ts';
import { isoSeconds, ulid } from '../platform/ids.ts';
import { ProblemError } from '../platform/problem.ts';
import { writeAudit } from './audit.ts';
import { ipHashOf, notInScope, type GuardDeps } from './guard.ts';

export interface UsersDeps {
  pool: Pool;
  sessions: AdminSessions;
  sessionSecret: string | undefined;
  totpKey: string | undefined;
  now: () => Date;
}

interface UserRow {
  id: string;
  public_id: string;
  email: string;
  name: string;
  role: AdminRole;
  organization_id: string;
  organization_name: string;
  is_active: boolean;
  password_hash: string;
  locked_until: Date | null;
  last_login_at: Date | null;
  created_at: Date;
  row_version: number;
}

const USER_SELECT = `
  select u.id, u.public_id, u.email, u.name, u.role, u.organization_id, o.name as organization_name, u.is_active,
         u.password_hash, u.locked_until, u.last_login_at, u.created_at, u.row_version
    from core.admin_user u join core.organization o on o.id = u.organization_id`;

export function createUserHandlers(deps: UsersDeps) {
  const { pool, sessions, now } = deps;
  const guard: GuardDeps = { db: pool, secret: deps.sessionSecret };
  const secret = (): string => {
    if (!deps.sessionSecret) throw new ProblemError('not-ready');
    return deps.sessionSecret;
  };

  const toUser = (r: UserRow): AdminUser => ({
    user_id: r.public_id,
    email: r.email,
    name: r.name,
    role: r.role,
    organization: { id: Number(r.organization_id), name: r.organization_name },
    is_active: r.is_active,
    pending_invite: r.password_hash === PENDING_PASSWORD_HASH,
    locked: r.locked_until !== null && r.locked_until.getTime() > now().getTime(),
    last_login_at: r.last_login_at ? isoSeconds(r.last_login_at) : null,
    created_at: isoSeconds(r.created_at),
    row_version: r.row_version,
  });

  const orgScope = (req: FastifyRequest): number | null =>
    req.admin!.role === 'OPERATOR' ? null : req.admin!.organizationId;

  async function list(req: FastifyRequest) {
    const q = req.query as { cursor?: string; limit: number };
    if (q.cursor !== undefined && !/^\d{1,19}$/.test(q.cursor)) {
      throw new ProblemError('validation-failed', {
        errors: [{ path: 'cursor', code: 'invalid_format', message: 'bad cursor' }],
      });
    }
    const params: unknown[] = [q.limit + 1];
    const where: string[] = [];
    const scope = orgScope(req);
    if (scope !== null) {
      params.push(scope);
      where.push(`u.organization_id = $${params.length}`);
    }
    if (q.cursor !== undefined) {
      params.push(q.cursor);
      where.push(`u.id > $${params.length}`);
    }
    const { rows } = await pool.query<UserRow>(
      `${USER_SELECT} ${where.length ? `where ${where.join(' and ')}` : ''} order by u.id limit $1`,
      params,
    );
    const page = rows.slice(0, q.limit);
    return {
      items: page.map(toUser),
      next_cursor: rows.length > q.limit ? page.at(-1)!.id : null,
    };
  }

  async function create(req: FastifyRequest, reply: FastifyReply) {
    const body = req.body as AdminUserCreateRequest;
    const a = req.admin!;
    const key = secret();
    if (a.role !== 'OPERATOR') {
      if (body.organization_id !== a.organizationId) {
        return notInScope(guard, req, { type: 'organization', id: String(body.organization_id) });
      }
      if (body.role === 'OPERATOR') {
        await writeAudit(pool, {
          actor: { id: a.id, role: a.role },
          action: 'ACCESS_DENIED',
          targetType: 'organization',
          targetId: String(body.organization_id),
          summary: { reason: 'role', grant: 'OPERATOR' },
          ipHash: ipHashOf(key, req.ip),
          requestId: req.id,
        });
        throw new ProblemError('forbidden-role');
      }
    }
    const org = await pool.query<{ id: string }>('select id from core.organization where id = $1', [
      body.organization_id,
    ]);
    if (!org.rows[0]) throw new ProblemError('not-found');

    const t = now();
    const token = newOpaqueToken();
    const expires = new Date(t.getTime() + ADMIN_INVITE_HOURS * 3_600_000);
    const publicId = `us_${ulid(t.getTime())}`;
    const client = await pool.connect();
    try {
      await client.query('begin');
      const ins = await client.query<{ id: string }>(
        `insert into core.admin_user (public_id, organization_id, email, name, role, password_hash, is_active)
         values ($1, $2, $3, $4, $5, $6, false)
         on conflict (email) do nothing returning id`,
        [
          publicId,
          body.organization_id,
          body.email.trim(),
          body.name,
          body.role,
          PENDING_PASSWORD_HASH,
        ],
      );
      if (!ins.rows[0]) {
        await client.query('rollback');
        throw new ProblemError('conflict', { detail: 'email already registered' });
      }
      await client.query(
        `insert into core.admin_invite (user_id, token_hash, created_by, created_at, expires_at)
         values ($1, $2, $3, $4, $5)`,
        [ins.rows[0].id, keyedHash(key, 'admin-invite', token), a.id, t, expires],
      );
      await writeAudit(client, {
        actor: { id: a.id, role: a.role },
        action: 'USER_INVITED',
        targetType: 'admin_user',
        targetId: publicId,
        summary: { role: body.role, organization_id: body.organization_id },
        ipHash: ipHashOf(key, req.ip),
        requestId: req.id,
      });
      await client.query('commit');
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    const { rows } = await pool.query<UserRow>(`${USER_SELECT} where u.public_id = $1`, [publicId]);
    const out: AdminUserCreatedResponse = {
      user: toUser(rows[0]!),
      invite: { path: `/invite/${token}`, expires_at: isoSeconds(expires) },
    };
    return reply.code(201).send(out);
  }

  async function patch(req: FastifyRequest) {
    const { userId } = req.params as { userId: string };
    const body = req.body as AdminUserPatchRequest;
    const a = req.admin!;
    const key = secret();
    const ifMatch = /^(?:W\/)?"?(\d{1,9})"?$/.exec(String(req.headers['if-match'] ?? '').trim());
    if (!ifMatch) throw new ProblemError('precondition-failed', { detail: 'If-Match required' });

    const scope = orgScope(req);
    const found = await pool.query<UserRow>(
      `${USER_SELECT} where u.public_id = $1 ${scope !== null ? 'and u.organization_id = $2' : ''}`,
      scope !== null ? [userId, scope] : [userId],
    );
    const target = found.rows[0];
    if (!target) return notInScope(guard, req, { type: 'admin_user', id: userId });
    if (target.public_id === a.publicId) {
      throw new ProblemError('conflict', { detail: 'cannot change own account' });
    }
    if (a.role !== 'OPERATOR' && (target.role === 'OPERATOR' || body.role === 'OPERATOR')) {
      await writeAudit(pool, {
        actor: { id: a.id, role: a.role },
        action: 'ACCESS_DENIED',
        targetType: 'admin_user',
        targetId: userId,
        summary: { reason: 'role', grant: 'OPERATOR' },
        ipHash: ipHashOf(key, req.ip),
        requestId: req.id,
      });
      throw new ProblemError('forbidden-role');
    }

    const nextRole = body.role ?? target.role;
    const nextActive = body.is_active ?? target.is_active;
    const client = await pool.connect();
    try {
      await client.query('begin');
      const upd = await client.query(
        `update core.admin_user set role = $2, is_active = $3, row_version = row_version + 1, updated_at = $5
          where id = $1 and row_version = $4`,
        [target.id, nextRole, nextActive, Number(ifMatch[1]), now()],
      );
      if (upd.rowCount !== 1) {
        await client.query('rollback');
        throw new ProblemError('precondition-failed');
      }
      const revoked =
        nextRole !== target.role || nextActive !== target.is_active
          ? await sessions.revokeAll(client, Number(target.id))
          : 0;
      await writeAudit(client, {
        actor: { id: a.id, role: a.role },
        action: 'USER_UPDATED',
        targetType: 'admin_user',
        targetId: target.public_id,
        summary: {
          before: { role: target.role, is_active: target.is_active },
          after: { role: nextRole, is_active: nextActive },
          sessions_revoked: revoked,
        },
        ipHash: ipHashOf(key, req.ip),
        requestId: req.id,
      });
      await client.query('commit');
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    const { rows } = await pool.query<UserRow>(`${USER_SELECT} where u.id = $1`, [target.id]);
    return toUser(rows[0]!);
  }

  async function findInvite(token: string) {
    const { rows } = await pool.query<{
      invite_id: string;
      expires_at: Date;
      totp_secret_enc: Buffer | null;
      user_id: string;
      public_id: string;
      email: string;
      name: string;
      role: AdminRole;
      organization_name: string;
    }>(
      `select i.id as invite_id, i.expires_at, i.totp_secret_enc,
              u.id as user_id, u.public_id, u.email, u.name, u.role, o.name as organization_name
         from core.admin_invite i
         join core.admin_user u on u.id = i.user_id
         join core.organization o on o.id = u.organization_id
        where i.token_hash = $1 and i.used_at is null and i.expires_at > $2`,
      [keyedHash(secret(), 'admin-invite', token), now()],
    );
    const r = rows[0];
    if (!r) throw new ProblemError('not-found');
    return r;
  }

  async function showInvite(req: FastifyRequest): Promise<AdminInviteResponse> {
    const { token } = req.params as { token: string };
    const inv = await findInvite(token);
    let totp: AdminInviteResponse['totp'] = null;
    if (TOTP_REQUIRED_ROLES.includes(inv.role)) {
      const totpKey = parseTotpKey(deps.totpKey);
      if (!totpKey) throw new ProblemError('not-ready');
      let secretB32: string;
      if (inv.totp_secret_enc) {
        secretB32 = decryptSecret(totpKey, inv.totp_secret_enc);
      } else {
        secretB32 = newTotpSecret();
        await pool.query('update core.admin_invite set totp_secret_enc = $2 where id = $1', [
          inv.invite_id,
          encryptSecret(totpKey, secretB32),
        ]);
      }
      totp = { secret: secretB32, otpauth_uri: otpauthUri(secretB32, inv.email) };
    }
    return {
      email: inv.email,
      name: inv.name,
      role: inv.role,
      organization_name: inv.organization_name,
      expires_at: isoSeconds(inv.expires_at),
      totp,
    };
  }

  async function acceptInvite(req: FastifyRequest, reply: FastifyReply) {
    const { token } = req.params as { token: string };
    const body = req.body as AdminInviteAcceptRequest;
    const inv = await findInvite(token);
    const local = inv.email.split('@')[0]!.toLowerCase();
    if (local.length >= 4 && body.password.toLowerCase().includes(local)) {
      throw new ProblemError('validation-failed', {
        errors: [{ path: 'password', code: 'custom', message: 'password contains email name' }],
      });
    }
    let totpEnc: Buffer | null = null;
    if (TOTP_REQUIRED_ROLES.includes(inv.role)) {
      const totpKey = parseTotpKey(deps.totpKey);
      if (!totpKey) throw new ProblemError('not-ready');
      if (
        !inv.totp_secret_enc ||
        !body.totp_code ||
        verifyTotp(decryptSecret(totpKey, inv.totp_secret_enc), body.totp_code, now().getTime()) ===
          null
      ) {
        throw new ProblemError('invalid-credentials');
      }
      totpEnc = inv.totp_secret_enc;
    }
    const hash = await hashPassword(body.password);
    const client = await pool.connect();
    try {
      await client.query('begin');
      const used = await client.query(
        'update core.admin_invite set used_at = $2 where id = $1 and used_at is null',
        [inv.invite_id, now()],
      );
      if (used.rowCount !== 1) {
        await client.query('rollback');
        throw new ProblemError('not-found');
      }
      await client.query(
        `update core.admin_user set password_hash = $2, totp_secret_enc = $3, is_active = true, failed_logins = 0,
                locked_until = null, row_version = row_version + 1, updated_at = $4
          where id = $1`,
        [inv.user_id, hash, totpEnc, now()],
      );
      await sessions.revokeAll(client, Number(inv.user_id));
      await writeAudit(client, {
        actor: { id: Number(inv.user_id), role: inv.role },
        action: 'INVITE_ACCEPTED',
        targetType: 'admin_user',
        targetId: inv.public_id,
        summary: { two_step_enrolled: totpEnc !== null },
        ipHash: ipHashOf(deps.sessionSecret, req.ip),
        requestId: req.id,
      });
      await client.query('commit');
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    return reply.code(204).send();
  }

  return { list, create, patch, showInvite, acceptInvite };
}
