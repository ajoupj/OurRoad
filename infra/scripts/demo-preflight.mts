import { fileURLToPath } from 'node:url';

export interface Check {
  id: string;
  ok: boolean;
  detail: string;
}

type Json = Record<string, unknown>;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const DEMO_POINTS = {
  ajou: { lat: 37.28295793156606, lng: 127.04355285631813 },
  starbucksMaesan: { lat: 37.267327455387054, lng: 127.0026606813271 },
  seoulStation: { lat: 37.55406888733184, lng: 126.97070335253385 },
  cityHall: { lat: 37.26358, lng: 127.02872 },
} as const;

const ENV_OK = (r: Json) => {
  const env = r.environment as Json | null;
  return env === null || env.note_key === 'env.reference_only';
};

export function judgeRealRoutes(res: Json): Check[] {
  const routes = (res.routes as Json[] | undefined) ?? [];
  return [
    {
      id: '실제 길 장면(초급): 아주대학교 → 스타벅스 수원매산점 경로가 나온다',
      ok: routes.length >= 1,
      detail: `경로 ${routes.length}개, 첫 경로 ${String(routes[0]?.distance_m ?? '-')}m, 이유 ${String(res.no_route_reason)}`,
    },
    {
      id: '실제 길 장면: 가상 보행망이 아니다(demo_network false)',
      ok: routes.length >= 1 && res.demo_network === false,
      detail: `demo_network ${String(res.demo_network)}`,
    },
    {
      id: '실제 길 장면: 경로마다 확인 비율이 있고 확인 전 구간을 드러낸다',
      ok:
        routes.length >= 1 &&
        routes.every(
          (r) =>
            typeof r.verified_ratio === 'number' &&
            (r.verified_ratio as number) < 1 ===
              ((r.unverified_spans as unknown[] | undefined) ?? []).length > 0,
        ),
      detail: routes
        .map((r) => `${String(r.rank)}:${Math.round((r.verified_ratio as number) * 100)}%`)
        .join(', '),
    },
    {
      id: '환경 정보는 참고로만(순위 반영 꺼짐 또는 참고 표시)',
      ok: routes.every(ENV_OK),
      detail: routes
        .map((r) => ((r.environment as Json | null)?.ranking_applied ? '순위 반영' : '표시만'))
        .join(', '),
    },
  ];
}

export function judgeAvoidStairs(res: Json): Check {
  const routes = (res.routes as Json[] | undefined) ?? [];
  return {
    id: '계단 회피 장면(초급): 경로마다 계단 조건 결과, 조건 밖이면 위반 위치까지',
    ok:
      routes.length >= 1 &&
      routes.every((r) => {
        const check = ((r.constraint_checks as Json[] | undefined) ?? []).find(
          (c) => c.constraint === 'AVOID_STAIRS',
        );
        const violations = (r.condition_violations as unknown[] | undefined) ?? [];
        return (
          check !== undefined &&
          (r.status === 'CONDITIONS_NOT_MET') === violations.length > 0 &&
          (check.result === 'VIOLATED') === violations.length > 0
        );
      }),
    detail: routes
      .map((r) => {
        const c = ((r.constraint_checks as Json[] | undefined) ?? []).find(
          (x) => x.constraint === 'AVOID_STAIRS',
        );
        return `${String(r.rank)}:${String(c?.result ?? '-')}`;
      })
      .join(', '),
  };
}

export function judgeNoRoute(res: Json, want: string): Check {
  const routes = (res.routes as unknown[] | undefined) ?? [];
  const ok =
    routes.length === 0 &&
    res.no_route_reason === want &&
    res.handoff === 'KAKAOMAP' &&
    (want !== 'ONLY_UNVERIFIED' || res.unverified_summary !== null);
  return {
    id: `안내 불가 장면(${want}): 경로 없이 이유·카카오맵 넘기기`,
    ok,
    detail: `routes ${routes.length}, reason ${String(res.no_route_reason)}, handoff ${String(res.handoff)}`,
  };
}

export function judgeLadder(res: Json): Check {
  const routes = (res.routes as unknown[] | undefined) ?? [];
  const fallback = (res.fallback as Json[] | undefined) ?? [];
  return {
    id: '고급 장면: 확인된 길이 없으면 자동으로 단계를 내려 찾는다(요청 고급 → 실제 단계·실패 이유)',
    ok:
      routes.length >= 1 &&
      res.requested_level === 'ADVANCED' &&
      res.level !== 'ADVANCED' &&
      fallback[0]?.level === 'ADVANCED',
    detail: `routes ${routes.length}, ${String(res.requested_level)} → ${String(res.level)}, fallback ${fallback.map((f) => `${String(f.level)}:${String(f.reason)}`).join(' ')}`,
  };
}

