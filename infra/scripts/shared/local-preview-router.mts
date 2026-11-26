import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';

const API_TIMEOUT_MS = 15_000;
const API_METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']);
const REQUEST_HEADERS = [
  'accept',
  'authorization',
  'content-type',
  'content-length',
  'content-encoding',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'idempotency-key',
];
const RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-encoding',
  'etag',
  'last-modified',
  'retry-after',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'x-request-id',
];

function selectHeaders(headers: IncomingHttpHeaders, names: readonly string[]) {
  return Object.fromEntries(
    names.flatMap((name) => (headers[name] ? [[name, headers[name]]] : [])),
  );
}

export function problem(res: ServerResponse, status: number, title: string) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/problem+json; charset=utf-8' });
  res.end(JSON.stringify({ type: 'about:blank', status, title }));
}

export function apiOrigin(value: string): URL {
  const url = URL.parse(value);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('--api에는 HTTP 또는 HTTPS 출처만 입력해 주세요.');
  }
  return url;
}

function proxyApi(req: IncomingMessage, res: ServerResponse, url: URL, upstream: URL) {
  const origin = req.headers.origin;
  const fetchSite = req.headers['sec-fetch-site'];
  if (
    (origin && origin !== url.origin) ||
    (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
  ) {
    return problem(res, 403, '미리보기와 같은 출처에서 API에 요청해 주세요.');
  }

  const path = url.pathname.slice('/api'.length);
  if (!path.startsWith('/v1/') && path !== '/healthz' && path !== '/readyz') {
    return problem(res, 404, 'API 경로를 찾을 수 없어요.');
  }
  if (!API_METHODS.has(req.method ?? '')) {
    res.setHeader('allow', [...API_METHODS].join(', '));
    return problem(res, 405, '지원하지 않는 API 요청 방식이에요.');
  }

  const request = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
  const forward = request(
    upstream,
    {
      path: path + url.search,
      method: req.method,
      headers: selectHeaders(req.headers, REQUEST_HEADERS),
    },
    (response) => {
      if (res.destroyed) {
        response.destroy();
        return;
      }
      const status = response.statusCode ?? 502;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        problem(res, 502, 'API가 다른 주소로 요청을 돌려보냈어요.');
        return;
      }
      response.on('error', () => res.destroy());
      res.writeHead(status, selectHeaders(response.headers, RESPONSE_HEADERS));
      response.pipe(res);
    },
  );
  const timer = setTimeout(() => {
    problem(res, 504, 'API가 제시간에 응답하지 않았어요.');
    forward.destroy();
  }, API_TIMEOUT_MS);
  res.once('close', () => {
    clearTimeout(timer);
    forward.destroy();
  });
  forward.on('error', () => problem(res, 502, 'API에 연결하지 못했어요.'));
  req.on('error', () => forward.destroy());
  req.pipe(forward);
}

export function createLocalPreviewRouter(upstream: URL, port: number) {
  const hosts = new Set(
    ['localhost', '127.0.0.1'].map((host) => new URL(`http://${host}:${port}`).host),
  );
  return (req: IncomingMessage, res: ServerResponse, onWeb: (url: URL) => void) => {
    const host = req.headers.host;
    if (!host || !hosts.has(host)) return problem(res, 403, '로컬 미리보기 주소에서 열어 주세요.');
    if (!req.url?.startsWith('/') || /^[/\\]{2}/.test(req.url)) {
      return problem(res, 400, '미리보기 주소가 올바르지 않아요.');
    }
    const url = new URL(req.url, `http://${host}`);
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('cross-origin-resource-policy', 'same-origin');
      res.setHeader('content-security-policy', "default-src 'none'; sandbox");
      return proxyApi(req, res, url, upstream);
    }
    onWeb(url);
  };
}
