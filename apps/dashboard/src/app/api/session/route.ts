import { cookies } from 'next/headers';
import {
  apiCall,
  dashboardCookie,
  getMe,
  SESSION_COOKIE,
  sessionTokenFrom,
} from '../../../lib/admin-api.ts';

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

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const res = await apiCall('/v1/admin/session', { method: 'POST', body });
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
  if (token) {
    const me = await getMe(token);
    if (me) await apiCall('/v1/admin/session', { method: 'DELETE', token, csrf: me.csrf_token });
  }
  jar.delete(SESSION_COOKIE);
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
