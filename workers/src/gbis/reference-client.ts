export interface RefStation {
  station_id: string;
  name: string;
  mobile_no: string | null;
  lng: number | null;
  lat: number | null;
}

export interface RefRouteStation {
  seq: number;
  station: RefStation;
  turn_point: boolean;
}

export interface RefRoute {
  route_id: string;
  route_no: string;
  route_type: string;
  start_station_id: string | null;
  end_station_id: string | null;
}

export interface Bbox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ReferenceSource {
  readonly mode: 'mock' | 'real';
  stationsInArea(b: Bbox): Promise<RefStation[]>;
  routesThroughStation(stationId: string): Promise<string[]>;
  route(routeId: string): Promise<RefRoute | null>;
  routeStations(routeId: string): Promise<RefRouteStation[]>;
  routeLine(routeId: string): Promise<[number, number][]>;
}

export function toLine(rows: Row[]): [number, number][] {
  return rows
    .map((r) => ({ seq: num(r.lineSeq) ?? 0, x: num(r.x), y: num(r.y) }))
    .filter((p): p is { seq: number; x: number; y: number } => p.x !== null && p.y !== null)
    .filter((p) => Math.abs(p.x) <= 180 && Math.abs(p.y) <= 90)
    .sort((a, b) => a.seq - b.seq)
    .map((p) => [p.x, p.y]);
}

export class GbisUpstreamError extends Error {
  readonly code: 'http' | 'timeout' | 'result_code' | 'parse';
  constructor(code: 'http' | 'timeout' | 'result_code' | 'parse', detail = '') {
    super(`gbis upstream ${code}${detail ? ` ${detail}` : ''}`);
    this.name = 'GbisUpstreamError';
    this.code = code;
  }
}

type Row = Record<string, string | null>;

export function parseXmlItems(xml: string): { resultCode: string | null; items: Row[] } {
  const unescape = (v: string) =>
    v
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const code = /<resultCode>([^<]*)<\/resultCode>/.exec(xml)?.[1] ?? null;
  const items: Row[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const row: Row = {};
    for (const f of m[1]!.matchAll(/<([A-Za-z][A-Za-z0-9_]*)(?:\s*\/>|>([\s\S]*?)<\/\1>)/g)) {
      row[f[1]!] = f[2] === undefined ? null : unescape(f[2]);
    }
    items.push(row);
  }
  return { resultCode: code, items };
}

function parseJsonItems(body: unknown): { resultCode: string | null; items: Row[] } {
  const r = (
    body as { response?: { msgHeader?: { resultCode?: unknown }; msgBody?: { items?: unknown } } }
  )?.response;
  if (!r) throw new GbisUpstreamError('parse');
  const raw = r.msgBody?.items;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const items = list.map((o) =>
    Object.fromEntries(
      Object.entries(o as Record<string, unknown>).map(([k, v]) => [
        k,
        v === null || v === undefined ? null : String(v),
      ]),
    ),
  );
  return {
    resultCode: r.msgHeader?.resultCode === undefined ? null : String(r.msgHeader.resultCode),
    items,
  };
}

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function toStation(r: Row): RefStation {
  const id = r.stationId;
  if (!id) throw new GbisUpstreamError('parse', 'stationId');
  const lng = num(r.x);
  const lat = num(r.y);
  const valid = lng !== null && lat !== null && lng >= 124 && lng <= 132 && lat >= 33 && lat <= 39;
  return {
    station_id: id,
    name: r.stationName ?? id,
    mobile_no: r.mobileNo || null,
    lng: valid ? lng : null,
    lat: valid ? lat : null,
  };
}

export interface ReferenceClientOptions {
  baseUrl: string;
  serviceKey?: string | null;
  format?: 'json' | 'xml';
  timeoutMs?: number;
  fetch?: typeof fetch;
  gridStepM?: number;
  retryDelayMs?: number;
}

