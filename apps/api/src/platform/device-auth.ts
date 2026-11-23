import type { Pool } from '@modu/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { deviceTokenHash } from './ids.ts';
import { sendProblem } from './problem.ts';

declare module 'fastify' {
  interface FastifyRequest {
    device: { id: number } | null;
  }
}

const HEADER = /^Device ([A-Za-z0-9_-]{22})$/;

export function registerDeviceAuth(app: FastifyInstance): void {
  app.decorateRequest('device', null);
}

export function createRequireDevice(pool: Pool, pepper: string) {
  return async function requireDevice(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> {
    const token = HEADER.exec(req.headers.authorization ?? '')?.[1];
    if (!token) {
      reply.header('www-authenticate', 'Device');
      return sendProblem(req, reply, 'device-token-invalid');
    }
    const found = await pool.query<{ id: string; stale: boolean }>(
      `select id, last_seen_date < current_date as stale
       from core.device where token_hash = $1 and blocked_at is null`,
      [deviceTokenHash(pepper, token)],
    );
    const row = found.rows[0];
    if (!row) {
      reply.header('www-authenticate', 'Device');
      return sendProblem(req, reply, 'device-token-invalid');
    }
    req.device = { id: Number(row.id) };
    if (row.stale) {
      pool
        .query('update core.device set last_seen_date = current_date where id = $1', [row.id])
        .catch(() => undefined);
    }
  };
}

export type RequireDevice = ReturnType<typeof createRequireDevice>;
