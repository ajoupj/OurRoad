import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_DIR = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS = join(PKG_DIR, 'migrations');
const rel = (p: string): string => relative(PKG_DIR, p).replace(/\\/g, '/');
const SCHEMA = './src/schema/index.ts';
const DRIZZLE_KIT = join(PKG_DIR, 'node_modules', 'drizzle-kit', 'bin.cjs');

export interface DriftResult {
  ok: boolean;
  checkExit: number | null;
  generateExit: number | null;
  newFiles: string[];
  output: string;
}

function kit(args: string[]): { status: number | null; output: string } {
  const res = spawnSync(process.execPath, [DRIZZLE_KIT, ...args], {
    cwd: PKG_DIR,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  return { status: res.status, output: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

const listFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) =>
      join(d.parentPath, d.name)
        .slice(dir.length + 1)
        .replace(/\\/g, '/'),
    )
    .sort();

export function checkDrift(): DriftResult {
  const check = kit(['check', '--dialect', 'postgresql', '--out', rel(MIGRATIONS)]);
  const work = mkdtempSync(join(tmpdir(), 'modu-drift-'));
  try {
    const out = join(work, 'migrations');
    cpSync(MIGRATIONS, out, { recursive: true });
    const before = new Set(listFiles(out));
    const gen = kit([
      'generate',
      '--dialect',
      'postgresql',
      '--schema',
      SCHEMA,
      '--out',
      rel(out),
      '--name',
      'drift_probe',
    ]);
    const newFiles = listFiles(out).filter((f) => !before.has(f));
    return {
      ok: check.status === 0 && gen.status === 0 && newFiles.length === 0,
      checkExit: check.status,
      generateExit: gen.status,
      newFiles,
      output: `${check.output}\n${gen.output}`,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
