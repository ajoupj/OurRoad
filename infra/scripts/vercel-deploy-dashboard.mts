import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageDashboardAi } from './stage-dashboard-ai.mts';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const ROOT_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json'];
const TREES = ['apps/dashboard', 'packages'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'coverage', '.vercel', '.turbo']);
const SKIP_FILE = /(^|\/)\.env|\.tsbuildinfo$/;
const FORBIDDEN = /(^|\/)\.env|^_source\/|^evidence\/|^0[0-8]_|\.(pem|key|crt)$|(^|\/)\.vercel\//;

export function collectDashboardFiles(root = ROOT): string[] {
  const out: string[] = [];
  for (const f of ROOT_FILES) if (existsSync(join(root, f))) out.push(f);
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(r);
      } else if (!SKIP_FILE.test(r)) out.push(r);
    }
  };
  for (const t of TREES) walk(t);
  return out.sort();
}

export function forbiddenIn(files: readonly string[]): string[] {
  return files.filter((f) => FORBIDDEN.test(f));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const prod = process.argv.includes('--prod');
  const link = join(ROOT, '.vercel', 'project.json');
  if (!existsSync(link)) {
    console.error('저장소 루트에서 `vercel link --project modu-dashboard`를 먼저 하세요.');
    process.exit(2);
  }
  const ai = stageDashboardAi();
  console.log(`기기 AI 파일 ${ai.files.length}개 준비(엔진 ${ai.engine ? '포함' : '없음'})`);
  const files = collectDashboardFiles();
  const bad = forbiddenIn(files);
  if (bad.length) {
    console.error(`금지 경로가 섞여 멈춤: ${bad.slice(0, 5).join(', ')}`);
    process.exit(1);
  }
  const stage = mkdtempSync(join(tmpdir(), 'modu-dashboard-deploy-'));
  let bytes = 0;
  try {
    for (const f of files) {
      const to = join(stage, f);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(ROOT, f), to);
      bytes += statSync(to).size;
    }
    mkdirSync(join(stage, '.vercel'), { recursive: true });
    copyFileSync(link, join(stage, '.vercel', 'project.json'));
    console.log(
      `올릴 파일 ${files.length}개, ${(bytes / 1024 / 1024).toFixed(1)} MB (허용 목록: ${[...ROOT_FILES, ...TREES].join(', ')}) — 금지 경로 0`,
    );
    const r = spawnSync(`vercel deploy --yes${prod ? ' --prod' : ''}`, {
      cwd: stage,
      encoding: 'utf8',
      shell: true,
    });
    const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    const urls = [...new Set(text.match(/https:\/\/[a-z0-9-]+\.vercel\.app/g) ?? [])];
    console.log(`배포(${prod ? 'production' : 'preview'}): ${urls.join(' ') || '(주소 없음)'}`);
    if (r.status !== 0) {
      console.error(
        text
          .split('\n')
          .filter((l) => /error/i.test(l))
          .slice(0, 5)
          .join('\n'),
      );
      process.exitCode = 1;
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
      console.log(`임시 폴더 삭제: ${relative(tmpdir(), stage)}`);
    } catch (e) {
      console.warn(`임시 폴더를 지우지 못함(직접 지우기): ${stage} — ${(e as Error).message}`);
    }
  }
}
