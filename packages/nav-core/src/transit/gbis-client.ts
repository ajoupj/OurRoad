import type { TransitStationArrival } from '@modu/contracts';
import {
  ArrivalFetchError,
  dataPortalUrl,
  GBIS_API_BASE_URL,
  normalizeServiceKey,
  parseDataPortalJson,
  withProviderTimeout,
} from './provider-http.ts';
import type { ArrivalObs, FailKind } from './stability.ts';

export interface ArrivalFetchResult {
  arrivals: ArrivalObs[];
  sourceTime: Date | null;
  noService: boolean;
}

export interface ArrivalSource {
  readonly mode: 'mock' | 'live';
  fetch(
    q: { stationId: string; routeId: string; staOrder?: number },
    beforeCall: () => Promise<void>,
  ): Promise<ArrivalFetchResult>;
  fetchStation?(
    stationId: string,
    beforeCall: () => Promise<void>,
  ): Promise<TransitStationArrival[]>;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const lowFloor = (v: unknown): boolean | null => {
  if (v === '1' || v === 1 || v === true) return true;
  if (v === '0' || v === 0 || v === false) return false;
  return null;
};

function toArrivals(item: Record<string, unknown>): ArrivalObs[] {
  const arrivals: ArrivalObs[] = [];
  for (const n of [1, 2]) {
    const predict = validEstimate(item[`predictTime${n}`]);
    const remaining = validEstimate(item[`locationNo${n}`]);
    if (predict === null && remaining === null) continue;
    const plate = item[`plateNo${n}`];
    arrivals.push({
      order: n,
      plate_no: typeof plate === 'string' && plate.trim() ? plate.trim() : null,
      predict_min: predict,
      remaining_stops: remaining,
      low_floor: lowFloor(item[`lowPlate${n}`]),
    });
  }
  return arrivals;
}

async function getWithRetry(
  f: typeof fetch,
  url: string,
  timeoutMs: number,
  beforeCall: () => Promise<void>,
  mode: ArrivalSource['mode'],
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await beforeCall();
    try {
      const res = await withProviderTimeout(timeoutMs, (signal) => f(url, { signal }));
      if (res.status >= 500 && attempt === 0) continue;
      return res;
    } catch (e) {
      const kind: FailKind = (e as Error).name === 'TimeoutError' ? 'timeout' : 'http';
      if (attempt === 0 && (kind === 'timeout' || mode === 'live')) continue;
      throw new ArrivalFetchError(kind);
    }
  }
}

