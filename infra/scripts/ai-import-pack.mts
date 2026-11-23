import { createDecipheriv, createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELS = join(ROOT, 'engines/models');
const MAGIC = Buffer.from('ORRMOD01', 'ascii');

interface ImportItem {
  folder: string;
  status: 'ACTIVE' | 'DISABLED';
  task: 'detection' | 'recognition' | 'segmentation';
  params?: Record<string, number>;
  min_confidence?: number;
  license: string;
  scope: string;
  disabled_reason?: string;
}
const BUS_PARAMS = {
  confidenceThreshold: 0.45,
  nmsThreshold: 0.65,
  maxDetections: 6,
  cropMargin: 0.08,
};
const OCR_PARAMS = { minTextConfidence: 0.8 };
const BUS_SCOPE =
  '버스 사진·카메라 프레임에서 노선번호 영역 1종(route_number)만 찾는다. 수원 실사용 정확도 미검증 — 참고용, 도착 정보는 GBIS가 기준.';
const OCR_SCOPE =
  '잘린 문자 한 줄 인식(문자 위치 검출 없음 — 버스 번호 영역 탐지와 함께 쓴다). 한글 음절 없음. 참고용.';
const LANDCOVER_REASON =
  'AI Hub 학습 자료·항공영상 출처 이용 조건 확인 전, 쓰는 화면 없음. 파일은 반입하지 않음';
export const IMPORT: ImportItem[] = [
  {
    folder: '02-bus-detector/int8',
    status: 'ACTIVE',
    task: 'detection',
    params: BUS_PARAMS,
    min_confidence: 0.45,
    license: 'Apache-2.0(YOLOX)·학습 자료 조건은 전달본 attribution/BUS_SAMPLE_NOTES',
    scope: BUS_SCOPE,
  },
  {
    folder: '02-bus-detector/fp32',
    status: 'ACTIVE',
    task: 'detection',
    params: BUS_PARAMS,
    min_confidence: 0.45,
    license: 'Apache-2.0(YOLOX)·학습 자료 조건은 전달본 attribution/BUS_SAMPLE_NOTES',
    scope: BUS_SCOPE,
  },
  {
    folder: '03-ocr/int8',
    status: 'ACTIVE',
    task: 'recognition',
    params: OCR_PARAMS,
    min_confidence: 0.8,
    license: 'Apache-2.0(PaddleOCR)',
    scope: OCR_SCOPE,
  },
  {
    folder: '03-ocr/fp32',
    status: 'ACTIVE',
    task: 'recognition',
    params: OCR_PARAMS,
    min_confidence: 0.8,
    license: 'Apache-2.0(PaddleOCR)',
    scope: OCR_SCOPE,
  },
  {
    folder: '01-landcover/int8',
    status: 'DISABLED',
    task: 'segmentation',
    license: 'MIT·Apache-2.0(구조)·AI Hub 이용 약관(학습 자료)',
    scope: '항공 RGB 11종 토지피복. 수원 정확도·보행 안전성 미검증.',
    disabled_reason: LANDCOVER_REASON,
  },
  {
    folder: '01-landcover/fp32',
    status: 'DISABLED',
    task: 'segmentation',
    license: 'MIT·Apache-2.0(구조)·AI Hub 이용 약관(학습 자료)',
    scope: '항공 RGB 11종 토지피복. 수원 정확도·보행 안전성 미검증.',
    disabled_reason: LANDCOVER_REASON,
  },
];

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

interface Delivery {
  format: string;
  id: string;
  variant: 'int8' | 'fp32';
  plaintext_bytes: number;
  plaintext_sha256: string;
  chunks: { file: string; bytes: number; sha256: string }[];
  owner_key_role: 'landcover' | 'bus' | 'shade' | 'utci';
}

export function openModel(enc: Uint8Array, key: Buffer): Buffer {
  if (enc.length <= 36 || !Buffer.from(enc.subarray(0, 8)).equals(MAGIC))
    throw new Error('not ORRMOD01');
  const d = createDecipheriv('aes-256-gcm', key, enc.subarray(8, 20), { authTagLength: 16 });
  d.setAAD(MAGIC);
  d.setAuthTag(enc.subarray(20, 36));
  return Buffer.concat([d.update(enc.subarray(36)), d.final()]);
}

function keyFor(role: string): Buffer {
  const name = `MODEL_KEY_${role.toUpperCase()}`;
  const envFile = join(ROOT, '.env');
  const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8'))[name] : undefined;
  const v = (process.env[name] || fromFile || '').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(v))
    throw new Error(`${name} 없음 또는 형식 오류(Base64 32바이트)`);
  return Buffer.from(v, 'base64');
}

