import { build } from 'esbuild';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const API_REGION = 'icn1';
export const DAILY_CRON = { path: '/internal/cron/daily', schedule: '0 18 * * *' };
export const FUNCTION_CONFIG = {
  runtime: 'nodejs24.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  supportsResponseStreaming: false,
  regions: [API_REGION],
  maxDuration: 30,
};

const BANNER = [
  "import { createRequire as __modu_createRequire } from 'node:module';",
  "import { fileURLToPath as __modu_fileURLToPath } from 'node:url';",
  "import { dirname as __modu_dirname } from 'node:path';",
  'const require = __modu_createRequire(import.meta.url);',
  'const __filename = __modu_fileURLToPath(import.meta.url);',
  'const __dirname = __modu_dirname(__filename);',
].join('\n');

export interface ApiOutput {
  outDir: string;
  funcDir: string;
  outfile: string;
  bytes: number;
}

export async function buildApiOutput({
  outDir = join(ROOT, 'apps/api/.vercel/output'),
}: { outDir?: string } = {}): Promise<ApiOutput> {
  rmSync(outDir, { recursive: true, force: true });
  const funcDir = join(outDir, 'functions', 'index.func');
  mkdirSync(funcDir, { recursive: true });
  const outfile = join(funcDir, 'index.mjs');
  await build({
    entryPoints: [join(ROOT, 'apps/api/src/vercel.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['pg-native'],
    banner: { js: BANNER },
    tsconfig: join(ROOT, 'apps/api/tsconfig.json'),
    legalComments: 'none',
    logLevel: 'warning',
  });
  writeFileSync(join(funcDir, '.vc-config.json'), `${JSON.stringify(FUNCTION_CONFIG, null, 2)}\n`);
  writeFileSync(
    join(outDir, 'config.json'),
    `${JSON.stringify({ version: 3, routes: [{ src: '/(.*)', dest: '/index' }], crons: [DAILY_CRON] }, null, 2)}\n`,
  );
  return { outDir, funcDir, outfile, bytes: statSync(outfile).size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--out');
  const arg = i > 0 ? process.argv[i + 1] : undefined;
  const outDir = arg ? resolve(arg) : undefined;
  const r = await buildApiOutput(outDir ? { outDir } : {});
  console.log(
    `Vercel 출력: ${relative(ROOT, r.outDir) || r.outDir} — 함수 ${relative(ROOT, r.outfile)} (${(r.bytes / 1024 / 1024).toFixed(1)} MB), 리전 ${API_REGION}, 크론 ${DAILY_CRON.path} ${DAILY_CRON.schedule}`,
  );
}
