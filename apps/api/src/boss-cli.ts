import { tlsOptions } from '@modu/db';
import { PgBoss } from 'pg-boss';

const url = process.env.DATABASE_URL;
const schema = process.env.PGBOSS_SCHEMA ?? 'pgboss';
if (!url) {
  console.error('DATABASE_URL이 없습니다.');
  process.exit(78);
}
const ssl = tlsOptions(process.env.DATABASE_SSL_CA);
const boss = new PgBoss({
  connectionString: url,
  schema,
  supervise: false,
  schedule: false,
  ...(ssl ? { ssl } : {}),
});
await boss.start();
await boss.stop({ graceful: false });
console.log(`pg-boss 스키마 준비: ${schema}`);
