import { createPool } from './client.ts';
import { getMigrationStatus, runMigrations } from './migrations.ts';

const url = process.env.DATABASE_MIGRATE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('db:migrate: DATABASE_MIGRATE_URL 또는 DATABASE_URL이 필요합니다(.env).');
  process.exit(1);
}
const pool = createPool({
  connectionString: url,
  applicationName: 'modu-migrate',
  max: 1,
  sslCa: process.env.DATABASE_SSL_CA,
});
try {
  await runMigrations(pool);
  const s = await getMigrationStatus(pool);
  console.log(`db:migrate OK — applied ${s.applied}/${s.expected}, latest=${s.latestTag ?? '-'}`);
} catch (err) {
  console.error('db:migrate FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
