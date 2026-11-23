import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENV_FILE = join(ROOT, '.env');
export const COMPOSE = [
  'docker',
  'compose',
  '--env-file',
  '.env',
  '-f',
  'infra/docker-compose.yml',
];

export function run(cmd, args = [], opts = {}) {
  const line = [
    cmd,
    ...args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)),
  ].join(' ');
  console.log(`\n$ ${line}`);
  const res = spawnSync(line, {
    cwd: opts.cwd ?? ROOT,
    stdio: opts.capture ? 'pipe' : 'inherit',
    shell: true,
    encoding: 'utf8',
    env: opts.env ?? process.env,
  });
  if (res.status !== 0 && !opts.allowFail) {
    console.error(`FAILED (exit ${res.status}): ${line}`);
    if (opts.capture) console.error(res.stdout, res.stderr);
    process.exit(res.status ?? 1);
  }
  return res;
}

export function loadDotEnv() {
  if (!existsSync(ENV_FILE)) return null;
  return parseEnv(readFileSync(ENV_FILE, 'utf8'));
}
