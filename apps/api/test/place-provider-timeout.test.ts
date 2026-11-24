import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createKakaoLocalProvider } from '../src/places/providers/kakao.ts';

describe('Kakao Local place provider', () => {
  it('closes the request if the body stalls', async () => {
    let responseClosed: Promise<void> | undefined;
    let sentBody = false;
    const server = createServer((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.flushHeaders();
      const body = setTimeout(() => {
        sentBody = true;
        response.end('{"documents":[]}');
      }, 600);
      responseClosed = once(response, 'close').then(() => clearTimeout(body));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a loopback port');
      const provider = createKakaoLocalProvider({
        restKey: 'fixture-only',
        baseUrl: `http://127.0.0.1:${address.port}`,
        timeoutMs: 150,
      });

      await expect(provider.search('fixture place', undefined, 1)).rejects.toMatchObject({
        kind: 'timeout',
      });
      expect(responseClosed).toBeDefined();
      await responseClosed;
      expect(sentBody).toBe(false);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('distinguishes Kakao quota failures from malformed JSON', async () => {
    const quota = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () => new Response(null, { status: 429 }),
    });
    const malformed = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () => new Response('{'),
    });

    await expect(quota.search('fixture place', undefined, 1)).rejects.toMatchObject({
      kind: 'quota',
    });
    await expect(malformed.reverse({ lat: 37.26, lng: 127 })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });
});
