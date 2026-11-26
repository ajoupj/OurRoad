import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parseEnv } from 'node:util';
import { ENV_FILE, ROOT, loadDotEnv } from '../shared/workspace.mjs';

const CITIZEN_WEB_ORIGINS = [
  'https://ourroad.life',
  'https://www.ourroad.life',
  'https://modu-web-five.vercel.app',
];
const args = process.argv.slice(2).filter((arg) => arg !== '--');
if (args[0] === '.env') args.shift();
const usage = 'pnpm run vercel:api-env -- <preview|production> [--transit-only]';
if (args.length === 1 && (args[0] === '-h' || args[0] === '--help')) {
  console.log(usage);
  process.exit(0);
}
const [target, option, ...extra] = args;
if (
  (target !== 'preview' && target !== 'production') ||
  (option !== undefined && option !== '--transit-only') ||
  extra.length
) {
  console.error(usage);
  process.exit(2);
}
const env = loadDotEnv();
if (!env) {
  console.error('저장소 루트에 .env가 필요합니다.');
  process.exit(2);
}

function ensureSecret(name: string, bytes: number, encoding: 'hex' | 'base64' = 'hex'): string {
  const content = readFileSync(ENV_FILE, 'utf8');
  const current = parseEnv(content)[name];
  if (current) return current;
  const value = randomBytes(bytes).toString(encoding);
  appendFileSync(ENV_FILE, `${content.endsWith('\n') ? '' : '\n'}${name}=${value}\n`);
  console.log(`새 ${name} 값을 루트 .env에 보관했습니다.`);
  return value;
}

const vars: { name: string; value: string; sensitive: boolean }[] = [];
if (option !== '--transit-only') {
  const databaseUrl = env.DATABASE_URL_POOLED?.trim() ?? '';
  const database = URL.parse(databaseUrl);
  const caSetting = env.DATABASE_SSL_CA ?? '';
  const caPath = isAbsolute(caSetting) ? caSetting : join(ROOT, caSetting);
  const caPem = caSetting.includes('BEGIN CERTIFICATE')
    ? caSetting
    : caSetting && existsSync(caPath)
      ? readFileSync(caPath, 'utf8')
      : '';
  if (
    !database?.hostname ||
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !caPem.includes('BEGIN CERTIFICATE')
  ) {
    console.error('루트 .env에 올바른 DATABASE_URL_POOLED와 DATABASE_SSL_CA가 필요합니다.');
    process.exit(2);
  }

  vars.push(
    { name: 'APP_ENV', value: 'staging', sensitive: false },
    { name: 'LOG_LEVEL', value: 'info', sensitive: false },
    { name: 'DATABASE_URL', value: databaseUrl, sensitive: true },
    { name: 'DATABASE_SSL_CA', value: caPem.trim(), sensitive: false },
    { name: 'DB_POOL_MAX', value: '5', sensitive: false },
    {
      name: 'DEVICE_TOKEN_PEPPER',
      value: ensureSecret('DEVICE_TOKEN_PEPPER', 32),
      sensitive: true,
    },
    { name: 'CRON_SECRET', value: ensureSecret('CRON_SECRET', 24), sensitive: true },
    {
      name: 'ADMIN_SESSION_SECRET',
      value: ensureSecret('ADMIN_SESSION_SECRET', 32),
      sensitive: true,
    },
    {
      name: 'ADMIN_TOTP_ENC_KEY',
      value: ensureSecret('ADMIN_TOTP_ENC_KEY', 32, 'base64'),
      sensitive: true,
    },
    { name: 'TRUST_PROXY', value: '*', sensitive: false },
  );
  if (target === 'production') {
    vars.push(
      { name: 'DASHBOARD_ORIGIN', value: 'https://admin.ourroad.life', sensitive: false },
      { name: 'CITIZEN_WEB_ORIGINS', value: CITIZEN_WEB_ORIGINS.join(','), sensitive: false },
    );
  }
}

const pair = (provider: string, on: string, keyName: string) => {
  if (env[provider] !== on) return;
  if (!env[keyName]) {
    console.error(`루트 .env에서 ${provider}=${on}을 사용하려면 ${keyName}가 필요합니다.`);
    process.exit(2);
  }
  vars.push({ name: provider, value: on, sensitive: false });
  if (!vars.some(({ name }) => name === keyName)) {
    vars.push({ name: keyName, value: env[keyName], sensitive: true });
  }
};
pair('TRANSIT_PROVIDER', 'gbis', 'GBIS_SERVICE_KEY');
if (option !== '--transit-only') {
  pair('POI_PROVIDER', 'tmap', 'TMAP_APP_KEY');
  pair('POI_PROVIDER', 'kakao', 'KAKAO_REST_API_KEY');
  pair('TRANSIT_JOURNEY_PROVIDER', 'kakao', 'KAKAO_REST_API_KEY');
}
for (const name of ['TAGO_SERVICE_KEY', 'SEOUL_SUBWAY_API_KEY']) {
  const value = env[name]?.trim();
  if (value) vars.push({ name, value, sensitive: true });
}
if (!vars.length) {
  console.error('루트 .env에 동기화할 대중교통 설정이 없습니다.');
  process.exit(2);
}

let failed = 0;
for (const v of vars) {
  const args = [
    'env',
    'add',
    v.name,
    target,
    '--yes',
    '--force',
    v.sensitive ? '--sensitive' : '--no-sensitive',
  ];
  const r = spawnSync(`vercel ${args.join(' ')}`, {
    cwd: join(ROOT, 'apps/api'),
    input: v.value,
    encoding: 'utf8',
    shell: true,
  });
  const ok = r.status === 0;
  if (!ok) failed += 1;
  const reason = ok
    ? ''
    : v.sensitive
      ? ' — Vercel CLI 오류'
      : ` — ${(r.stderr || r.stdout || '').split('\n').find((l) => l.includes('Error')) ?? 'error'}`;
  console.log(
    `${ok ? 'OK  ' : 'FAIL'} ${v.name} → ${target}${v.sensitive ? ' (sensitive)' : ''}${reason}`,
  );
}
console.log(`VERCEL-ENV: ${failed ? 'FAIL' : 'OK'} (${vars.length - failed}/${vars.length})`);
process.exitCode = failed ? 1 : 0;
