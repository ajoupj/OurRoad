import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_IDLE_MINUTES,
  ADMIN_SESSION_MAX_HOURS,
  CSRF_HEADER,
  type AdminRole,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { csrfFor, keyedHash, newOpaqueToken, OPAQUE_TOKEN, safeEqualText } from './admin-crypto.ts';
import { ProblemError } from './problem.ts';

declare module 'fastify' {
  interface FastifyRequest {
    admin: AdminPrincipal | null;
  }
}

export interface AdminPrincipal {
  id: number;
  publicId: string;
  email: string;
  name: string;
  role: AdminRole;
  organizationId: number;
  organizationName: string;
  regionIds: number[] | null;
  sessionId: number;
  csrfToken: string;
}

export interface AdminSessionDeps {
  pool: Pool;
  secret: string | undefined;
  now: () => Date;
}

const IDLE_MS = ADMIN_SESSION_IDLE_MINUTES * 60_000;
const MAX_MS = ADMIN_SESSION_MAX_HOURS * 3_600_000;
const EXTEND_EVERY_MS = 60_000;

export const cookieOptions = (maxAgeSec: number) =>
  ({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: maxAgeSec }) as const;

export function createAdminSessions(deps: AdminSessionDeps) {
  const { pool, now } = deps;
  const secret = (): string => {
    if (!deps.secret) throw new ProblemError('not-ready');
    return deps.secret;
  };

  async function open(reply: FastifyReply, userId: number, ipHash: Buffer | null): Promise<string> {
    const token = newOpaqueToken();
    const t = now().getTime();
    await pool.query(
      `insert into core.admin_session (user_id, token_hash, created_at, expires_at, idle_expires_at, ip_hash)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        keyedHash(secret(), 'admin-session', token),
        new Date(t),
        new Date(t + MAX_MS),
        new Date(t + IDLE_MS),
        ipHash,
      ],
    );
    reply.setCookie(ADMIN_SESSION_COOKIE, token, cookieOptions(MAX_MS / 1000));
    return csrfFor(secret(), token);
  }

  function clearCookie(reply: FastifyReply): void {
    reply.clearCookie(ADMIN_SESSION_COOKIE, {
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    });
  }

  async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const key = secret();
    const token = req.cookies[ADMIN_SESSION_COOKIE];
    if (!token || !OPAQUE_TOKEN.test(token)) throw new ProblemError('session-expired');
    const { rows } = await pool.query<{
      session_id: string;
      expires_at: Date;
      idle_expires_at: Date;
      revoked_at: Date | null;
      user_id: string;
      public_id: string;
      email: string;
      name: string;
      role: AdminRole;
      is_active: boolean;
      organization_id: string;
      organization_name: string;
      region_id: string;
    }>(
      `select s.id as session_id, s.expires_at, s.idle_expires_at, s.revoked_at,
              u.id as user_id, u.public_id, u.email, u.name, u.role, u.is_active,
              o.id as organization_id, o.name as organization_name, o.region_id
         from core.admin_session s
         join core.admin_user u on u.id = s.user_id
         join core.organization o on o.id = u.organization_id
        where s.token_hash = $1`,
      [keyedHash(key, 'admin-session', token)],
    );
    const r = rows[0];
    const t = now().getTime();
    if (
      !r ||
      r.revoked_at ||
      !r.is_active ||
      t >= r.expires_at.getTime() ||
      t >= r.idle_expires_at.getTime()
    ) {
      if (r && !r.revoked_at) {
        await pool.query(
          'update core.admin_session set revoked_at = $2 where id = $1 and revoked_at is null',
          [r.session_id, new Date(t)],
        );
      }
      clearCookie(reply);
      throw new ProblemError('session-expired');
    }
    if (r.idle_expires_at.getTime() - t < IDLE_MS - EXTEND_EVERY_MS) {
      await pool.query('update core.admin_session set idle_expires_at = $2 where id = $1', [
        r.session_id,
        new Date(Math.min(t + IDLE_MS, r.expires_at.getTime())),
      ]);
    }
    const csrfToken = csrfFor(key, token);
    req.admin = {
      id: Number(r.user_id),
      publicId: r.public_id,
      email: r.email,
      name: r.name,
      role: r.role,
      organizationId: Number(r.organization_id),
      organizationName: r.organization_name,
      regionIds: r.role === 'OPERATOR' ? null : [Number(r.region_id)],
      sessionId: Number(r.session_id),
      csrfToken,
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const sent = req.headers[CSRF_HEADER];
      if (typeof sent !== 'string' || !safeEqualText(sent, csrfToken)) {
        throw new ProblemError('csrf-invalid');
      }
    }
  }

  async function close(reply: FastifyReply, sessionId: number): Promise<void> {
    await pool.query(
      'update core.admin_session set revoked_at = $2 where id = $1 and revoked_at is null',
      [sessionId, now()],
    );
    clearCookie(reply);
  }

  async function revokeAll(db: Pick<Pool, 'query'>, userId: number): Promise<number> {
    const r = await db.query(
      'update core.admin_session set revoked_at = $2 where user_id = $1 and revoked_at is null',
      [userId, now()],
    );
    return r.rowCount ?? 0;
  }

  return { open, requireAdmin, close, revokeAll };
}

export type AdminSessions = ReturnType<typeof createAdminSessions>;