export function judgeSources(src: Json): Check[] {
  const sources = (src.sources as Json[]) ?? [];
  const processors = (src.processors as Json[]) ?? [];
  const satellite = (src.satellite as Json[]) ?? [];
  const uses = (s: Json) => (s.used_for as string[] | undefined) ?? [];
  return [
    {
      id: '데이터 출처: 실제 보행망(OSM)이 보행망 출처로 있다',
      ok: sources.some((s) => s.key === 'osm' && uses(s).includes('NETWORK')),
      detail: sources
        .filter((s) => uses(s).some((u) => u.startsWith('NETWORK')))
        .map((s) => `${String(s.key)}:${uses(s).join('|')}`)
        .join(', '),
    },
    {
      id: '데이터 출처: 가상 보행망·시험 출처가 없다(실제 데이터로만)',
      ok: !sources.some((s) => uses(s).includes('NETWORK_DEMO')),
      detail: `NETWORK_DEMO ${sources.filter((s) => uses(s).includes('NETWORK_DEMO')).length}`,
    },
    {
      id: '데이터 출처: 위성 자료 관측일이 있고 쓰임이 참고(ENV_*)',
      ok:
        satellite.length >= 1 &&
        sources
          .filter((s) => ['landsat_c2_l2', 'sentinel2_l2a'].includes(String(s.key)))
          .every((s) => uses(s).every((u) => u.startsWith('ENV_'))),
      detail: satellite.map((s) => `${String(s.collection)} ${String(s.observed_date)}`).join(', '),
    },
    {
      id: '사진 분류: 흐림 처리본만, 외부 AI 결정 전',
      ok: processors.some((p) => p.key === 'report_vision_ai' && p.input === 'BLURRED_PHOTO'),
      detail: processors.map((p) => `${String(p.key)}:${String(p.input)}`).join(', '),
    },
  ];
}

export function judgeFacilities(res: Json): Check {
  const items = (res.items as Json[] | undefined) ?? [];
  return {
    id: '주변 편의시설 장면(초급): 아주대학교 1km 안 공공데이터 시설이 나온다',
    ok: items.length >= 1,
    detail: `${items.length}곳`,
  };
}

export function judgeEnvMeta(meta: Json): Check {
  const layers = (meta.layers as Json[]) ?? [];
  return {
    id: '환경 지도: 실시간 아님·참고 고지 키',
    ok:
      layers.length === 2 &&
      layers.every((l) => l.realtime === false && l.note_key === 'env.reference_only'),
    detail: layers
      .map((l) => `${String(l.metric)}:${l.available ? '타일' : '타일 없음'}`)
      .join(', '),
  };
}

export async function runPreflight(api: string, web: string, f: Fetch = fetch): Promise<Check[]> {
  const get = async (url: string) =>
    (await f(url, { headers: { accept: 'application/json' } })).json() as Promise<Json>;
  const out: Check[] = [];
  const health = await f(`${api}/readyz`);
  out.push({ id: '시연 API 준비됨(readyz)', ok: health.ok, detail: `HTTP ${health.status}` });
  const page = await f(`${web}/`);
  out.push({ id: '시민 웹 첫 화면', ok: page.ok, detail: `HTTP ${page.status}` });
  out.push(...judgeSources(await get(`${api}/v1/meta/data-sources`)));
  out.push(judgeEnvMeta(await get(`${api}/v1/env-tiles/meta`)));
  const dev = await f(`${api}/v1/devices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'android', app_version: '0.1.0' }),
  });
  if (!dev.ok) {
    out.push({ id: '기기 토큰 발급', ok: false, detail: `HTTP ${dev.status}` });
    return out;
  }
  const token = ((await dev.json()) as { device_token: string }).device_token;
  const post = async (path: string, body: object) =>
    (
      await f(`${api}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Device ${token}` },
        body: JSON.stringify(body),
      })
    ).json() as Promise<Json>;
  const route = (
    origin: object,
    destination: object,
    constraints: readonly string[],
    level: 'BASIC' | 'ADVANCED',
  ) =>
    post('/v1/routes/walk', {
      origin,
      destination,
      constraints,
      preferences: ['HEAT_REFERENCE', 'PREFER_GREEN'],
      level,
    });
  const P = DEMO_POINTS;
  out.push(...judgeRealRoutes(await route(P.ajou, P.starbucksMaesan, [], 'BASIC')));
  out.push(judgeAvoidStairs(await route(P.ajou, P.starbucksMaesan, ['AVOID_STAIRS'], 'BASIC')));
  out.push(judgeLadder(await route(P.cityHall, P.starbucksMaesan, ['AVOID_STAIRS'], 'ADVANCED')));
  out.push(judgeNoRoute(await route(P.ajou, P.seoulStation, [], 'BASIC'), 'OUT_OF_SERVICE_AREA'));
  out.push(
    judgeFacilities(
      await post('/v1/facilities/nearby', {
        center: { type: 'Point', coordinates: [P.ajou.lng, P.ajou.lat] },
        radius_m: 1000,
        interests: ['DISABILITY_FACILITY', 'TOILET', 'COOLING_SHELTER'],
        constraints: [],
        level: 'BASIC',
      }),
    ),
  );
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const arg = (n: string, d: string) =>
    args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d;
  const checks = await runPreflight(
    arg('api', 'https://api.ourroad.life').replace(/\/$/, ''),
    arg('web', 'https://ourroad.life').replace(/\/$/, ''),
  );
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.detail}`);
  const passed = checks.filter((c) => c.ok).length;
  console.log(
    `DEMO-PREFLIGHT: ${passed === checks.length ? 'PASS' : 'FAIL'} (${passed}/${checks.length})`,
  );
  process.exitCode = passed === checks.length ? 0 : 1;
}
