import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOBILE = join(ROOT, 'apps/mobile');
const WEB_DIST = join(MOBILE, 'dist/web');
const require = createRequire(import.meta.url);

export const DEFAULT_WEB_API = 'https://api.ourroad.life';
export const DEFAULT_DASHBOARD = 'https://admin.ourroad.life';

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
  'Strict-Transport-Security': 'max-age=31536000',
};

export function webRoutes(dashboard: string = DEFAULT_DASHBOARD): unknown[] {
  return [
    {
      src: '/_expo/static/(.*)',
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
      continue: true,
    },
    {
      src: '/assets/(.*)',
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
      continue: true,
    },
    { src: '/(.*)', headers: SECURITY_HEADERS, continue: true },
    { src: '/admin(?:/.*)?', status: 307, headers: { Location: `${dashboard}/` } },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ];
}

const SECRET_NAME = /KEY|SECRET|TOKEN|PEPPER|PASSWORD|DATABASE_URL/;
const PUBLIC_NAMES = new Set(['KAKAO_MAP_JS_KEY', 'NEXT_PUBLIC_KAKAO_MAP_JS_KEY']);
const PUBLIC_MAP_KEY_ALIAS = 'EXPO_PUBLIC_KAKAO_MAP_JS_KEY';

export function leakedSecretNames(
  files: readonly string[],
  env: Record<string, string | undefined>,
): string[] {
  const publicMapKeys = new Set([...PUBLIC_NAMES].map((name) => env[name]).filter(Boolean));
  const secrets = Object.entries(env).filter(
    ([name, value]) =>
      SECRET_NAME.test(name) &&
      !PUBLIC_NAMES.has(name) &&
      typeof value === 'string' &&
      value.length >= 8 &&
      (name !== PUBLIC_MAP_KEY_ALIAS || !publicMapKeys.has(value)),
  ) as [string, string][];
  const found = new Set<string>();
  for (const f of files) {
    const text = readFileSync(f, 'latin1');
    for (const [name, value] of secrets) if (text.includes(value)) found.add(name);
  }
  return [...found].sort();
}

const toPosix = (p: string) => p.split(sep).join('/');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export interface WebOutput {
  outDir: string;
  files: number;
  api: string;
}

function exportCitizenWeb(api?: string): void {
  const cli = require.resolve('expo/bin/cli', { paths: [MOBILE] });
  const args = [cli, 'export', '--clear', '--platform', 'web', '--output-dir', 'dist/web'];
  const result = spawnSync(process.execPath, args, {
    cwd: MOBILE,
    stdio: 'inherit',
    env: {
      ...process.env,
      OURROAD_EXPO_WEB_EXPORT: '1',
      ...(api ? { EXPO_PUBLIC_API_BASE_URL: api } : {}),
    },
  });
  if (result.status !== 0)
    throw new Error(`expo export 실패${result.error ? ` (${result.error.message})` : ''}`);
}

export function buildWebOutput({
  api = DEFAULT_WEB_API,
  dashboard = DEFAULT_DASHBOARD,
  outDir = join(MOBILE, '.vercel/output'),
}: { api?: string; dashboard?: string; outDir?: string } = {}): WebOutput {
  if (!/^https?:\/\/[^/\s]+$/.test(api))
    throw new Error(`API 주소는 출처만(예: ${DEFAULT_WEB_API})`);
  if (!/^https:\/\/[^/\s]+$/.test(dashboard))
    throw new Error(`대시보드 주소는 https 출처만(예: ${DEFAULT_DASHBOARD})`);
  rmSync(WEB_DIST, { recursive: true, force: true });
  exportCitizenWeb(api);
  const built = walk(WEB_DIST);
  const forbidden = built.filter((f) =>
    /(^|\/)\.env|\.(pem|key|crt|map)$/.test(toPosix(relative(WEB_DIST, f))),
  );
  if (forbidden.length > 0)
    throw new Error(
      `출력에 올리면 안 되는 파일: ${forbidden.map((f) => toPosix(relative(WEB_DIST, f))).join(', ')}`,
    );
  const envFile = join(ROOT, '.env');
  const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const leaked = leakedSecretNames(built, { ...env, ...process.env });
  if (leaked.length > 0)
    throw new Error(`번들에 서버 비밀 값이 들어 있음(이름만): ${leaked.join(', ')}`);
  const manifest = readFileSync(
    built.find((f) => toPosix(f).includes('/entry-'))!,
    'utf8',
  );
  if (!manifest.includes(api)) throw new Error('번들의 API 주소가 요청한 값과 다름');

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(WEB_DIST, join(outDir, 'static'), { recursive: true });
  writeFileSync(
    join(outDir, 'config.json'),
    `${JSON.stringify({ version: 3, routes: webRoutes(dashboard) }, null, 2)}\n`,
  );
  return { outDir, files: built.length, api };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--export-only')) {
    exportCitizenWeb();
  } else {
    const arg = (flag: string) => {
      const i = process.argv.indexOf(flag);
      return i > 0 ? process.argv[i + 1] : undefined;
    };
    const out = arg('--out');
    const r = buildWebOutput({
      api: arg('--api') ?? DEFAULT_WEB_API,
      dashboard: arg('--dashboard') ?? DEFAULT_DASHBOARD,
      ...(out ? { outDir: resolve(out) } : {}),
    });
    console.log(
      `Vercel 웹 출력: ${relative(ROOT, r.outDir)} — 파일 ${r.files}개, API ${r.api}, 비밀 섞임 없음`,
    );
  }
}