interface EngineModule {
  FS: { mkdirTree(p: string): void; writeFile(p: string, d: Uint8Array): void };
  Engine: new () => {
    loadModel(p: string): { ok: boolean; error?: string };
    predictImageBytes(
      b: Uint8Array,
      o: object,
      masks: boolean,
    ): { ok: boolean; error?: string; resultJson?: string };
    delete?(): void;
  };
}

async function engineModule(): Promise<EngineModule | null> {
  const catalog = JSON.parse(readFileSync(join(MODELS, 'catalog.json'), 'utf8')) as {
    engine?: { version: string };
  };
  const dist = catalog.engine ? join(ROOT, 'engines/dist', catalog.engine.version) : null;
  if (!dist || !existsSync(join(dist, 'ourroadengine.js'))) return null;
  const require = createRequire(import.meta.url);
  const create = require(join(dist, 'ourroadengine.js')) as (o: object) => Promise<EngineModule>;
  return create({ locateFile: (n: string) => join(dist, n) });
}

function golden(
  mod: EngineModule,
  dir: string,
  manifest: Buffer,
  plain: Buffer,
  kind: string,
): string {
  const name = (JSON.parse(manifest.toString('utf8')) as { model: string }).model;
  const base = `/golden/${Math.random().toString(36).slice(2)}`;
  mod.FS.mkdirTree(base);
  mod.FS.writeFile(`${base}/model.json`, manifest);
  mod.FS.writeFile(`${base}/${name}`, plain);
  const engine = new mod.Engine();
  try {
    const loaded = engine.loadModel(`${base}/model.json`);
    if (!loaded.ok) return `FAIL load ${loaded.error}`;
    const sample = ['sample.jpg', 'sample.png'].map((f) => join(dir, f)).find((f) => existsSync(f));
    if (!sample) return 'SKIP no sample';
    const out = engine.predictImageBytes(readFileSync(sample), {}, false);
    if (!out.ok) return `FAIL predict ${out.error}`;
    const got = JSON.parse(out.resultJson!);
    const want = JSON.parse(readFileSync(join(dir, 'sample_result.json'), 'utf8'));
    if (kind === 'ctc')
      return got.text === want.text
        ? `PASS text=${got.text}`
        : `FAIL text ${got.text} != ${want.text}`;
    if (kind === 'segmentation') {
      const diff = Math.max(
        ...want.classStats.map((w: { classIndex: number; pixelRatio: number }) =>
          Math.abs(
            (got.classStats.find((g: { classIndex: number }) => g.classIndex === w.classIndex)
              ?.pixelRatio ?? 0) - w.pixelRatio,
          ),
        ),
      );
      return diff <= 0.02
        ? `PASS maxRatioDiff=${diff.toFixed(4)}`
        : `FAIL maxRatioDiff=${diff.toFixed(4)}`;
    }
    const [a, b] = [got.detections[0]?.box_xywh, want.detections[0]?.box_xywh];
    if (!a || !b) return `FAIL detections ${got.detections.length} vs ${want.detections.length}`;
    const ix = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
    const iy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
    const iou = (ix * iy) / (a[2] * a[3] + b[2] * b[3] - ix * iy);
    return iou >= 0.9 ? `PASS iou=${iou.toFixed(3)}` : `FAIL iou=${iou.toFixed(3)}`;
  } finally {
    engine.delete?.();
  }
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const at = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const pack = at('--pack');
  if (!pack)
    throw new Error(
      '사용법: pnpm run ai:import-pack -- --pack <전달본 폴더> [--check] [--dry-run]',
    );
  const check = args.includes('--check');
  const dry = args.includes('--dry-run');
  const mod = check ? await engineModule() : null;
  if (check && !mod) process.stdout.write('엔진 빌드(engines/dist)가 없어 샘플 대조는 건너뛴다\n');

  const catalogPath = join(MODELS, 'catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as {
    models: Record<string, unknown>[];
  };
  let failed = 0;
  for (const item of IMPORT) {
    const dir = join(pack, item.folder);
    const d = JSON.parse(readFileSync(join(dir, 'delivery.json'), 'utf8')) as Delivery;
    if (d.format !== 'ourroad-model-delivery' || d.chunks.length !== 1)
      throw new Error(`${item.folder}: 조각 1개 형식만`);
    const enc = readFileSync(join(dir, d.chunks[0]!.file));
    if (enc.length !== d.chunks[0]!.bytes || sha256(enc) !== d.chunks[0]!.sha256)
      throw new Error(`${item.folder}: 암호문 해시 불일치`);
    const key = keyFor(d.owner_key_role);
    const manifest = readFileSync(join(dir, 'model.json'));
    const kind = (JSON.parse(manifest.toString('utf8')) as { kind: string }).kind;
    let plain: Buffer | null = null;
    let result = 'decrypt ok';
    try {
      plain = openModel(enc, key);
      if (plain.length !== d.plaintext_bytes || sha256(plain) !== d.plaintext_sha256)
        throw new Error(`${item.folder}: 평문 해시 불일치`);
      if (mod) result = golden(mod, dir, manifest, plain, kind);
    } finally {
      plain?.fill(0);
      key.fill(0);
    }
    if (result.startsWith('FAIL')) failed += 1;
    const id = `${d.id}-${d.variant}`;
    const entry: Record<string, unknown> = {
      id,
      task: item.task,
      version: '2026.11.20-1',
      status: item.status,
      ...(item.status === 'ACTIVE'
        ? {
            manifest: `${id}/model.json`,
            model_file: `${id}/model.model`,
            manifest_sha256: sha256(manifest),
            manifest_bytes: manifest.length,
          }
        : {}),
      sha256: d.chunks[0]!.sha256,
      bytes: d.chunks[0]!.bytes,
      ...(item.min_confidence !== undefined ? { min_confidence: item.min_confidence } : {}),
      license: item.license,
      source: `OurRoad 모델 전달본 2026-11-20(release.json) ${item.folder} — ${d.id}, 평문 SHA-256 ${d.plaintext_sha256.slice(0, 12)}…`,
      scope: item.scope,
      ...(item.disabled_reason ? { disabled_reason: item.disabled_reason } : {}),
      variant: d.variant,
      engine_kind: kind,
      delivery: {
        format: 'orrmod01',
        key_id: d.owner_key_role,
        plaintext_sha256: d.plaintext_sha256,
        plaintext_bytes: d.plaintext_bytes,
      },
      ...(item.params ? { params: item.params } : {}),
    };
    if (!dry && item.status === 'ACTIVE') {
      const out = join(MODELS, id);
      mkdirSync(out, { recursive: true });
      copyFileSync(join(dir, d.chunks[0]!.file), join(out, 'model.model'));
      writeFileSync(join(out, 'model.json'), manifest);
    }
    const i = catalog.models.findIndex((m) => m.id === id);
    if (i >= 0) catalog.models[i] = entry;
    else catalog.models.push(entry);
    process.stdout.write(
      `${id} ${item.status} ${kind} ${(d.chunks[0]!.bytes / 1024 / 1024).toFixed(1)}MB — ${result}\n`,
    );
  }
  if (!dry) writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  if (failed > 0) {
    process.stderr.write(`샘플 대조 실패 ${failed}건\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
