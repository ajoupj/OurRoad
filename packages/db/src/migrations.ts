import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';
import journalJson from '../migrations/meta/_journal.json' with { type: 'json' };

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

const HISTORY_SCHEMA = 'drizzle';
const HISTORY_TABLE = '__drizzle_migrations';

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

export async function readJournal(): Promise<Journal> {
  return journalJson as Journal;
}

export async function runMigrations(pool: pg.Pool): Promise<void> {
  await migrate(drizzle(pool), {
    migrationsFolder: MIGRATIONS_DIR,
    migrationsSchema: HISTORY_SCHEMA,
    migrationsTable: HISTORY_TABLE,
  });
}

export interface MigrationStatus {
  expected: number;
  applied: number;
  upToDate: boolean;
  latestTag: string | null;
}

export async function getMigrationStatus(pool: pg.Pool): Promise<MigrationStatus> {
  const journal = await readJournal();
  const last = journal.entries.at(-1);
  const exists = await pool.query<{ ok: boolean }>('select to_regclass($1) is not null as ok', [
    `${HISTORY_SCHEMA}.${HISTORY_TABLE}`,
  ]);
  if (!exists.rows[0]?.ok) {
    return {
      expected: journal.entries.length,
      applied: 0,
      upToDate: !last,
      latestTag: last?.tag ?? null,
    };
  }
  const res = await pool.query<{ n: string; latest: string | null }>(
    `select count(*)::text as n, max(created_at)::text as latest from ${HISTORY_SCHEMA}.${HISTORY_TABLE}`,
  );
  const applied = Number(res.rows[0]?.n ?? 0);
  const latest = res.rows[0]?.latest ?? null;
  const upToDate = !last || (latest !== null && Number(latest) >= last.when);
  return { expected: journal.entries.length, applied, upToDate, latestTag: last?.tag ?? null };
}
