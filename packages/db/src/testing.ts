import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createPool } from './client.ts';
import { runMigrations } from './migrations.ts';

export function adminUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL이 없습니다 — 로컬은 `pnpm run bootstrap`이 .env를 만들고, CI는 워크플로 env로 준다.',
    );
  }
  return url;
}

export interface TempDb {
  name: string;
  pool: pg.Pool;
  drop(): Promise<void>;
}

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: adminUrl() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

export async function createTempDb(prefix: string, { migrate = true } = {}): Promise<TempDb> {
  const name = `${prefix}_${randomBytes(4).toString('hex')}`;
  await admin((c) => c.query(`CREATE DATABASE ${name}`));
  const url = new URL(adminUrl());
  url.pathname = `/${name}`;
  const pool = createPool({
    connectionString: url.toString(),
    statementTimeoutMillis: 60_000,
    applicationName: 'modu-db-test',
    max: 4,
  });
  const closed: Promise<void>[] = [];
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
    closed.push(new Promise((resolve) => client.once('end', () => resolve())));
  });
  if (migrate) await runMigrations(pool);
  return {
    name,
    pool,
    async drop() {
      await pool.end();
      await Promise.race([
        Promise.all(closed),
        new Promise((resolve) => setTimeout(resolve, 5_000).unref()),
      ]);
      await admin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    },
  };
}
