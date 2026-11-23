import {
  ADMIN_LOCK_AFTER_FAILURES,
  ADMIN_LOCK_MINUTES,
  TOTP_REQUIRED_ROLES,
  type AdminLoginRequest,
  type AdminMeResponse,
  type AdminRole,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  decryptSecret,
  keyedHash,
  parseTotpKey,
  TOTP_STEP_S,
  verifyPassword,
  verifyTotp,
} from '../platform/admin-crypto.ts';
import type { AdminSessions } from '../platform/admin-session.ts';
import { ProblemError } from '../platform/problem.ts';
import { writeAudit } from './audit.ts';
import { ipHashOf } from './guard.ts';

export interface AuthDeps {
  pool: Pool;
  sessions: AdminSessions;
  sessionSecret: string | undefined;
  totpKey: string | undefined;
  now: () => Date;
}

const LOCK_MS = ADMIN_LOCK_MINUTES * 60_000;
const UNKNOWN_WINDOW_S = ADMIN_LOCK_MINUTES * 60;

async function bump(pool: Pool, bucket: string, windowStartMs: number): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    `insert into ops.rate_limit_counter as c (bucket, window_start, count) values ($1, $2, 1)
     on conflict (bucket, window_start) do update set count = c.count + 1 returning c.count`,
    [bucket, new Date(windowStartMs)],
  );
  return rows[0]!.count;
}

async function peek(pool: Pool, bucket: string, windowStartMs: number): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    'select count from ops.rate_limit_counter where bucket = $1 and window_start = $2',
    [bucket, new Date(windowStartMs)],
  );
  return rows[0]?.count ?? 0;
}

interface UserRow {
  id: string;
  public_id: string;
  role: AdminRole;
  password_hash: string;
  totp_secret_enc: Buffer | null;
  is_active: boolean;
  failed_logins: number;
  locked_until: Date | null;
}

