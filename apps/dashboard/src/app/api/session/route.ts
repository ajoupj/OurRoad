import { AdminMeResponse } from '@modu/contracts';
import { cookies } from 'next/headers';
import {
  apiCall,
  dashboardCookie,
  SESSION_COOKIE,
  sessionTokenFrom,
} from '../../../lib/admin-api.ts';

const SESSION_PROXY_TIMEOUT_MS = 10_000;

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const forbidden = () =>
  Response.json(
    { type: 'about:blank', title: 'Forbidden', status: 403, title_key: 'error.csrf' },
    { status: 403 },
  );

function upstreamFailure(status: 502 | 504): Response {
  return Response.json(
    {
      type: 'about:blank',
      title: status === 504 ? 'Gateway Timeout' : 'Bad Gateway',
      status,
      title_key: status === 504 ? 'error.upstream_timeout' : 'error.upstream',
    },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const signal = AbortSignal.timeout(SESSION_PROXY_TIMEOUT_MS);
  const res = await apiCall('/v1/admin/session', { method: 'POST', body, signal }).catch(
    () => null,
  );
  if (!res) return upstreamFailure(signal.aborted ? 504 : 502);
  if (res.status !== 204) {
    const headers: Record<string, string> = { 'cache-control': 'no-store' };
    const retry = res.headers.get('retry-after');
    if (retry) headers['retry-after'] = retry;
    return Response.json(res.body, { status: res.status, headers });
  }
  const token = sessionTokenFrom(res.headers.getSetCookie());
  if (!token) return Response.json(null, { status: 502 });
  (await cookies()).set(SESSION_COOKIE, token, dashboardCookie);
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

export async function DELETE(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return forbidden();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value ?? null;
  const signal = AbortSignal.timeout(SESSION_PROXY_TIMEOUT_MS);
  try {
    if (token) {
      const current = await apiCall('/v1/admin/me', { token, signal });
      if (current.status === 200) {
        const me = AdminMeResponse.parse(current.body);
        const revoked = await apiCall('/v1/admin/session', {
          method: 'DELETE',
          token,
          csrf: me.csrf_token,
          signal,
        });
        if (revoked.status !== 204 && revoked.status !== 401) return upstreamFailure(502);
      } else if (current.status !== 401) {
        return upstreamFailure(502);
      }
    }
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  } catch {
    return upstreamFailure(signal.aborted ? 504 : 502);
  } finally {
    jar.delete(SESSION_COOKIE);
  }
}
