import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { apiOrigin, createLocalPreviewRouter, problem } from './shared/local-preview-router.mts';
import { ROOT, isMain } from './shared/workspace.mjs';
import { buildWebPreview, DEFAULT_WEB_API, SECURITY_HEADERS } from './vercel/build-web.mts';

const LOOPBACK = '127.0.0.1';
const DEFAULT_PORT = 8082;
const STATIC_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL, directory: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD');
    return problem(res, 405, '지원하지 않는 미리보기 요청 방식이에요.');
  }
  const pathname = decodeURIComponent(url.pathname);
  const requested = resolve(directory, `.${pathname}`);
  const name = relative(directory, requested);
  if (name === '..' || name.startsWith(`..${sep}`) || isAbsolute(name)) {
    return problem(res, 404, '미리보기 파일을 찾을 수 없어요.');
  }

  let file = requested;
  let info = await stat(file).catch(() => undefined);
  if (!info?.isFile() && (pathname === '/' || req.headers.accept?.includes('text/html'))) {
    file = resolve(directory, 'index.html');
    info = await stat(file).catch(() => undefined);
  }
  if (!info?.isFile()) return problem(res, 404, '미리보기 파일을 찾을 수 없어요.');

  res.writeHead(200, {
    'content-type': STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': info.size,
  });
  if (req.method === 'HEAD') res.end();
  else {
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
}

export function createPreviewServer(directory: string, upstream: URL, port: number) {
  const route = createLocalPreviewRouter(upstream, port);
  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (req, res) => {
    res.setHeader('cache-control', 'no-store');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    route(req, res, (url) => {
      void serveStatic(req, res, url, directory).catch(() =>
        problem(res, 400, '미리보기 주소가 올바르지 않아요.'),
      );
    });
  });
}

function startLivePreview(upstream: URL, port: number) {
  const result = spawnSync(
    process.execPath,
    ['scripts/expo.mjs', 'start', '--web', '--localhost', '--port', String(port)],
    {
      cwd: resolve(ROOT, 'apps/mobile'),
      env: {
        ...process.env,
        OURROAD_EXPO_WEB_EXPORT: '1',
        EXPO_PUBLIC_API_BASE_URL: '/api',
        OURROAD_WEB_DEV_API_ORIGIN: upstream.origin,
        OURROAD_WEB_DEV_PORT: String(port),
      },
      stdio: 'inherit',
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

async function checkApi(upstream: URL) {
  const response = await fetch(new URL('/healthz', upstream), {
    redirect: 'error',
    signal: AbortSignal.timeout(7_000),
  }).catch(() => undefined);
  if (response?.ok) {
    const health = await response.json().catch(() => null);
    if (health?.status === 'ok') return;
  } else {
    await response?.body?.cancel().catch(() => undefined);
  }
  const state = response ? `HTTP ${response.status}` : '연결 실패';
  throw new Error(`${upstream.host}의 /healthz 확인 실패 (${state})`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const values = parseArgs({
    args,
    options: { api: { type: 'string' }, port: { type: 'string' }, live: { type: 'boolean' } },
  }).values;
  const upstream = apiOrigin(values.api ?? DEFAULT_WEB_API);
  const port = Number(values.port ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('--port에는 1에서 65535 사이의 정수를 입력해 주세요.');
  }

  if (values.live) return startLivePreview(upstream, port);
  await checkApi(upstream);
  const server = createPreviewServer(buildWebPreview(), upstream, port);
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, LOOPBACK, done);
  });
  console.log(`http://localhost:${port} · API ${upstream.host} 연결 확인`);
}

if (isMain(import.meta.url)) {
  await main().catch((error) => {
    const known = new Set([
      'ERR_PARSE_ARGS_UNKNOWN_OPTION',
      'ERR_PARSE_ARGS_INVALID_OPTION_VALUE',
      'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL',
    ]);
    const message = known.has(error?.code)
      ? '사용법 pnpm web:dev 또는 pnpm web:preview [--api <출처>] [--port <포트>]'
      : error?.message;
    console.error(`웹 미리보기 실패 · ${message ?? '알 수 없는 오류'}`);
    process.exitCode = 1;
  });
}