export function createAuthHandlers(deps: AuthDeps) {
  const { pool, sessions, now } = deps;
  const secret = (): string => {
    if (!deps.sessionSecret) throw new ProblemError('not-ready');
    return deps.sessionSecret;
  };

  function locked(reply: FastifyReply, untilMs: number, nowMs: number): never {
    reply.header('retry-after', Math.max(1, Math.ceil((untilMs - nowMs) / 1000)));
    throw new ProblemError('account-locked');
  }

  async function login(req: FastifyRequest, reply: FastifyReply) {
    const body = req.body as AdminLoginRequest;
    const key = secret();
    const t = now().getTime();
    const ipHash = ipHashOf(key, req.ip);
    const emailKey = keyedHash(key, 'admin-login-email', body.email.trim().toLowerCase())
      .toString('hex')
      .slice(0, 32);
    const unknownBucket = `admin-login-unknown:${emailKey}`;
    const windowStart = Math.floor(t / 1000 / UNKNOWN_WINDOW_S) * UNKNOWN_WINDOW_S * 1000;
    const audit = (
      action: 'LOGIN_SUCCESS' | 'LOGIN_FAILED' | 'LOGIN_LOCKED',
      user: UserRow | undefined,
      summary: Record<string, unknown>,
    ) =>
      writeAudit(pool, {
        actor: user ? { id: Number(user.id), role: user.role } : null,
        action,
        targetType: 'admin_user',
        targetId: user ? user.public_id : `email:${emailKey}`,
        summary,
        ipHash,
        requestId: req.id,
      });

    const { rows } = await pool.query<UserRow>(
      `select id, public_id, role, password_hash, totp_secret_enc, is_active, failed_logins, locked_until
         from core.admin_user where email = $1`,
      [body.email.trim()],
    );
    const user = rows[0];

    if (user?.locked_until && user.locked_until.getTime() > t) {
      await audit('LOGIN_FAILED', user, { reason: 'locked' });
      locked(reply, user.locked_until.getTime(), t);
    }
    if (!user && (await peek(pool, unknownBucket, windowStart)) >= ADMIN_LOCK_AFTER_FAILURES) {
      await audit('LOGIN_FAILED', undefined, { reason: 'locked' });
      locked(reply, windowStart + UNKNOWN_WINDOW_S * 1000, t);
    }

    const fail = async (reason: string): Promise<never> => {
      if (user) {
        const expired = user.locked_until !== null && user.locked_until.getTime() <= t;
        const count = (expired ? 0 : user.failed_logins) + 1;
        if (count >= ADMIN_LOCK_AFTER_FAILURES) {
          await pool.query(
            'update core.admin_user set failed_logins = 0, locked_until = $2 where id = $1',
            [user.id, new Date(t + LOCK_MS)],
          );
          await audit('LOGIN_FAILED', user, { reason });
          await audit('LOGIN_LOCKED', user, { minutes: ADMIN_LOCK_MINUTES });
          locked(reply, t + LOCK_MS, t);
        }
        await pool.query(
          'update core.admin_user set failed_logins = $2, locked_until = null where id = $1',
          [user.id, count],
        );
      } else {
        const count = await bump(pool, unknownBucket, windowStart);
        if (count >= ADMIN_LOCK_AFTER_FAILURES) {
          await audit('LOGIN_FAILED', undefined, { reason });
          locked(reply, windowStart + UNKNOWN_WINDOW_S * 1000, t);
        }
      }
      await audit('LOGIN_FAILED', user, { reason });
      throw new ProblemError('invalid-credentials');
    };

    const usable = user && user.is_active ? user.password_hash : null;
    if (!(await verifyPassword(body.password, usable)) || !user) {
      return fail(user ? (user.is_active ? 'password' : 'inactive') : 'unknown_email');
    }

    if (TOTP_REQUIRED_ROLES.includes(user.role)) {
      const totpKey = parseTotpKey(deps.totpKey);
      if (!totpKey) throw new ProblemError('not-ready');
      if (!user.totp_secret_enc) return fail('totp_not_enrolled');
      if (!body.totp_code) {
        await audit('LOGIN_FAILED', user, { reason: 'totp_missing' });
        throw new ProblemError('totp-required');
      }
      const step = verifyTotp(decryptSecret(totpKey, user.totp_secret_enc), body.totp_code, t);
      if (step === null) return fail('totp');
      if ((await bump(pool, `admin-totp-used:${user.id}`, step * TOTP_STEP_S * 1000)) > 1) {
        return fail('totp_reused');
      }
    }

    await pool.query(
      'update core.admin_user set failed_logins = 0, locked_until = null, last_login_at = $2 where id = $1',
      [user.id, new Date(t)],
    );
    const csrf = await sessions.open(reply, Number(user.id), ipHash);
    await audit('LOGIN_SUCCESS', user, {});
    return reply.header('x-csrf-token', csrf).code(204).send();
  }

  async function logout(req: FastifyRequest, reply: FastifyReply) {
    const a = req.admin!;
    await sessions.close(reply, a.sessionId);
    await writeAudit(pool, {
      actor: { id: a.id, role: a.role },
      action: 'LOGOUT',
      targetType: 'admin_user',
      targetId: a.publicId,
      ipHash: ipHashOf(deps.sessionSecret, req.ip),
      requestId: req.id,
    });
    return reply.code(204).send();
  }

  async function me(req: FastifyRequest): Promise<AdminMeResponse> {
    const a = req.admin!;
    const { rows } = await pool.query<{ code: string }>(
      a.regionIds === null
        ? 'select code from core.region order by code'
        : 'select code from core.region where id = any($1::bigint[]) order by code',
      a.regionIds === null ? [] : [a.regionIds],
    );
    return {
      user_id: a.publicId,
      name: a.name,
      email: a.email,
      role: a.role,
      organization: { id: a.organizationId, name: a.organizationName },
      regions: rows.map((r) => r.code),
      csrf_token: a.csrfToken,
    };
  }

  return { login, logout, me };
}
