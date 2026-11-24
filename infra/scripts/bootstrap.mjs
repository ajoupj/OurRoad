import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPOSE, ENV_FILE, ROOT, run } from './shared/workspace.mjs';

const rand = (n = 24) => randomBytes(n).toString('base64url');

function createLocalEnv() {
  const dbPassword = rand();
  const dbPort = process.env.LOCAL_DB_PORT || '5432';
  const local = {
    APP_ENV: 'local',
    LOG_LEVEL: 'info',
    LOCAL_DB_PASSWORD: dbPassword,
    LOCAL_DB_PORT: dbPort,
    DATABASE_URL: `postgres://modu:${dbPassword}@127.0.0.1:${dbPort}/modu`,
    PGBOSS_SCHEMA: 'pgboss',
    API_PORT: '8000',
    DASHBOARD_ORIGIN: 'http://localhost:3000',
    ADMIN_SESSION_SECRET: rand(32),
    ADMIN_TOTP_ENC_KEY: randomBytes(32).toString('base64'),
    DEVICE_TOKEN_PEPPER: rand(32),
    OBJECT_STORE_ENDPOINT: 'http://127.0.0.1:9000',
    OBJECT_STORE_ACCESS_KEY: `modu-local-${rand(6)}`,
    OBJECT_STORE_SECRET_KEY: rand(32),
    OBJECT_STORE_BUCKET_REPORTS: 'modu-reports',
    OBJECT_STORE_BUCKET_QUARANTINE: 'modu-quarantine',
    OBJECT_STORE_BUCKET_ENV_TILES: 'modu-env-tiles',
    OBJECT_STORE_BUCKET_BACKUPS: 'modu-backups',
    GBIS_BASE_URL: 'http://127.0.0.1:8091',
    POI_PROVIDER: 'mock',
    REPORT_CLASSIFIER: 'rules',
    API_INTERNAL_URL: 'http://127.0.0.1:8000',
    DASHBOARD_PUBLIC_URL: 'http://localhost:3000',
  };
  const template = readFileSync(join(ROOT, 'env.example'), 'utf8');
  const out = template
    .split(/\r?\n/)
    .map((line) => {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      return m && m[1] in local ? `${m[1]}=${local[m[1]]}` : line;
    })
    .join('\n');
  writeFileSync(
    ENV_FILE,
    `# 로컬 전용 — bootstrap이 ${new Date().toISOString()}에 생성. 커밋 금지(.gitignore).\n${out}`,
    {
      mode: 0o600,
    },
  );
  console.log('.env 생성(로컬 무작위 비밀번호, 값은 출력하지 않음)');
}

if (existsSync(ENV_FILE)) console.log('.env 유지(이미 있음)');
else createLocalEnv();

if (!process.argv.includes('--env-only')) {
  run('pnpm', ['install', '--frozen-lockfile']);
  run('uv', ['sync', '--locked', '--project', 'workers-py/satellite']);
  run(COMPOSE[0], [
    ...COMPOSE.slice(1),
    'up',
    '-d',
    '--wait',
    'db',
    'objectstore',
    'gbis-mock',
    'poi-mock',
  ]);
  run('pnpm', ['-F', '@modu/db', 'db:migrate']);
  console.log('\nbootstrap OK. 서버를 시작하려면 pnpm run dev를 실행합니다.');
}
