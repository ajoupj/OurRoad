import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const CITIZEN_WEB_ORIGINS = [
  'https://ourroad.life',
  'https://www.ourroad.life',
  'https://modu-web-five.vercel.app',
];
const [envArg, target] = process.argv.slice(2).filter((a) => a !== '--');
if (!envArg || (target !== 'preview' && target !== 'production')) {
  console.error('사용법: pnpm run vercel:api-env -- .env.test preview | .env.demo production');
  process.exit(2);
}
const envFile = isAbsolute(envArg) ? envArg : join(ROOT, envArg);
if (!existsSync(envFile)) {
  console.error(`없는 파일: ${envArg}`);
  process.exit(2);
}

function ensureSecret(name: string, bytes: number, encoding: 'hex' | 'base64' = 'hex'): string {
  const current = parseEnv(readFileSync(envFile, 'utf8'))[name];
  if (current) return current;
  const value = randomBytes(bytes).toString(encoding);
  appendFileSync(envFile, `${name}=${value}\n`);
  console.log(`${name}: 새로 만들어 ${envArg}에 보관`);
  return value;
}

const pepper = ensureSecret('DEVICE_TOKEN_PEPPER', 32);
const cronSecret = ensureSecret('CRON_SECRET', 24);
const adminSessionSecret = ensureSecret('ADMIN_SESSION_SECRET', 32);
const adminTotpEncKey = ensureSecret('ADMIN_TOTP_ENC_KEY', 32, 'base64');
const env = parseEnv(readFileSync(envFile, 'utf8'));
const caSetting = env.DATABASE_SSL_CA ?? '';
const caPem = caSetting.includes('BEGIN CERTIFICATE')
  ? caSetting
  : readFileSync(isAbsolute(caSetting) ? caSetting : join(ROOT, caSetting), 'utf8');
if (!env.DATABASE_URL_POOLED?.startsWith('postgres') || !caPem.includes('BEGIN CERTIFICATE')) {
  console.error(`${envArg}: DATABASE_URL_POOLED와 DATABASE_SSL_CA가 필요합니다.`);
  process.exit(2);
}

const vars: { name: string; value: string; sensitive: boolean }[] = [
  { name: 'APP_ENV', value: 'staging', sensitive: false },
  { name: 'LOG_LEVEL', value: 'info', sensitive: false },
  { name: 'DATABASE_URL', value: env.DATABASE_URL_POOLED, sensitive: true },
  { name: 'DATABASE_SSL_CA', value: caPem.trim(), sensitive: false },
  { name: 'DB_POOL_MAX', value: '5', sensitive: false },
  { name: 'DEVICE_TOKEN_PEPPER', value: pepper, sensitive: true },
  { name: 'CRON_SECRET', value: cronSecret, sensitive: true },
  { name: 'ADMIN_SESSION_SECRET', value: adminSessionSecret, sensitive: true },
  { name: 'ADMIN_TOTP_ENC_KEY', value: adminTotpEncKey, sensitive: true },
  { name: 'TRUST_PROXY', value: '*', sensitive: false },
];
if (target === 'production') {
  vars.push({ name: 'DASHBOARD_ORIGIN', value: 'https://admin.ourroad.life', sensitive: false });
  vars.push({
    name: 'CITIZEN_WEB_ORIGINS',
    value: CITIZEN_WEB_ORIGINS.join(','),
    sensitive: false,
  });
}

const pair = (provider: string, on: string, keyName: string) => {
  if (env[provider] !== on) return;
  if (!env[keyName]) {
    console.error(`${envArg}: ${provider}=${on}에는 ${keyName}가 필요합니다.`);
    process.exit(2);
  }
  vars.push({ name: provider, value: on, sensitive: false });
  if (!vars.some(({ name }) => name === keyName)) {
    vars.push({ name: keyName, value: env[keyName], sensitive: true });
  }
};
pair('TRANSIT_PROVIDER', 'gbis', 'GBIS_SERVICE_KEY');
pair('POI_PROVIDER', 'tmap', 'TMAP_APP_KEY');
pair('POI_PROVIDER', 'kakao', 'KAKAO_REST_API_KEY');
pair('TRANSIT_JOURNEY_PROVIDER', 'kakao', 'KAKAO_REST_API_KEY');
const subwayApiKey = env.SEOUL_SUBWAY_API_KEY?.trim();
if (subwayApiKey) {
  vars.push({ name: 'SEOUL_SUBWAY_API_KEY', value: subwayApiKey, sensitive: true });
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
    : ` — ${(r.stderr || r.stdout || '').split('\n').find((l) => l.includes('Error')) ?? 'error'}`;
  console.log(
    `${ok ? 'OK  ' : 'FAIL'} ${v.name} → ${target}${v.sensitive ? ' (sensitive)' : ''}${reason}`,
  );
}
console.log(`VERCEL-ENV: ${failed ? 'FAIL' : 'OK'} (${vars.length - failed}/${vars.length})`);
process.exitCode = failed ? 1 : 0;
