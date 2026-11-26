import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ROOT } from '../shared/workspace.mjs';

type OutputKind = 'api' | 'web';

const EXPECTED = {
  api: { project: 'api', directory: 'functions', destination: '/index' },
  web: { project: 'mobile', directory: 'static', destination: '/index.html' },
} as const;

function canonicalPath(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(canonicalPath(parent), basename(path));
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

function hasOutputConfig(file: string, expectedDestination: string): boolean {
  try {
    const config = JSON.parse(readFileSync(file, 'utf8')) as {
      version?: number;
      routes?: { src?: string; dest?: string }[];
    };
    return (
      config.version === 3 &&
      Array.isArray(config.routes) &&
      config.routes.some((route) => route?.src === '/(.*)' && route.dest === expectedDestination)
    );
  } catch {
    return false;
  }
}

export function assertVercelOutputDirectory(
  path: string,
  kind: OutputKind,
  source?: string,
): string {
  const requested = resolve(path);
  const entry = lstatSync(requested, { throwIfNoEntry: false });
  const output = canonicalPath(requested);
  const input = source && canonicalPath(resolve(source));
  if (
    (entry && !entry.isDirectory()) ||
    contains(output, realpathSync(ROOT)) ||
    (input && (contains(output, input) || contains(input, output)))
  ) {
    throw new Error(`빌드 출력에 사용할 수 없는 폴더: ${output}`);
  }

  if (!entry) return output;
  const files = readdirSync(output, { withFileTypes: true });
  const { project, directory, destination } = EXPECTED[kind];
  const config = files.find((entry) => entry.name === 'config.json');
  const outputOnly = files.every((entry) =>
    entry.name === 'config.json' ? entry.isFile() : entry.name === directory && entry.isDirectory(),
  );
  const defaultOutput = canonicalPath(resolve(ROOT, 'apps', project, '.vercel', 'output'));
  const previousBuild = config
    ? hasOutputConfig(join(output, 'config.json'), destination)
    : !relative(output, defaultOutput);
  if (files.length && (!outputOnly || !previousBuild)) {
    throw new Error(`빈 폴더나 이 앱의 기존 Vercel 출력 폴더를 사용해 주세요. ${output}`);
  }
  return output;
}

export function resetVercelOutputDirectory(
  path: string,
  kind: OutputKind,
  source?: string,
): string {
  const output = assertVercelOutputDirectory(path, kind, source);
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  return output;
}
