import type {
  SubwayArrivalGroup,
  SubwayArrivalsRequest,
  SubwayArrivalsResponse,
} from '@modu/contracts';

const ENDPOINT = 'http://swopenapi.seoul.go.kr/api/subway';
const SOURCE_MAX_AGE_MS = 180_000;
const CACHE_TTL_MS = 20_000;
const CACHE_MAX = 128;

const LINE_IDS: Readonly<Record<string, string>> = {
  '1001': '1호선',
  '1002': '2호선',
  '1003': '3호선',
  '1004': '4호선',
  '1005': '5호선',
  '1006': '6호선',
  '1007': '7호선',
  '1008': '8호선',
  '1009': '9호선',
  '1032': 'GTX-A',
  '1061': '중앙선',
  '1063': '경의중앙선',
  '1065': '공항철도',
  '1067': '경춘선',
  '1075': '수인분당선',
  '1077': '신분당선',
  '1081': '경강선',
  '1092': '우이신설선',
  '1093': '서해선',
};

const UNSUPPORTED: SubwayArrivalsResponse = {
  status: 'unavailable',
  groups: [],
  poll_after_s: null,
};
const FAILED: SubwayArrivalsResponse = { status: 'error', groups: [], poll_after_s: 90 };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const compact = (value: string) => value.normalize('NFKC').replace(/\s+/g, '');
const stationName = (name: string) =>
  compact(name)
    .replace(/\([^()]*\)$/, '')
    .replace(/역$/, '');
const stationLine = (line: string) => compact(line).replace(/^수도권(?:전철)?/, '');
const DIRECTIONS = ['상행', '하행', '내선', '외선'] as const;

function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value))
    return value as Record<string, unknown>;
  return undefined;
}

function parseDirection(value: unknown): SubwayArrivalGroup['direction'] | undefined {
  if (value === '상행' || value === '하행' || value === '내선' || value === '외선') return value;
  return undefined;
}

function sourceTime(value: unknown): number {
  const time = text(value);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(time)
    ? Date.parse(`${time.replace(' ', 'T')}+09:00`)
    : NaN;
}

type Train = SubwayArrivalGroup['trains'][number];
type Observation = { train: Train; toward: string; observed: number; order: number };

function buildArrivals(
  rows: readonly unknown[],
  station: string,
  lines: readonly string[],
  now: number,
): SubwayArrivalsResponse {
  const byDirection = new Map<string, Map<string, Observation>>();
  for (const row of rows) {
    const data = object(row);
    if (!data || stationName(text(data.statnNm)) !== station) continue;
    const line = LINE_IDS[text(data.subwayId)];
    const direction = parseDirection(data.updnLine);
    if (!line || !lines.includes(line) || !direction) continue;

    const observed = sourceTime(data.recptnDt);
    if (!Number.isFinite(observed) || now - observed > SOURCE_MAX_AGE_MS || observed > now + 15_000)
      continue;
    const arrivalCode = text(data.arvlCd);
    if (arrivalCode === '2') continue; // This train already left the requested station.
    const seconds = Number(text(data.barvlDt));
    const target = text(data.trainLineNm);
    const destination = text(data.bstatnNm);
    const orderKey = text(data.ordkey);
    const id = text(data.btrainNo) || orderKey;
    if (!id || !destination) continue;
    const arrivesAt = Number.isFinite(seconds) && seconds > 0 ? observed + seconds * 1_000 : null;
    if (arrivesAt !== null && (arrivesAt < now - 15_000 || seconds > 7_200)) continue;
    const detail = text(data.arvlMsg2);
    if (arrivesAt === null && !detail) continue;

    const groupId = `${line}:${direction}`;
    const group = byDirection.get(groupId) ?? new Map<string, Observation>();
    byDirection.set(groupId, group);
    if ((group.get(id)?.observed ?? 0) >= observed) continue;
    group.set(id, {
      toward: target.split(' - ')[1]?.split('방면')[0]?.trim() ?? '',
      observed,
      order: Number(/^\d(\d)/.exec(orderKey)?.[1] ?? 10),
      train: {
        id,
        destination,
        express: text(data.btrainSttus) === '급행' || target.includes('(급행)'),
        arrives_at: arrivesAt === null ? null : new Date(arrivesAt).toISOString(),
        detail: detail || null,
      },
    });
  }

  const groups = lines.flatMap((line) => {
    const reported = DIRECTIONS.filter((direction) => byDirection.has(`${line}:${direction}`));
    const loop = reported.length
      ? reported.some((direction) => direction === '내선' || direction === '외선')
      : line === '2호선';
    const directions = new Set([...DIRECTIONS.slice(loop ? 2 : 0, loop ? 4 : 2), ...reported]);
    return [...directions].map((direction) => {
      const items = [...(byDirection.get(`${line}:${direction}`)?.values() ?? [])]
        .sort((a, b) => a.order - b.order)
        .slice(0, 3);
      const toward = items[0]?.toward;
      return {
        line,
        direction,
        toward: toward && items.every((item) => item.toward === toward) ? toward : null,
        trains: items.map((item) => item.train),
      };
    });
  });
  return {
    status: groups.some(({ trains }) => trains.length > 0) ? 'live' : 'none',
    groups,
    poll_after_s: 45,
  };
}

export function createSubwayArrivalsSource(options: {
  apiKey?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const apiKey = options.apiKey?.trim();
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; data: Promise<readonly unknown[] | null> }>();

  async function load(station: string): Promise<readonly unknown[] | null> {
    const url = `${ENDPOINT}/${encodeURIComponent(apiKey ?? '')}/json/realtimeStationArrival/0/60/${encodeURIComponent(station)}`;
    const response = await request(url, { signal: AbortSignal.timeout(4_000), redirect: 'error' });
    if (!response.ok) return null;
    const data = object(await response.json());
    const code = object(data?.errorMessage)?.code ?? object(data?.RESULT)?.CODE;
    if (code === 'INFO-200') return [];
    if (code === 'INFO-000' && Array.isArray(data?.realtimeArrivalList))
      return data.realtimeArrivalList;
    return null;
  }

  return async (input: SubwayArrivalsRequest): Promise<SubwayArrivalsResponse> => {
    if (!apiKey) return { ...UNSUPPORTED, status: 'unconfigured' };
    const station = stationName(input.station);
    const supportedLines = Object.values(LINE_IDS);
    const lines = [...new Set(input.lines.map(stationLine))].filter((line) =>
      supportedLines.includes(line),
    );
    if (!station || !lines.length) return UNSUPPORTED;

    const at = now();
    let cached = cache.get(station);
    if (!cached || cached.expires <= at) {
      cached = { expires: at + CACHE_TTL_MS, data: load(station).catch(() => null) };
      cache.delete(station);
      cache.set(station, cached);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    const rows = await cached.data;
    return rows ? buildArrivals(rows, station, lines, now()) : FAILED;
  };
}
