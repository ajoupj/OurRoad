import { createServer } from 'node:http';
import { places } from './fixtures.ts';

const port = Number(process.env.MOCK_PORT ?? 8092);
const MAX_BODY = 4096;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://mock.local');
  const send = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && url.pathname === '/healthz')
    return send(200, { status: 'ok', mock: 'poi' });
  if (req.method === 'POST' && url.pathname === '/search') {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      raw += chunk;
      if (raw.length > MAX_BODY) req.destroy();
    });
    req.on('end', () => {
      let q = '';
      try {
        q = String((JSON.parse(raw) as { q?: unknown }).q ?? '').trim();
      } catch {
        return send(400, { error: 'invalid json' });
      }
      if (q.length < 2) return send(400, { error: 'q must be at least 2 characters' });
      const items = places.filter((p) => p.name.includes(q) || p.address.includes(q));
      return send(200, { mock: true, items });
    });
    return;
  }
  return send(404, { error: 'not found' });
});

server.listen(port, '0.0.0.0', () => console.log(`poi-mock listening on :${port}`));
process.once('SIGTERM', () => server.close(() => process.exit(0)));
