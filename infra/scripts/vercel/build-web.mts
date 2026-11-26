import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { ROOT, isMain, loadDotEnv } from '../shared/workspace.mjs';
import { assertVercelOutputDirectory, resetVercelOutputDirectory } from './output-directory.mts';

const MOBILE = join(ROOT, 'apps/mobile');
const WEB_DIST = join(MOBILE, 'dist/web');

export const DEFAULT_WEB_API = 'https://api.ourroad.life';
export const DEFAULT_DASHBOARD = 'https://admin.ourroad.life';

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(self)',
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

function exportCitizenWeb(api?: string, directory = WEB_DIST, quiet = false): void {
  const cli = join(MOBILE, 'scripts', 'expo.mjs');
  const args = [cli, 'export', '--clear', '--platform', 'web', '--output-dir', directory];
  const result = spawnSync(process.execPath, args, {
    cwd: MOBILE,
    stdio: quiet ? 'ignore' : 'inherit',
    env: {
      ...process.env,
      OURROAD_EXPO_WEB_EXPORT: '1',
      ...(api ? { EXPO_PUBLIC_API_BASE_URL: api } : {}),
    },
  });
  if (result.status !== 0)
    throw new Error(`expo export 실패${result.error ? ` (${result.error.message})` : ''}`);
}

function verifiedCitizenWeb(api: string, directory: string, quiet = false): number {
  rmSync(directory, { recursive: true, force: true });
  exportCitizenWeb(api, directory, quiet);
  const built = walk(directory);
  const forbidden = built.filter((f) =>
    /(^|\/)\.env|\.(pem|key|crt|map)$/.test(toPosix(relative(directory, f))),
  );
  if (forbidden.length > 0)
    throw new Error(
      `출력에 올리면 안 되는 파일: ${forbidden.map((f) => toPosix(relative(directory, f))).join(', ')}`,
    );
  const leaked = leakedSecretNames(built, { ...loadDotEnv(), ...process.env });
  if (leaked.length > 0)
    throw new Error(`번들에 서버 비밀 값이 들어 있음(이름만): ${leaked.join(', ')}`);
  const manifest = readFileSync(
    built.find((f) => toPosix(f).includes('/entry-'))!,
    'utf8',
  );
  const setting = `"apiBaseUrl":${JSON.stringify(api)}`;
  if (!manifest.includes(setting) && !manifest.includes(JSON.stringify(setting).slice(1, -1)))
    throw new Error('번들의 API 주소가 요청한 값과 다름');
  return built.length;
}

export function buildWebPreview(): string {
  const directory = join(MOBILE, 'dist/web-preview');
  verifiedCitizenWeb('/api', directory, true);
  return directory;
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
  assertVercelOutputDirectory(outDir, 'web', WEB_DIST);
  const files = verifiedCitizenWeb(api, WEB_DIST);

  const output = resetVercelOutputDirectory(outDir, 'web', WEB_DIST);
  writeFileSync(
    join(output, 'config.json'),
    `${JSON.stringify({ version: 3, routes: webRoutes(dashboard) }, null, 2)}\n`,
  );
  cpSync(WEB_DIST, join(output, 'static'), { recursive: true });
  return { outDir: output, files, api };
}

if (isMain(import.meta.url)) {
  if (process.argv.includes('--export-only')) {
    exportCitizenWeb();
  } else {
    const arg = (flag: string) => {
      const i = process.argv.indexOf(flag);
      if (i < 0) return undefined;
      const value = process.argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${flag} 값을 지정해 주세요.`);
      return value;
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
