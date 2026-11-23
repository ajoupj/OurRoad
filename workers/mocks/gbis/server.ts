import { createServer } from 'node:http';
import {
  arrivalResponse,
  arrivalScenarioOf,
  arrivalsNormal,
  referenceScenario,
  type MockReference,
} from './fixtures.ts';

type Row = Record<string, string | number | null>;
const xmlEscape = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function envelope(items: Row[], format: string | null): { type: string; body: string } {
  if (format === 'xml') {
    const xmlItems = items
      .map(
        (it) =>
          `<item>${Object.entries(it)
            .map(([k, v]) => (v === null ? `<${k}/>` : `<${k}>${xmlEscape(String(v))}</${k}>`))
            .join('')}</item>`,
      )
      .join('');
    return {
      type: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?><response><msgHeader><resultCode>0</resultCode></msgHeader><msgBody>${xmlItems}</msgBody></response>`,
    };
  }
  return {
    type: 'application/json; charset=utf-8',
    body: JSON.stringify({ response: { msgHeader: { resultCode: 0 }, msgBody: { items } } }),
  };
}

function reference(path: string, q: URLSearchParams, ref: MockReference): Row[] | null {
  const byId = new Map(ref.stations.map((s) => [s.stationId, s]));
  switch (path) {
    case '/reference/stations': {
      const [minX, minY, maxX, maxY] = ['minX', 'minY', 'maxX', 'maxY'].map((k) =>
        Number(q.get(k)),
      );
      if ([minX, minY, maxX, maxY].some((v) => !Number.isFinite(v))) return null;
      return ref.stations
        .filter(
          (s) =>
            s.x !== null &&
            s.y !== null &&
            s.x >= minX! &&
            s.x <= maxX! &&
            s.y >= minY! &&
            s.y <= maxY!,
        )
        .map((s) => ({ ...s }));
    }
    case '/reference/station-routes': {
      const id = q.get('stationId');
      if (!id) return null;
      return ref.routes
        .filter((r) => r.stations.some((s) => s.stationId === id))
        .map((r) => ({ routeId: r.routeId, routeName: r.routeName }));
    }
    case '/reference/route': {
      const r = ref.routes.find((x) => x.routeId === q.get('routeId'));
      if (!r) return [];
      const { stations: _s, ...info } = r;
      return [info];
    }
    case '/reference/route-stations': {
      const r = ref.routes.find((x) => x.routeId === q.get('routeId'));
      if (!r) return [];
      return r.stations.map((s, i) => ({
        stationSeq: i + 1,
        ...byId.get(s.stationId)!,
        turnYn: s.turnYn,
      }));
    }
    case '/reference/route-line': {
      const r = ref.routes.find((x) => x.routeId === q.get('routeId'));
      if (!r) return [];
      const pts = r.stations
        .map((s) => byId.get(s.stationId)!)
        .filter((s) => s.x !== null && s.y !== null) as { x: number; y: number }[];
      const out: { x: number; y: number }[] = [];
      pts.forEach((p, i) => {
        if (i > 0) out.push({ x: (pts[i - 1]!.x + p.x) / 2, y: (pts[i - 1]!.y + p.y) / 2 });
        out.push(p);
      });
      return out.map((p, i) => ({ lineSeq: i + 1, x: p.x, y: p.y }));
    }
    default:
      return null;
  }
}

const port = Number(process.env.MOCK_PORT ?? 8091);

const calls = new Map<string, number>();

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://mock.local');
  const send = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && url.pathname === '/healthz')
    return send(200, { status: 'ok', mock: 'gbis' });
  const scen = /^\/scenario\/([a-z_]+)(\/reference\/.*)$/.exec(url.pathname);
  const refPath = scen ? scen[2]! : url.pathname;
  if (req.method === 'GET' && refPath.startsWith('/reference/')) {
    const ref = referenceScenario(scen ? scen[1]! : 'normal');
    if (ref === 'error') return send(500, { error: 'mock upstream error' });
    const rows = ref === 'empty' ? [] : reference(refPath, url.searchParams, ref);
    if (rows === null) return send(400, { error: 'bad request' });
    const out = envelope(rows, url.searchParams.get('format'));
    res.writeHead(200, { 'content-type': out.type });
    return res.end(out.body);
  }
  if (req.method === 'GET' && url.pathname === '/busarrival') {
    const stationId = url.searchParams.get('stationId');
    const routeId = url.searchParams.get('routeId');
    if (!stationId || !routeId) return send(400, { error: 'stationId and routeId required' });
    const key = `${stationId}|${routeId}`;
    const n = calls.get(key) ?? 0;
    calls.set(key, n + 1);
    const scenario = arrivalScenarioOf(stationId);
    const out = arrivalResponse(scenario, n, routeId, new Date());
    if (scenario === 'delay') {
      setTimeout(() => send(out.status, out.body), 4_000);
      return;
    }
    return send(out.status, out.body);
  }
  if (req.method === 'GET' && url.pathname === '/arrivals') {
    const stationId = url.searchParams.get('stationId');
    if (!stationId) return send(400, { error: 'stationId required' });
    return send(200, { ...arrivalsNormal, stationId });
  }
  return send(404, { error: 'not found' });
});

server.listen(port, '0.0.0.0', () => console.log(`gbis-mock listening on :${port}`));
process.once('SIGTERM', () => server.close(() => process.exit(0)));