function validEstimate(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = num(value);
  return n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function vehicleEta(item: Record<string, unknown>, order: number) {
  const seconds = validEstimate(item[`predictTimeSec${order}`]);
  const minutes = validEstimate(item[`predictTime${order}`]);
  // Prefer the minutes estimate when a zero-second field contradicts it.
  if (seconds !== null && (seconds > 0 || minutes === null || minutes === 0))
    return { seconds, precision: 'seconds' as const };
  const converted = minutes === null ? null : minutes * 60;
  return converted !== null && Number.isSafeInteger(converted)
    ? { seconds: converted, precision: 'minutes' as const }
    : null;
}

const label = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() || null : null;

export function createGbisArrivalSource(opts: {
  serviceKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): ArrivalSource {
  const base = (opts.baseUrl ?? GBIS_API_BASE_URL).replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const serviceKey = normalizeServiceKey(opts.serviceKey);
  async function rows(
    stationId: string,
    beforeCall: () => Promise<void>,
    query?: { routeId: string; staOrder: number },
  ) {
    const op = query ? 'getBusArrivalItemv2' : 'getBusArrivalListv2';
    const res = await getWithRetry(
      f,
      dataPortalUrl(`${base}/busarrivalservice/v2/${op}`, serviceKey, {
        stationId,
        format: 'json',
        ...(query ? { routeId: query.routeId, staOrder: String(query.staOrder) } : {}),
      }),
      timeoutMs,
      beforeCall,
      'live',
    );
    const text = await res.text().catch(() => '');
    const body = parseDataPortalJson(res, text, 'gbis') as {
      response?: {
        msgHeader?: { resultCode?: unknown };
        msgBody?: { busArrivalItem?: unknown; busArrivalList?: unknown };
      };
    } | null;
    const head = body?.response?.msgHeader;
    if (!head) throw new ArrivalFetchError('parse');
    const code = String(head.resultCode ?? '');
    if (code === '4') return { items: [], malformed: false };
    if (code !== '0') throw new ArrivalFetchError('http');
    const msgBody = body?.response?.msgBody ?? {};
    const raw = [msgBody.busArrivalItem, msgBody.busArrivalList].flatMap((value) =>
      Array.isArray(value) ? value : value === null || value === undefined ? [] : [value],
    );
    const items = raw.filter(
      (value): value is Record<string, unknown> =>
        typeof value === 'object' && value !== null && !Array.isArray(value),
    );
    return { items, malformed: items.length !== raw.length };
  }

  return {
    mode: 'live',
    async fetch(q, beforeCall) {
      const { items } = await rows(
        q.stationId,
        beforeCall,
        q.staOrder === undefined ? undefined : { routeId: q.routeId, staOrder: q.staOrder },
      );
      const item = items.find((x) => {
        const station = label(x.stationId);
        const seq = num(x.staOrder);
        return (
          String(x.routeId) === q.routeId &&
          (station === null || station === q.stationId) &&
          (q.staOrder === undefined || seq === null || seq === q.staOrder)
        );
      });
      if (!item || String(item.flag ?? '').toUpperCase() === 'STOP') {
        return { arrivals: [], sourceTime: null, noService: true };
      }
      const arrivals = toArrivals(item);
      return { arrivals, sourceTime: null, noService: arrivals.length === 0 };
    },
    async fetchStation(stationId, beforeCall) {
      const board = await rows(stationId, beforeCall);
      const arrivals = new Map<string, TransitStationArrival>();
      let invalidPrediction = board.malformed;
      for (const item of board.items) {
        if (
          String(item.flag ?? '')
            .trim()
            .toUpperCase() === 'STOP'
        )
          continue;
        const routeId = label(item.routeId);
        const routeNo = label(item.routeName);
        const itemStation = label(item.stationId);
        const direction = label(item.routeDestName);
        const seq = validEstimate(item.staOrder);
        const vehicles = [1, 2].flatMap((order) => {
          const eta = vehicleEta(item, order);
          return eta === null ? [] : [{ ...eta, lowFloor: lowFloor(item[`lowPlate${order}`]) }];
        });
        vehicles.sort((a, b) => a.seconds - b.seconds);
        const first = vehicles[0];
        if (
          !routeId ||
          !/^[A-Za-z0-9_-]{1,40}$/.test(routeId) ||
          !routeNo ||
          (itemStation && itemStation !== stationId)
        ) {
          invalidPrediction = true;
          continue;
        }
        if (!first) {
          invalidPrediction ||= [1, 2].some((order) =>
            [item[`predictTime${order}`], item[`predictTimeSec${order}`]].some(
              (value) =>
                value !== null &&
                value !== undefined &&
                (typeof value !== 'string' || value.trim() !== ''),
            ),
          );
          continue;
        }
        const key = JSON.stringify([routeId, seq && seq > 0 ? seq : direction]);
        const previous = arrivals.get(key);
        if (previous && previous.eta_seconds <= first.seconds) continue;
        const nextLowFloor = vehicles.find((vehicle) => vehicle.lowFloor === true);
        arrivals.set(key, {
          route_id: routeId,
          route_no: routeNo,
          direction,
          ...(seq && seq > 0 ? { stop_sequence: seq } : {}),
          eta_seconds: first.seconds,
          eta_precision: first.precision,
          low_floor: first.lowFloor,
          low_floor_eta_seconds: nextLowFloor?.seconds ?? null,
          ...(nextLowFloor ? { low_floor_eta_precision: nextLowFloor.precision } : {}),
        });
      }
      if (invalidPrediction && arrivals.size === 0) throw new ArrivalFetchError('parse');
      return [...arrivals.values()].sort(
        (a, b) => a.eta_seconds - b.eta_seconds || a.route_id.localeCompare(b.route_id),
      );
    },
  };
}

export function createMockArrivalSource(opts: {
  baseUrl: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): ArrivalSource {
  const base = opts.baseUrl.replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;

  return {
    mode: 'mock',
    async fetch(q, beforeCall) {
      const params = new URLSearchParams({ stationId: q.stationId, routeId: q.routeId });
      if (q.staOrder !== undefined) params.set('staOrder', String(q.staOrder));
      const url = `${base}/busarrival?${params}`;
      const res = await getWithRetry(f, url, timeoutMs, beforeCall, 'mock');
      if (!res.ok) throw new ArrivalFetchError('http');
      let body: {
        response?: {
          msgHeader?: { resultCode?: unknown; queryTime?: unknown };
          msgBody?: { items?: Record<string, unknown>[] };
        };
      };
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw new ArrivalFetchError('parse');
      }
      const head = body.response?.msgHeader;
      if (!head) throw new ArrivalFetchError('parse');
      const code = String(head.resultCode ?? '');
      if (code === '30') throw new ArrivalFetchError('key');
      if (code === '22') throw new ArrivalFetchError('quota');
      const sourceTime =
        typeof head.queryTime === 'string' && !Number.isNaN(Date.parse(head.queryTime))
          ? new Date(head.queryTime)
          : null;
      if (code === '4') return { arrivals: [], sourceTime, noService: true };
      if (code !== '0') throw new ArrivalFetchError('http');
      const item = body.response?.msgBody?.items?.find((x) => String(x.routeId) === q.routeId);
      if (!item) return { arrivals: [], sourceTime, noService: true };
      const arrivals = toArrivals(item);
      return { arrivals, sourceTime, noService: arrivals.length === 0 };
    },
  };
}
