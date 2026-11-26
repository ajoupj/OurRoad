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

  it.each([null, { documents: {} }])('rejects a malformed document envelope (%j)', async (body) => {
    const provider = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () => Response.json(body),
    });

    await expect(provider.search('fixture place', undefined, 1)).rejects.toMatchObject({
      kind: 'unavailable',
    });
    await expect(provider.reverse({ lat: 37.26, lng: 127 })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('keeps valid search rows and excludes malformed rows and invalid coordinates', async () => {
    const provider = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () =>
        Response.json({
          documents: [
            null,
            { id: '1', place_name: 'Invalid latitude', x: '127', y: '91' },
            { id: '2', place_name: 'Invalid longitude', x: '-181', y: '37.26' },
            { id: '3', place_name: 'Fixture place', x: '127', y: '37.26' },
          ],
        }),
    });

    await expect(provider.search('fixture place', undefined, 10)).resolves.toMatchObject([
      { id: '3', name: 'Fixture place', lat: 37.26, lng: 127 },
    ]);
  });

  it('rejects a document list that contains only an invalid row', async () => {
    const provider = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () => Response.json({ documents: [null] }),
    });

    await expect(provider.search('fixture place', undefined, 1)).rejects.toMatchObject({
      kind: 'unavailable',
    });
    await expect(provider.reverse({ lat: 37.26, lng: 127 })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('preserves the result for an empty document list', async () => {
    const provider = createKakaoLocalProvider({
      restKey: 'fixture-only',
      fetch: async () => Response.json({ documents: [] }),
    });

    await expect(provider.search('fixture place', undefined, 1)).resolves.toEqual([]);
    await expect(provider.reverse({ lat: 37.26, lng: 127 })).resolves.toMatchObject({
      address: '',
    });
  });
});
