import type {
  SubwayArrivalGroup,
  SubwayArrivalsRequest,
  SubwayArrivalsResponse,
} from '@modu/contracts';

const SOURCE_MAX_AGE_MS = 180_000;
const SOURCE_MAX_FUTURE_MS = 15_000;
const SHINBUNDANG_LINE_ID = '1077';
const SHINBUNDANG_STATUS_CLOCK_SKEW_MS = 600_000;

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
  [SHINBUNDANG_LINE_ID]: '신분당선',
  '1081': '경강선',
  '1092': '우이신설선',
  '1093': '서해선',
};

export const SUBWAY_ARRIVALS_UNAVAILABLE: SubwayArrivalsResponse = {
  status: 'unavailable',
  groups: [],
  poll_after_s: null,
};
export const SUBWAY_ARRIVALS_ERROR: SubwayArrivalsResponse = {
  status: 'error',
  groups: [],
  poll_after_s: 90,
};

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const compact = (value: string) => value.normalize('NFKC').replace(/\s+/g, '');
const stationName = (name: string) =>
  compact(name)
    .replace(/\([^()]*\)$/, '')
    .replace(/역$/, '');
const stationLine = (line: string) => compact(line).replace(/^수도권(?:전철)?/, '');
const DIRECTIONS = ['상행', '하행', '내선', '외선'] as const;
const SUPPORTED_LINES = new Set(Object.values(LINE_IDS));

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
type ArrivalObservation = { train: Train; toward: string; observed: number; order: number };
type Observation = ArrivalObservation | { train: null; observed: number };

export function groupSeoulSubwayArrivals(
  rows: readonly unknown[],
  station: string,
  lines: readonly string[],
  now: number,
): SubwayArrivalsResponse {
  const byDirection = new Map<string, Map<string, Observation>>();
  for (const row of rows) {
    const data = object(row);
    if (!data || stationName(text(data.statnNm)) !== station) continue;
    const lineId = text(data.subwayId);
    const line = LINE_IDS[lineId];
    const direction = parseDirection(data.updnLine);
    if (!line || !lines.includes(line) || !direction) continue;

    const observed = sourceTime(data.recptnDt);
    const delay = text(data.barvlDt);
    // Shinbundang can stamp text-only station updates ahead of the provider's HTTP clock.
    // Keep the reported position without deriving a countdown from the skewed timestamp.
    const futureLimit =
      lineId === SHINBUNDANG_LINE_ID && delay === '0'
        ? SHINBUNDANG_STATUS_CLOCK_SKEW_MS
        : SOURCE_MAX_FUTURE_MS;
    if (
      !Number.isFinite(observed) ||
      now - observed > SOURCE_MAX_AGE_MS ||
      observed > now + futureLimit
    )
      continue;
    const orderKey = text(data.ordkey);
    const id = text(data.btrainNo) || orderKey;
    if (!id) continue;

    const groupId = `${line}:${direction}`;
    const group = byDirection.get(groupId) ?? new Map<string, Observation>();
    const previous = group.get(id);
    const departed = text(data.arvlCd) === '2';
    if (previous && (previous.observed > observed || (!departed && previous.observed === observed)))
      continue;
    if (departed) {
      // A departure supersedes an older or simultaneous countdown for the same train.
      group.set(id, { observed, train: null });
      byDirection.set(groupId, group);
      continue;
    }

    const seconds = Number(delay);
    const target = text(data.trainLineNm);
    const destination = text(data.bstatnNm);
    if (!destination) continue;
    const arrivesAt = Number.isFinite(seconds) && seconds > 0 ? observed + seconds * 1_000 : null;
    if (arrivesAt !== null && (arrivesAt < now - 15_000 || seconds > 7_200)) continue;
    const detail = text(data.arvlMsg2);
    if (arrivesAt === null && !detail) continue;

    byDirection.set(groupId, group);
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
    const arrivals = new Map(
      DIRECTIONS.map((direction) => {
        const items = [...(byDirection.get(`${line}:${direction}`)?.values() ?? [])].filter(
          (item): item is ArrivalObservation => item.train !== null,
        );
        return [direction, items] as const;
      }),
    );
    const reported = DIRECTIONS.filter((direction) => arrivals.get(direction)?.length);
    const loop = reported.length
      ? reported.some((direction) => direction === '내선' || direction === '외선')
      : line === '2호선';
    const directions = new Set([...DIRECTIONS.slice(loop ? 2 : 0, loop ? 4 : 2), ...reported]);
    return [...directions].map((direction) => {
      const items = (arrivals.get(direction) ?? []).sort((a, b) => a.order - b.order).slice(0, 3);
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

export function seoulSubwayQuery(input: SubwayArrivalsRequest) {
  const station = stationName(input.station);
  const lines = [...new Set(input.lines.map(stationLine))].filter((line) =>
    SUPPORTED_LINES.has(line),
  );
  return station && lines.length ? { station, lines } : null;
}

export function seoulSubwayArrivalUrl(apiKey: string, station: string) {
  return `http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(apiKey)}/json/realtimeStationArrival/0/60/${encodeURIComponent(station)}`;
}

export function parseSeoulSubwayRows(value: unknown): readonly unknown[] | null {
  const data = object(value);
  const code = object(data?.errorMessage)?.code ?? object(data?.RESULT)?.CODE ?? data?.code;
  if (code === 'INFO-200') return [];
  if (code === 'INFO-000' && Array.isArray(data?.realtimeArrivalList))
    return data.realtimeArrivalList;
  return null;
}
