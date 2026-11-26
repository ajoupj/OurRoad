import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ROOT } from '../shared/workspace.mjs';
import { assertVercelOutputDirectory, resetVercelOutputDirectory } from './output-directory.mts';

let temporary: string;
const tempRoot = realpathSync(tmpdir());

beforeEach(() => {
  temporary = mkdtempSync(join(tempRoot, 'ourroad-vercel-output-test-'));
});

afterEach(() => {
  if (/^ourroad-vercel-output-test-[a-z\d]+$/i.test(relative(tempRoot, temporary))) {
    rmSync(temporary, { recursive: true, force: true });
  }
});

it('rejects the workspace, its ancestor, and an overlapping web export path', () => {
  expect(() => assertVercelOutputDirectory(ROOT, 'api')).toThrow();
  expect(() => assertVercelOutputDirectory(dirname(ROOT), 'web')).toThrow();
  const source = join(temporary, 'exports', 'web');
  expect(() => assertVercelOutputDirectory(source, 'web', source)).toThrow();
  expect(() => assertVercelOutputDirectory(dirname(source), 'web', source)).toThrow();
  expect(() => assertVercelOutputDirectory(join(source, 'static'), 'web', source)).toThrow();
});

it('does not clear a folder with unrelated files or an output of the other build kind', () => {
  const output = join(temporary, 'custom-output');
  mkdirSync(output);
  const keep = join(output, 'notes.txt');
  writeFileSync(keep, 'keep');
  expect(() => resetVercelOutputDirectory(output, 'api')).toThrow();
  expect(existsSync(keep)).toBe(true);

  rmSync(keep);
  writeFileSync(
    join(output, 'config.json'),
    JSON.stringify({ version: 3, routes: [{ src: '/(.*)', dest: '/index.html' }] }),
  );
  expect(() => resetVercelOutputDirectory(output, 'api')).toThrow();
  expect(existsSync(join(output, 'config.json'))).toBe(true);
});

it('rejects redirected output directories rather than clearing their real target', () => {
  const realOutput = join(temporary, 'target');
  const symlink = join(temporary, 'alias');
  mkdirSync(realOutput);
  symlinkSync(realOutput, symlink, 'junction');
  expect(() => resetVercelOutputDirectory(symlink, 'api')).toThrow();
  expect(existsSync(realOutput)).toBe(true);
});

it('preserves custom new paths and can replace an earlier matching output', () => {
  const output = join(temporary, 'custom-output');
  expect(resetVercelOutputDirectory(output, 'api')).toBe(output);
  const config = join(output, 'config.json');
  writeFileSync(config, JSON.stringify({ version: 3, routes: [{ src: '/(.*)', dest: '/index' }] }));
  mkdirSync(join(output, 'functions'));

  expect(resetVercelOutputDirectory(output, 'api')).toBe(output);
  expect(existsSync(output)).toBe(true);
  expect(existsSync(config)).toBe(false);
});
