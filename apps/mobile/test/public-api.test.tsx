import { z } from 'zod';
import { createApiClient } from '../src/api/client.ts';

jest.mock('../src/platform/storage.ts', () => ({
  secureStore: { get: jest.fn(async () => null), set: jest.fn(), remove: jest.fn() },
  STORAGE_KEYS: { deviceToken: 'device.token' },
}));

const path = '/v1/meta/data-sources';
const baseUrl = 'http://127.0.0.1:18081';
const schema = z.object({ sources: z.array(z.string()) });

test('reads public metadata without registering or authenticating a device', async () => {
  const fetchImpl = jest.fn(async () => new Response(JSON.stringify({ sources: ['walking'] })));
  const api = createApiClient({ baseUrl, fetchImpl });

  await expect(api.getPublic(path, schema)).resolves.toEqual({ sources: ['walking'] });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl).toHaveBeenCalledWith(
    baseUrl + path,
    expect.objectContaining({ method: 'GET', headers: { accept: 'application/json' } }),
  );
});

test('ends a public request whose JSON never completes', async () => {
  jest.useFakeTimers();
  const response = new Response();
  const json = jest.spyOn(response, 'json').mockImplementation(() => new Promise<never>(() => {}));
  const fetchImpl = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(
    async () => response,
  );
  const api = createApiClient({ baseUrl, fetchImpl, timeoutMs: 20 });

  try {
    const result = expect(api.getPublic(path, schema)).rejects.toMatchObject({ slug: 'network' });
    await jest.advanceTimersByTimeAsync(20);
    await result;
    expect(json).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});
