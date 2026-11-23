export const arrivalsNormal = {
  mock: true,
  schema: 'UNVERIFIED_UNTIL_TASK-003',
  scenario: 'normal_approach',
  items: [
    {
      routeId: 'MOCK-ROUTE-1',
      routeName: '모의 11',
      predictTimeMin: 6,
      remainingStops: 5,
      lowFloor: true,
      plateNo: 'MOCK-0001',
    },
  ],
} as const;

export interface MockStation {
  stationId: string;
  stationName: string;
  mobileNo: string | null;
  x: number | null;
  y: number | null;
}
export interface MockRoute {
  routeId: string;
  routeName: string;
  routeTypeName: string;
  startStationId: string;
  endStationId: string;
  stations: { stationId: string; turnYn: 'Y' | 'N' }[];
}
export interface MockReference {
  stations: MockStation[];
  routes: MockRoute[];
}

const S = (id: number, x: number | null, y: number | null): MockStation => ({
  stationId: `MOCK-ST-${id}`,
  stationName: `모의 정류소 ${id}`,
  mobileNo: `0${id}00${id}`,
  x,
  y,
});
const stop = (id: number, turn = false) => ({
  stationId: `MOCK-ST-${id}`,
  turnYn: turn ? ('Y' as const) : ('N' as const),
});

export function referenceScenario(name: string): MockReference | 'error' | 'empty' {
  if (name === 'error') return 'error';
  if (name === 'empty') return 'empty';
  const stations = [
    S(1, 127.025, 37.26),
    S(2, 127.028, 37.262),
    S(3, 127.031, 37.264),
    S(4, 127.034, 37.266),
    S(5, 127.037, 37.268),
    S(6, 127.05, 37.28),
    name === 'missing_coord' ? S(7, null, null) : S(7, 127.0325, 37.2625),
  ];
  const r11 = [
    stop(1),
    stop(2),
    stop(3),
    stop(4),
    stop(5),
    stop(6, true),
    stop(5),
    stop(3),
    stop(1),
  ];
  const routes: MockRoute[] = [
    {
      routeId: 'MOCK-RT-11',
      routeName: '모의 11',
      routeTypeName: '일반형시내버스',
      startStationId: 'MOCK-ST-1',
      endStationId: 'MOCK-ST-6',
      stations: name === 'stop_removed' ? r11.filter((s, i) => !(i === 3)) : r11,
    },
    {
      routeId: 'MOCK-RT-22',
      routeName: '모의 22',
      routeTypeName: '마을버스',
      startStationId: 'MOCK-ST-2',
      endStationId: 'MOCK-ST-4',
      stations: [stop(2), stop(3), stop(7), stop(4, true)],
    },
  ];
  return { stations, routes };
}

export type ArrivalScenario =
  | 'normal'
  | 'regress'
  | 'freeze'
  | 'oldsrc'
  | 'fresh'
  | 'delay'
  | 'outage'
  | 'flaky'
  | 'keyerr'
  | 'quota'
  | 'nolow'
  | 'noservice';

export function arrivalScenarioOf(stationId: string): ArrivalScenario {
  const m = /^MOCK-ARR-([a-z]+)-/.exec(stationId);
  const s = (m?.[1] ?? 'normal') as ArrivalScenario;
  return [
    'normal',
    'regress',
    'freeze',
    'oldsrc',
    'fresh',
    'delay',
    'outage',
    'flaky',
    'keyerr',
    'quota',
    'nolow',
    'noservice',
  ].includes(s)
    ? s
    : 'normal';
}

export function arrivalResponse(
  scenario: ArrivalScenario,
  n: number,
  routeId: string,
  now: Date,
): { status: number; body: unknown } {
  const env = (code: string, items: unknown[], queryTime: string | null = null) => ({
    status: 200,
    body: { response: { msgHeader: { resultCode: code, queryTime }, msgBody: { items } } },
  });
  if (scenario === 'outage' || (scenario === 'flaky' && n > 0))
    return { status: 500, body: { error: 'mock outage' } };
  if (scenario === 'keyerr') return env('30', []);
  if (scenario === 'quota') return env('22', []);
  if (scenario === 'noservice') return env('4', []);
  let p = Math.max(1, 8 - n);
  let r = Math.max(1, 5 - Math.floor(n / 2));
  if (scenario === 'regress') {
    const seq: [number, number][] = [
      [6, 4],
      [5, 4],
      [7, 5],
      [6, 4],
    ];
    [p, r] = seq[Math.min(n, 3)]!;
  }
  if (scenario === 'freeze') [p, r] = [6, 3];
  const item: Record<string, unknown> = {
    routeId,
    staOrder: 12,
    plateNo1: 'MOCK-1001',
    predictTime1: p,
    locationNo1: r,
    lowPlate1: scenario === 'nolow' ? '' : '1',
    plateNo2: 'MOCK-1002',
    predictTime2: p + 12,
    locationNo2: r + 6,
    lowPlate2: scenario === 'nolow' ? '' : '0',
  };
  const queryTime =
    scenario === 'oldsrc'
      ? '2026-01-01T00:00:00Z'
      : scenario === 'fresh'
        ? now.toISOString()
        : null;
  return env('0', [item], queryTime);
}
