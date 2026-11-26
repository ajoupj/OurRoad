import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_HOURS,
  AdminMeResponse,
  CSRF_HEADER,
} from '@modu/contracts';
import { cookies } from 'next/headers';

export const SESSION_COOKIE = ADMIN_SESSION_COOKIE;

export const apiBase = (): string =>
  (process.env.API_INTERNAL_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export const dashboardCookie = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: '/',
  maxAge: ADMIN_SESSION_MAX_HOURS * 3600,
};

export function sessionTokenFrom(setCookies: readonly string[]): string | null {
  for (const c of setCookies) {
    const m = new RegExp(`^${SESSION_COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(c.trim());
    if (m) return m[1]!;
  }
  return null;
}

export interface ApiResult {
  status: number;
  body: unknown;
  headers: Headers;
}

export async function apiCall(
  path: string,
  init: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string | null;
    csrf?: string | null;
    ifMatch?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.token) headers.cookie = `${SESSION_COOKIE}=${init.token}`;
  if (init.csrf) headers[CSRF_HEADER] = init.csrf;
  if (init.ifMatch) headers['if-match'] = init.ifMatch;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${apiBase()}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
    redirect: 'manual',
    signal: init.signal,
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body, headers: res.headers };
}

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function getMe(token?: string | null): Promise<AdminMeResponse | null> {
  const t = token === undefined ? await sessionToken() : token;
  if (!t) return null;
  const r = await apiCall('/v1/admin/me', { token: t });
  if (r.status !== 200) return null;
  return AdminMeResponse.parse(r.body);
}

export async function adminWrite(
  path: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
  ifMatch?: string,
): Promise<ApiResult> {
  const token = await sessionToken();
  const me = await getMe(token);
  if (!token || !me) return { status: 401, body: null, headers: new Headers() };
  return apiCall(path, { method, body, token, csrf: me.csrf_token, ifMatch });
}

export const problemKey = (body: unknown): string | null =>
  body &&
  typeof body === 'object' &&
  typeof (body as { title_key?: unknown }).title_key === 'string'
    ? (body as { title_key: string }).title_key
    : null;

export async function apiImage(path: string, token: string | null): Promise<string | null> {
  if (!token) return null;
  const res = await fetch(`${apiBase()}${path}`, {
    headers: { cookie: `${SESSION_COOKIE}=${token}` },
    cache: 'no-store',
  });
  if (res.status !== 200) return null;
  const type = res.headers.get('content-type') ?? 'image/jpeg';
  if (!/^image\/(jpeg|png)$/.test(type)) return null;
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
}
