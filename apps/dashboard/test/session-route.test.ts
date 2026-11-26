import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, POST } from '../src/app/api/session/route.ts';

const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar }));

const cookieName = 'modu_admin_session';
const token = 'Z'.repeat(43);
const me = {
  user_id: 'us_' + '0'.repeat(26),
  name: 'QA fixture',
  email: 'qa@example.invalid',
  role: 'MUNI_VIEWER',
  organization: { id: 1, name: 'QA fixture' },
  regions: [],
  csrf_token: 'X'.repeat(24),
};
const upstream = vi.fn<typeof fetch>();

function request(method: 'POST' | 'DELETE', includeOrigin = true) {
  const origin = 'https://admin.example.invalid';
  return new Request(`${origin}/api/session`, {
    method,
    headers: {
      host: new URL(origin).host,
      ...(includeOrigin ? { origin } : {}),
    },
    body:
      method === 'POST'
        ? JSON.stringify({ email: me.email, password: 'synthetic-qa-password' })
        : undefined,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:1');
  jar.get.mockReturnValue({ value: token });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('dashboard session proxy', () => {
  it('clears the dashboard cookie and reports failure when revocation loses its connection', async () => {
    upstream
      .mockResolvedValueOnce(Response.json(me))
      .mockRejectedValueOnce(new TypeError('upstream disconnected'));

    const result = await DELETE(request('DELETE'));

    expect(result.status).toBe(502);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toMatchObject({ status: 502, title_key: 'error.upstream' });
    expect(jar.delete).toHaveBeenCalledWith(cookieName);
  });

  it('retains normal CSRF-authenticated upstream revocation and local logout', async () => {
    upstream
      .mockResolvedValueOnce(Response.json(me))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await DELETE(request('DELETE'));

    expect(result.status).toBe(204);
    const signal = upstream.mock.calls[0]?.[1]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(upstream).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:1/v1/admin/session',
      expect.objectContaining({
        method: 'DELETE',
        signal,
        headers: expect.objectContaining({
          cookie: `${cookieName}=${token}`,
          'x-csrf-token': me.csrf_token,
        }),
      }),
    );
    expect(jar.delete).toHaveBeenCalledWith(cookieName);
  });

  it.each([
    [401, 204],
    [503, 502],
  ])('clears the cookie after an upstream session lookup returns %s', async (status, expected) => {
    upstream.mockResolvedValueOnce(new Response(null, { status }));

    expect((await DELETE(request('DELETE'))).status).toBe(expected);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(jar.delete).toHaveBeenCalledWith(cookieName);
  });

  it('leaves the session intact when the logout origin check fails', async () => {
    expect((await DELETE(request('DELETE', false))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
    expect(jar.delete).not.toHaveBeenCalled();
  });

  it('times out when upstream login sends headers but never finishes the body', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    upstream.mockImplementationOnce(async (_url, init) => {
      expect(init?.signal).toBe(deadline.signal);
      const stream = new ReadableStream<Uint8Array>({
        start(body) {
          body.enqueue(new TextEncoder().encode('{"status":'));
          deadline.signal.addEventListener('abort', () => body.error(deadline.signal.reason), {
            once: true,
          });
        },
      });
      setImmediate(() => deadline.abort(new DOMException('QA deadline', 'TimeoutError')));
      return new Response(stream, { status: 401 });
    });

    const result = await POST(request('POST'));

    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(result.status).toBe(504);
    expect(await result.json()).toMatchObject({ status: 504, title_key: 'error.upstream_timeout' });
    expect(jar.set).not.toHaveBeenCalled();
  });
});