function normalizeServiceKey(key: string): string {
  if (!key.includes('%')) return key;
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

const str = (v: unknown): string | null =>
  v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim();

function liveRows(body: unknown, listKey: string): { resultCode: string | null; items: Row[] } {
  const r = (
    body as {
      response?: { msgHeader?: { resultCode?: unknown }; msgBody?: Record<string, unknown> };
    }
  )?.response;
  if (!r?.msgHeader) throw new GbisUpstreamError('parse');
  const raw = r.msgBody?.[listKey];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const items = list
    .filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null)
    .map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, str(v)])));
  return { resultCode: str(r.msgHeader.resultCode), items };
}

const M_PER_DEG_LAT = 111_320;

export function gridPoints(b: Bbox, stepM: number): { x: number; y: number }[] {
  const midLat = (b.minY + b.maxY) / 2;
  const dLat = stepM / M_PER_DEG_LAT;
  const dLng = stepM / (M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180));
  const nx = Math.max(1, Math.ceil((b.maxX - b.minX) / dLng));
  const ny = Math.max(1, Math.ceil((b.maxY - b.minY) / dLat));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++)
      pts.push({
        x: Number((b.minX + ((b.maxX - b.minX) * i) / nx).toFixed(7)),
        y: Number((b.minY + ((b.maxY - b.minY) * j) / ny).toFixed(7)),
      });
  return pts;
}

export function createLiveReferenceClient(
  opts: ReferenceClientOptions & { serviceKey: string },
): ReferenceSource & { calls(): number } {
  const base = opts.baseUrl.replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const stepM = opts.gridStepM ?? 400;
  const retryDelayMs = opts.retryDelayMs ?? 1_000;
  const serviceKey = normalizeServiceKey(opts.serviceKey);
  let calls = 0;

  async function get(
    path: string,
    params: Record<string, string>,
    listKey: string,
  ): Promise<Row[]> {
    const q = new URLSearchParams({ serviceKey, ...params, format: 'json' });
    let text: string;
    let status: number;
    for (let attempt = 0; ; attempt++) {
      calls++;
      try {
        const res = await f(`${base}${path}?${q}`, { signal: AbortSignal.timeout(timeoutMs) });
        status = res.status;
        text = await res.text();
        if (status >= 500 && attempt < 2) {
          await new Promise((r) => setTimeout(r, retryDelayMs));
          continue;
        }
        break;
      } catch (e) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, retryDelayMs));
          continue;
        }
        throw new GbisUpstreamError((e as Error).name === 'TimeoutError' ? 'timeout' : 'http');
      }
    }
    const reason = /returnReasonCode"?\s*[:>]\s*"?(\d+)/.exec(text)?.[1];
    if (reason) throw new GbisUpstreamError('result_code', `gateway ${reason}`);
    if (status < 200 || status >= 300) throw new GbisUpstreamError('http', String(status));
    let parsed: { resultCode: string | null; items: Row[] };
    try {
      parsed = liveRows(JSON.parse(text), listKey);
    } catch (e) {
      if (e instanceof GbisUpstreamError) throw e;
      throw new GbisUpstreamError('parse');
    }
    if (parsed.resultCode === '4') return [];
    if (parsed.resultCode !== '0')
      throw new GbisUpstreamError('result_code', parsed.resultCode ?? '');
    return parsed.items;
  }

  return {
    mode: 'real',
    calls: () => calls,
    async stationsInArea(b) {
      const byId = new Map<string, RefStation>();
      for (const p of gridPoints(b, stepM)) {
        const rows = await get(
          '/busstationservice/v2/getBusStationAroundListv2',
          { x: String(p.x), y: String(p.y) },
          'busStationAroundList',
        );
        for (const r of rows) {
          const s = toStation(r);
          if (s.lng === null || s.lat === null) continue;
          if (s.lng < b.minX || s.lng > b.maxX || s.lat < b.minY || s.lat > b.maxY) continue;
          byId.set(s.station_id, s);
        }
      }
      return [...byId.values()];
    },
    async routesThroughStation(stationId) {
      const rows = await get(
        '/busstationservice/v2/getBusStationViaRouteListv2',
        { stationId },
        'busRouteList',
      );
      return [...new Set(rows.map((r) => r.routeId).filter((x): x is string => Boolean(x)))];
    },
    async route(routeId) {
      const [r] = await get(
        '/busrouteservice/v2/getBusRouteInfoItemv2',
        { routeId },
        'busRouteInfoItem',
      );
      if (!r) return null;
      return {
        route_id: r.routeId ?? routeId,
        route_no: r.routeName ?? routeId,
        route_type: r.routeTypeName ?? '',
        start_station_id: r.startStationId || null,
        end_station_id: r.endStationId || null,
      };
    },
    async routeStations(routeId) {
      const rows = await get(
        '/busrouteservice/v2/getBusRouteStationListv2',
        { routeId },
        'busRouteStationList',
      );
      return rows
        .map((r) => ({
          seq: num(r.stationSeq) ?? 0,
          station: toStation(r),
          turn_point: r.turnYn === 'Y',
        }))
        .sort((a, b) => a.seq - b.seq);
    },
    async routeLine(routeId) {
      return toLine(
        await get('/busrouteservice/v2/getBusRouteLineListv2', { routeId }, 'busRouteLineList'),
      );
    },
  };
}

