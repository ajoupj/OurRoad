import type { FastifyReply, FastifyRequest } from 'fastify';
import { keyedHash } from '../platform/admin-crypto.ts';
import { ProblemError } from '../platform/problem.ts';
import { can, type Permission } from '../platform/rbac.ts';
import { writeAudit, type Queryable } from './audit.ts';

export interface GuardDeps {
  db: Queryable;
  secret: string | undefined;
}

export const ipHashOf = (secret: string | undefined, ip: string): Buffer | null =>
  secret ? keyedHash(secret, 'admin-ip', ip) : null;

export async function denied(
  deps: GuardDeps,
  req: FastifyRequest,
  reason: 'role' | 'scope',
  target: { type: string; id: string },
  extra: Record<string, unknown> = {},
): Promise<void> {
  const a = req.admin;
  await writeAudit(deps.db, {
    actor: a ? { id: a.id, role: a.role } : null,
    action: 'ACCESS_DENIED',
    targetType: target.type,
    targetId: target.id,
    summary: { reason, method: req.method, route: req.routeOptions.url, ...extra },
    ipHash: ipHashOf(deps.secret, req.ip),
    requestId: req.id,
  });
}

export const requirePermission =
  (deps: GuardDeps, action: Permission) =>
  async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const a = req.admin;
    if (!a) throw new ProblemError('session-expired');
    if (!can(a.role, action)) {
      await denied(deps, req, 'role', { type: 'permission', id: action });
      throw new ProblemError('forbidden-role');
    }
  };

export async function notInScope(
  deps: GuardDeps,
  req: FastifyRequest,
  target: { type: string; id: string },
): Promise<never> {
  await denied(deps, req, 'scope', target);
  throw new ProblemError('not-found');
}
