import { createDecipheriv, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

interface FileRef {
  url: string;
  sha256: string;
  bytes: number;
}
interface Model {
  id: string;
  sha256: string;
  bytes: number;
  model_url: string | null;
  manifest_url: string | null;
  manifest_sha256: string | null;
  manifest_bytes: number | null;
  delivery?: { format: 'orrmod01'; plaintext_sha256: string; plaintext_bytes: number } | null;
}
interface ModelsResponse {
  engine: { version: string; js: FileRef; wasm: FileRef } | null;
  models: Model[];
  roles?: Record<string, { task: string; primary: string; fallback: string | null }>;
}
export interface VerifyResult {
  name: string;
  ok: boolean;
  detail: string;
}

const TIMEOUT_MS = 60_000;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const join = (base: string, path: string) => `${base.replace(/\/+$/, '')}${path}`;

async function bytesOf(url: string): Promise<{ status: number; body: Buffer }> {
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
}

export function openOrrmod01(blob: Buffer, key: Buffer): Buffer | null {
  if (blob.length < 37 || blob.subarray(0, 8).toString('latin1') !== 'ORRMOD01') return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, blob.subarray(8, 20));
    d.setAAD(blob.subarray(0, 8));
    d.setAuthTag(blob.subarray(20, 36));
    return Buffer.concat([d.update(blob.subarray(36)), d.final()]);
  } catch {
    return null;
  }
}

export async function verifyDeviceAi(api: string, dashboard: string): Promise<VerifyResult[]> {
  const out: VerifyResult[] = [];
  const add = (name: string, ok: boolean, detail: string) => out.push({ name, ok, detail });

  const reg = await fetch(join(api, '/v1/devices'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'android', app_version: '0.0.1' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const token = ((await reg.json().catch(() => ({}))) as { device_token?: string }).device_token;
  const wait =
    reg.status === 429
      ? ` — 기기 토큰 한도, ${reg.headers.get('retry-after') ?? '?'}초 뒤 다시`
      : '';
  add('기기 토큰(API-001)', reg.status === 201 && !!token, `status ${reg.status}${wait}`);
  if (!token) return out;
  const auth = { authorization: `Device ${token}` };

  const m = await fetch(join(api, '/v1/ai/models'), {
    headers: auth,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await m.json().catch(() => null)) as ModelsResponse | null;
  add('API-120 모델 목록', m.status === 200 && !!body, `status ${m.status}`);
  if (!body) return out;
  const ids = new Set(body.models.map((x) => x.id));
  const roles = Object.entries(body.roles ?? {});
  add(
    'API-120 역할 표',
    roles.length > 0,
    roles.map(([r, b]) => `${r}→${b.primary}${b.fallback ? `/${b.fallback}` : ''}`).join(', ') ||
      '없음',
  );
  for (const [role, b] of roles) {
    const missing = [b.primary, b.fallback].filter((x): x is string => !!x && !ids.has(x));
    add(
      `역할 ${role} 모델 있음`,
      missing.length === 0,
      missing.length ? `목록에 없음 ${missing.join(',')}` : 'ok',
    );
  }

  const files: [string, string, string, number][] = [];
  if (body.engine) {
    files.push([
      `엔진 js ${body.engine.version}`,
      body.engine.js.url,
      body.engine.js.sha256,
      body.engine.js.bytes,
    ]);
    files.push([
      `엔진 wasm ${body.engine.version}`,
      body.engine.wasm.url,
      body.engine.wasm.sha256,
      body.engine.wasm.bytes,
    ]);
  } else add('엔진 파일', false, 'API-120 engine null');
  const blobs = new Map<string, Buffer>();
  for (const x of body.models) {
    if (x.model_url) files.push([`${x.id} 모델`, x.model_url, x.sha256, x.bytes]);
    else add(`${x.id} 모델 주소`, false, 'model_url null');
    if (x.manifest_url && x.manifest_sha256 && x.manifest_bytes) {
      files.push([`${x.id} manifest`, x.manifest_url, x.manifest_sha256, x.manifest_bytes]);
    } else add(`${x.id} manifest`, false, 'manifest 없음');
  }
  const origin = new URL(dashboard).origin;
  for (const [name, url, want, bytes] of files) {
    const abs = new URL(url, dashboard);
    const r = await bytesOf(abs.href);
    const same = abs.origin === origin;
    const ok = same && r.status === 200 && r.body.length === bytes && sha(r.body) === want;
    add(
      `파일 ${name}`,
      ok,
      `${same ? '' : '다른 출처 '}status ${r.status} ${r.body.length}B 해시 ${sha(r.body) === want ? '같음' : '다름'}`,
    );
    const model = body.models.find((x) => x.model_url === url);
    if (model?.delivery && ok) blobs.set(model.id, r.body);
  }

  for (const x of body.models) {
    const r = await fetch(join(api, `/v1/ai/models/${encodeURIComponent(x.id)}/key`), {
      method: 'POST',
      headers: auth,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const k = (await r.json().catch(() => ({}))) as { key_b64?: string };
    if (!x.delivery) {
      add(`API-123 ${x.id}(평문)`, r.status === 404, `status ${r.status}`);
      continue;
    }
    const key = typeof k.key_b64 === 'string' ? Buffer.from(k.key_b64, 'base64') : Buffer.alloc(0);
    const cache = r.headers.get('cache-control') ?? '';
    add(
      `API-123 ${x.id}`,
      r.status === 200 && key.length === 32 && /no-store/.test(cache),
      `status ${r.status} 키 ${key.length}B cache ${cache || '없음'}`,
    );
    const blob = blobs.get(x.id);
    if (!blob || key.length !== 32) {
      key.fill(0);
      continue;
    }
    const plain = openOrrmod01(blob, key);
    key.fill(0);
    const ok =
      !!plain &&
      plain.length === x.delivery.plaintext_bytes &&
      sha(plain) === x.delivery.plaintext_sha256;
    add(
      `열기 ${x.id}`,
      ok,
      plain ? `평문 ${plain.length}B 해시 ${ok ? '같음' : '다름'}` : '복호화 실패',
    );
    plain?.fill(0);
  }
  return out;
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = argValue('--api');
  const dashboard = argValue('--dashboard');
  const allowHttp = process.argv.includes('--allow-http');
  if (!api || !dashboard) {
    console.error(
      '사용법: pnpm run ai:verify-deploy -- --api <https://…> --dashboard <https://…> [--allow-http]',
    );
    process.exit(2);
  }
  for (const url of [api, dashboard]) {
    const p = new URL(url).protocol;
    if (p !== 'https:' && !(allowHttp && p === 'http:')) {
      console.error(`https 주소만 점검한다(로컬은 --allow-http): ${url}`);
      process.exit(2);
    }
  }
  const results = await verifyDeviceAi(api, dashboard).catch((e: unknown) => [
    { name: '실행', ok: false, detail: e instanceof Error ? e.name : 'error' },
  ]);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} — ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `AI-VERIFY-DEPLOY: ${failed ? 'FAIL' : 'PASS'} (${results.length - failed}/${results.length})`,
  );
  process.exitCode = failed ? 1 : 0;
}
