import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

interface FileRef {
  file: string;
  sha256: string;
  bytes: number;
}
interface Catalog {
  models_root: string;
  engine?: { version: string; js: FileRef; wasm: FileRef };
  models: {
    id: string;
    status: string;
    manifest?: string;
    model_file?: string;
    sha256: string;
    bytes: number;
    manifest_sha256?: string;
    manifest_bytes?: number;
    delivery?: { format: 'orrmod01' };
  }[];
}

export interface StagedFile {
  path: string;
  bytes: number;
}

function checkedCopy(from: string, to: string, sha256: string, bytes: number): StagedFile {
  if (!existsSync(from)) throw new Error(`없음: ${from}`);
  const buf = readFileSync(from);
  if (buf.byteLength !== bytes) throw new Error(`크기 불일치: ${from}`);
  if (createHash('sha256').update(buf).digest('hex') !== sha256) {
    throw new Error(`해시 불일치: ${from}`);
  }
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  return { path: to, bytes: statSync(to).size };
}

export function stageDashboardAi(root = ROOT): { files: StagedFile[]; engine: boolean } {
  const catalog = JSON.parse(
    readFileSync(join(root, 'engines', 'models', 'catalog.json'), 'utf8'),
  ) as Catalog;
  const out = join(root, 'apps', 'dashboard', 'public', 'ai');
  rmSync(out, { recursive: true, force: true });
  const files: StagedFile[] = [];
  const models = join(root, catalog.models_root);
  for (const m of catalog.models) {
    if (m.status !== 'ACTIVE') continue;
    if (!m.manifest || !m.model_file || !m.manifest_sha256 || !m.manifest_bytes) {
      throw new Error(`ACTIVE 모델 ${m.id}에 manifest 해시가 없음`);
    }
    files.push(
      checkedCopy(
        join(models, m.model_file),
        join(out, m.id, `${m.sha256}.${m.delivery ? 'model' : 'onnx'}`),
        m.sha256,
        m.bytes,
      ),
      checkedCopy(
        join(models, m.manifest),
        join(out, m.id, `${m.sha256}.json`),
        m.manifest_sha256,
        m.manifest_bytes,
      ),
    );
  }
  const e = catalog.engine;
  if (e) {
    const dist = join(root, 'engines', 'dist', e.version);
    for (const f of [e.js, e.wasm]) {
      files.push(
        checkedCopy(join(dist, f.file), join(out, 'engine', e.version, f.file), f.sha256, f.bytes),
      );
    }
  }
  return { files, engine: Boolean(e) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, engine } = stageDashboardAi();
  const mb = files.reduce((s, f) => s + f.bytes, 0) / 1024 / 1024;
  console.log(
    `apps/dashboard/public/ai: 파일 ${files.length}개, ${mb.toFixed(1)} MB, 엔진 ${engine ? '포함' : '없음(등록부에 engine 없음)'} — 해시 모두 일치`,
  );
}
