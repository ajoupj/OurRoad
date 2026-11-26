import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createSecureContext } from 'node:tls';
import { createPool, tlsOptions } from '../../../packages/db/src/client.ts';
import { getMigrationStatus } from '../../../packages/db/src/migrations.ts';
import { ROOT, loadDotEnv } from '../shared/workspace.mjs';

const args = process.argv.slice(2).filter((arg) => arg !== '--');
if (args.length === 1 && (args[0] === '-h' || args[0] === '--help')) {
  console.log('pnpm run db:remote-setup');
  console.log('루트 .env의 REMOTE_DATABASE_URL과 REMOTE_DATABASE_SSL_CA를 사용합니다.');
  process.exit(0);
}
if (args.length > 0) {
  console.error('pnpm run db:remote-setup');
  process.exit(2);
}

const env = loadDotEnv();
const url = env?.REMOTE_DATABASE_URL?.trim() ?? '';
const database = URL.parse(url);
const caSetting = env?.REMOTE_DATABASE_SSL_CA?.trim() ?? '';
if (
  !database?.hostname ||
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !caSetting
) {
  console.error('루트 .env에 올바른 REMOTE_DATABASE_URL과 REMOTE_DATABASE_SSL_CA가 필요합니다.');
  process.exit(2);
}

let ca: string;
try {
  const tls = tlsOptions(
    caSetting.includes('-----BEGIN CERTIFICATE-----') ? caSetting : resolve(ROOT, caSetting),
  );
  if (!tls) throw new Error('TLS CA is required');
  createSecureContext(tls);
  ca = tls.ca;
} catch {
  console.error('루트 .env의 REMOTE_DATABASE_SSL_CA 인증서를 읽을 수 없습니다.');
  process.exit(2);
}

const schema = process.env.PGBOSS_SCHEMA || env?.PGBOSS_SCHEMA || 'pgboss';
const childEnv = {
  ...process.env,
  DATABASE_URL: url,
  DATABASE_MIGRATE_URL: url,
  DATABASE_SSL_CA: ca,
  PGBOSS_SCHEMA: schema,
};

function step(title: string, args: string[]): void {
  console.log(`\n=== ${title}`);
  const r = spawnSync(`pnpm ${args.join(' ')}`, {
    cwd: ROOT,
    env: childEnv,
    stdio: 'inherit',
    shell: true,
  });
  if (r.status !== 0) {
    console.error(`${title}: 실패(exit ${r.status})`);
    process.exit(1);
  }
}

console.log(`원격 DB 준비 (${database.hostname}, 인증서 검증 TLS)`);
step('마이그레이션', ['-F', '@modu/db', 'db:migrate']);
step('pg-boss 스키마', ['-F', '@modu/api', 'db:boss']);

console.log('\n=== 준비 점검(/readyz와 같은 항목)');
const pool = createPool({
  connectionString: url,
  sslCa: ca,
  max: 1,
  applicationName: 'modu-remote-setup',
});
try {
  const ext = await pool.query<{ extname: string; extversion: string }>(
    'select extname, extversion from pg_extension where extname = any($1::text[]) order by extname',
    [['postgis', 'pgrouting', 'citext', 'btree_gist', 'pgcrypto']],
  );
  for (const r of ext.rows) console.log(`확장 ${r.extname} ${r.extversion}`);
  const m = await getMigrationStatus(pool);
  console.log(`마이그레이션 ${m.applied}/${m.expected} 최신=${m.upToDate} (${m.latestTag ?? '-'})`);
  const q = await pool.query<{ ok: boolean }>('select to_regclass($1) is not null as ok', [
    `${schema}.job`,
  ]);
  const p = await pool.query<{ ok: boolean }>(
    'select exists (select 1 from ops.policy_version where is_active) as ok',
  );
  const names = new Set(ext.rows.map((r) => r.extname));
  const ok =
    names.has('postgis') &&
    names.has('pgrouting') &&
    m.upToDate &&
    Boolean(q.rows[0]?.ok) &&
    Boolean(p.rows[0]?.ok);
  console.log(
    `큐(pg-boss) ${q.rows[0]?.ok ? 'ok' : 'fail'}, 활성 정책 ${p.rows[0]?.ok ? 'ok' : 'fail'}`,
  );
  console.log(`REMOTE-DB: ${ok ? 'READY' : 'NOT READY'}`);
  process.exitCode = ok ? 0 : 1;
} finally {
  await pool.end();
}