export function createReferenceClient(opts: ReferenceClientOptions): ReferenceSource {
  if (opts.serviceKey) return createLiveReferenceClient({ ...opts, serviceKey: opts.serviceKey });
  const base = opts.baseUrl.replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 5_000;

  async function get(path: string, params: Record<string, string>): Promise<Row[]> {
    const q = new URLSearchParams(params);
    if (opts.format === 'xml') q.set('format', 'xml');
    let res: Response;
    try {
      res = await f(`${base}${path}?${q}`, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new GbisUpstreamError((e as Error).name === 'TimeoutError' ? 'timeout' : 'http');
    }
    if (!res.ok) throw new GbisUpstreamError('http', String(res.status));
    const text = await res.text();
    let parsed: { resultCode: string | null; items: Row[] };
    try {
      parsed = text.trimStart().startsWith('<')
        ? parseXmlItems(text)
        : parseJsonItems(JSON.parse(text));
    } catch (e) {
      if (e instanceof GbisUpstreamError) throw e;
      throw new GbisUpstreamError('parse');
    }
    if (parsed.resultCode !== null && parsed.resultCode !== '0') {
      throw new GbisUpstreamError('result_code', parsed.resultCode);
    }
    return parsed.items;
  }

  return {
    mode: 'mock',
    async stationsInArea(b) {
      const rows = await get('/reference/stations', {
        minX: String(b.minX),
        minY: String(b.minY),
        maxX: String(b.maxX),
        maxY: String(b.maxY),
      });
      return rows.map(toStation);
    },
    async routesThroughStation(stationId) {
      const rows = await get('/reference/station-routes', { stationId });
      return rows.map((r) => r.routeId).filter((x): x is string => Boolean(x));
    },
    async route(routeId) {
      const [r] = await get('/reference/route', { routeId });
      if (!r) return null;
      return {
        route_id: r.routeId ?? routeId,
        route_no: r.routeName ?? routeId,
        route_type: r.routeTypeName ?? '',
        start_station_id: r.startStationId || null,
        end_station_id: r.endStationId || null,
      };
    },
    async routeStations(routeId) {
      const rows = await get('/reference/route-stations', { routeId });
      return rows
        .map((r) => ({
          seq: num(r.stationSeq) ?? 0,
          station: toStation(r),
          turn_point: r.turnYn === 'Y',
        }))
        .sort((a, b) => a.seq - b.seq);
    },
    async routeLine(routeId) {
      return toLine(await get('/reference/route-line', { routeId }));
    },
  };
}
