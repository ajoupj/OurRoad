import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createPool } from '../../packages/db/src/client.ts';
import { getMigrationStatus } from '../../packages/db/src/migrations.ts';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const envArg = process.argv.slice(2).find((a) => !a.startsWith('-'));
if (!envArg) {
  console.error('사용법: pnpm run db:remote-setup -- .env.test');
  process.exit(2);
}
const envFile = isAbsolute(envArg) ? envArg : join(ROOT, envArg);
if (!existsSync(envFile)) {
  console.error(`없는 파일: ${envArg}`);
  process.exit(2);
}
const env = parseEnv(readFileSync(envFile, 'utf8'));
const url = env.DATABASE_URL;
const caSetting = env.DATABASE_SSL_CA;
if (!url?.startsWith('postgres') || !caSetting) {
  console.error(`${envArg}: DATABASE_URL(postgresql://…)과 DATABASE_SSL_CA가 필요합니다.`);
  process.exit(2);
}
const ca =
  caSetting.includes('BEGIN CERTIFICATE') || isAbsolute(caSetting)
    ? caSetting
    : join(ROOT, caSetting);

const childEnv = {
  ...process.env,
  DATABASE_URL: url,
  DATABASE_MIGRATE_URL: url,
  DATABASE_SSL_CA: ca,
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

console.log(`원격 DB 준비: ${envArg} (호스트 ${new URL(url).hostname}, 인증서 검증 TLS)`);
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
  const schema = process.env.PGBOSS_SCHEMA ?? 'pgboss';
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
