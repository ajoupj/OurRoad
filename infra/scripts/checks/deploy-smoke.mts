import { DEVICE_AUTH_SCHEME, DeviceToken } from '../../../packages/contracts/src/devices.ts';
import { PlaceSearchResponse } from '../../../packages/contracts/src/places.ts';
import { SubwayArrivalsResponse } from '../../../packages/contracts/src/stations.ts';
import {
  NearbyStopsResponse,
  TransitStationArrivalsResponse,
} from '../../../packages/contracts/src/transit.ts';
import { isGbisStationId } from '../../../packages/nav-core/src/transit/gbis-stops.ts';
import { isTagoStationId } from '../../../packages/nav-core/src/transit/tago.ts';
import { isMain } from '../shared/workspace.mjs';

export interface SmokeResult {
  name: string;
  ok: boolean;
  detail: string;
}

const TIMEOUT_MS = 15_000;
export const KAKAO_SDK_URL = 'https://dapi.kakao.com/v2/maps/sdk.js';

async function request(url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

const get = (url: string, headers: Record<string, string> = {}) => request(url, { headers });

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function check(name: string, run: () => Promise<[boolean, string]>): Promise<SmokeResult> {
  try {
    const [ok, detail] = await run();
    return { name, ok, detail };
  } catch (err) {
    return { name, ok: false, detail: err instanceof Error ? err.name : 'error' };
  }
}

const join = (base: string, path: string) => `${base.replace(/\/+$/, '')}${path}`;

const BUS_REGIONS = [
  {
    name: '수원역',
    center: { lat: 37.2663, lng: 127.0001 },
    stationId: '201000587',
    validId: isGbisStationId,
  },
  {
    name: '진주시청',
    center: { lat: 35.18019, lng: 128.10761 },
    stationId: 'TAGO-38030-JJB381235018',
    validId: isTagoStationId,
  },
];

function post(base: string, path: string, body: object, headers: Record<string, string> = {}) {
  return request(join(base, path), {
    method: 'POST',
    headers: { ...headers, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function smokeTransit(base: string): Promise<SmokeResult[]> {
  let deviceToken: string | undefined;
  const registered = await check('교통 점검용 기기 등록', async () => {
    const r = await post(base, '/v1/devices', { platform: 'android', app_version: '0.0.0' });
    const body = json(r.text) as { device_token?: unknown } | null;
    const parsed = DeviceToken.safeParse(body?.device_token);
    if (r.status === 201 && parsed.success) deviceToken = parsed.data;
    return [deviceToken !== undefined, `HTTP ${r.status}`];
  });
  if (!deviceToken) return [registered];

  const headers = { authorization: `${DEVICE_AUTH_SCHEME} ${deviceToken}` };
  const [place, bus, subway] = await Promise.all([
    check('수원역 장소 검색', async () => {
      const r = await post(base, '/v1/places/search', { q: '수원역', limit: 3 }, headers);
      const parsed = PlaceSearchResponse.safeParse(json(r.text));
      const count = parsed.data?.items.length ?? 0;
      return [r.status === 200 && count > 0, `HTTP ${r.status}, 결과 ${count}개`];
    }),
    Promise.all(
      BUS_REGIONS.map(async (region) => {
        let stationId = region.stationId;
        const nearby = await check(`${region.name} 주변 버스 정류장`, async () => {
          const r = await post(
            base,
            '/v1/transit/stops/nearby',
            { ...region.center, radius_m: 300 },
            headers,
          );
          const parsed = NearbyStopsResponse.safeParse(json(r.text));
          const stops = parsed.data?.items.filter(({ station_id }) => region.validId(station_id));
          stationId = stops?.[0]?.station_id ?? stationId;
          const count = stops?.length ?? 0;
          return [r.status === 200 && count > 0, `HTTP ${r.status}, 정류장 ${count}곳`];
        });
        const arrivals = await check(`${region.name} 버스 도착`, async () => {
          const path = `/v1/transit/stops/${encodeURIComponent(stationId)}/arrivals?vehicle_types=1`;
          const r = await get(join(base, path), headers);
          const data = TransitStationArrivalsResponse.safeParse(json(r.text)).data;
          return [
            r.status === 200 &&
              data?.station_id === stationId &&
              (data.status === 'live' || data.status === 'none'),
            `HTTP ${r.status}, ${data?.status ?? 'invalid'}, 버스 ${data?.items.length ?? 0}대`,
          ];
        });
        return [nearby, arrivals];
      }),
    ),
    Promise.all(
      ['1호선', '수인분당선'].map((line) =>
        check(`수원역 ${line} 열차 도착`, async () => {
          const r = await post(
            base,
            '/v1/stations/arrivals',
            { station: '수원', lines: [line] },
            headers,
          );
          const data = SubwayArrivalsResponse.safeParse(json(r.text)).data;
          const trains =
            data?.groups.reduce(
              (count, group) => count + (group.line === line ? group.trains.length : 0),
              0,
            ) ?? 0;
          return [
            r.status === 200 &&
              (data?.status === 'none' || (data?.status === 'live' && trains > 0)),
            `HTTP ${r.status}, ${data?.status ?? 'invalid'}, 열차 ${trains}대`,
          ];
        }),
      ),
    ),
  ]);
  return [registered, place, ...bus.flat(), ...subway];
}

export async function smokeApi(base: string): Promise<SmokeResult[]> {
  return Promise.all([
    check('API /healthz 200', async () => {
      const r = await get(join(base, '/healthz'));
      const body = json(r.text) as { status?: string } | null;
      return [r.status === 200 && body?.status === 'ok', `status ${r.status}`];
    }),
    check('API /readyz 200, 점검 모두 ok', async () => {
      const r = await get(join(base, '/readyz'));
      const body = json(r.text) as { checks?: Record<string, string> } | null;
      const checks = body?.checks ?? {};
      const bad = Object.entries(checks).filter(([, v]) => v !== 'ok');
      return [
        r.status === 200 && Object.keys(checks).length > 0 && bad.length === 0,
        `status ${r.status} checks ${JSON.stringify(checks)}`,
      ];
    }),
    check('API 요청 ID·nosniff 헤더', async () => {
      const r = await get(join(base, '/healthz'));
      const id = r.headers.get('x-request-id') ?? '';
      const nosniff = r.headers.get('x-content-type-options') === 'nosniff';
      return [
        /^req_[0-9A-HJKMNP-TV-Z]{26}$/.test(id) && nosniff,
        `x-request-id ${id ? 'req_…' : '없음'}, nosniff ${nosniff}`,
      ];
    }),
    check('API 없는 경로 → problem+json 404', async () => {
      const r = await get(join(base, '/no-such-path-smoke'));
      const type = r.headers.get('content-type') ?? '';
      return [
        r.status === 404 && type.startsWith('application/problem+json'),
        `status ${r.status}`,
      ];
    }),
    check('API 예약 작업 경로는 비밀 없이 404', async () => {
      const r = await get(join(base, '/internal/cron/daily'));
      return [r.status === 404, `status ${r.status}`];
    }),
  ]);
}

export async function smokeDashboard(base: string): Promise<SmokeResult[]> {
  const noindex = (r: { headers: Headers; text: string }) =>
    /noindex/i.test(r.headers.get('x-robots-tag') ?? '') ||
    /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(r.text);
  return Promise.all([
    check('대시보드 / → 로그인으로(첫 화면)', async () => {
      const r = await get(join(base, '/'));
      const to = r.headers.get('location') ?? '';
      return [
        [302, 303, 307, 308].includes(r.status) && /\/login$/.test(to),
        `status ${r.status} → ${to}`,
      ];
    }),
    check('대시보드 /map → 로그인으로(보호됨)', async () => {
      const r = await get(join(base, '/map'));
      const to = r.headers.get('location') ?? '';
      return [
        [302, 303, 307, 308].includes(r.status) && /\/login/.test(to),
        `status ${r.status} → ${to.replace(/\?.*$/, '')}`,
      ];
    }),
    check('대시보드 /login 200', async () => {
      const r = await get(join(base, '/login'));
      return [r.status === 200 && noindex(r), `status ${r.status}, noindex ${noindex(r)}`];
    }),
  ]);
}

export async function smokeWeb(
  base: string,
  api?: string,
  opts: { kakaoSdkUrl?: string } = {},
): Promise<SmokeResult[]> {
  const origin = new URL(base).origin;
  const checks = [
    check('시민 웹 / 200·nosniff·프레임 금지·HSTS', async () => {
      const r = await get(join(base, '/'));
      const hsts = r.headers.get('strict-transport-security') ?? '';
      const ok =
        r.status === 200 &&
        /<div id="root"/.test(r.text) &&
        r.headers.get('x-content-type-options') === 'nosniff' &&
        r.headers.get('x-frame-options') === 'DENY' &&
        /max-age=\d{7,}/.test(hsts);
      return [ok, `status ${r.status}, hsts ${hsts || '없음'}`];
    }),
    check('시민 웹 /map → 앱(index.html)', async () => {
      const r = await get(join(base, '/map'));
      return [r.status === 200 && /<div id="root"/.test(r.text), `status ${r.status}`];
    }),
    check('시민 웹 /admin → 대시보드로', async () => {
      const r = await get(join(base, '/admin'));
      const to = r.headers.get('location') ?? '';
      return [
        [302, 303, 307, 308].includes(r.status) && /^https:\/\/admin\.[^/]+\/$/.test(to),
        `status ${r.status} → ${to}`,
      ];
    }),
    check('시민 웹 묶음 JS 200·오래 캐시', async () => {
      const index = await get(join(base, '/'));
      const src = /src="(\/_expo\/static\/js\/web\/entry-[^"]+\.js)"/.exec(index.text)?.[1];
      if (!src) return [false, 'entry 없음'];
      const r = await get(join(base, src));
      const cache = r.headers.get('cache-control') ?? '';
      return [
        r.status === 200 &&
          /javascript/.test(r.headers.get('content-type') ?? '') &&
          /immutable/.test(cache),
        `status ${r.status}, ${cache}`,
      ];
    }),
    check('시민 웹 글꼴·그림 오래 캐시', async () => {
      const index = await get(join(base, '/'));
      const scripts = [...index.text.matchAll(/src="(\/_expo\/static\/js\/web\/[^"]+\.js)"/g)].map(
        (m) => m[1]!,
      );
      let asset: string | undefined;
      for (const src of scripts) {
        asset = /"(\/assets\/[^"]+\.(?:woff2|ttf|png))"/.exec(
          (await get(join(base, src))).text,
        )?.[1];
        if (asset) break;
      }
      if (!asset) return [false, '/assets 주소 없음'];
      const r = await get(join(base, asset));
      const cache = r.headers.get('cache-control') ?? '';
      return [r.status === 200 && /immutable/.test(cache), `status ${r.status}, ${cache}`];
    }),
    check('시민 웹 카카오 지도 키가 이 도메인에서 열림', async () => {
      const index = await get(join(base, '/'));
      const scripts = index.text.matchAll(
        /\bsrc=["'](\/_expo\/static\/js\/web\/[^"'?#]+\.js)["']/g,
      );
      let key: string | undefined;
      for (const [, src] of scripts) {
        const script = await get(join(base, src!));
        if (script.status !== 200) continue;
        // Expo may embed its config as a JSON string with escaped quotes.
        key = /\bkakaoMapJsKey(?:\\?["'])?\s*:\s*\\?["']([a-f0-9]{32})\\?["']/i.exec(
          script.text,
        )?.[1];
        if (key) break;
      }
      if (!key) return [false, '묶음에 카카오 지도 키 없음'];
      const sdk = new URL(opts.kakaoSdkUrl ?? KAKAO_SDK_URL);
      sdk.searchParams.set('appkey', key);
      sdk.searchParams.set('autoload', 'false');
      const response = await get(sdk.href, { referer: `${origin}/` });
      const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim() ?? '';
      const text = response.text.trim();
      const body = json(text);
      const denied = body !== null && typeof body === 'object' && 'errorType' in body;
      const isScript =
        /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/i.test(mime) &&
        text.length > 0 &&
        !text.startsWith('<') &&
        text !== 'null' &&
        body === null;
      return [
        response.status === 200 && isScript,
        `SDK status ${response.status}${denied ? ', 거절(도메인·키 확인)' : !isScript ? ', JavaScript 응답 없음' : ''}`,
      ];
    }),
  ];
  if (api) {
    checks.push(
      check('API CORS: 시민 웹 출처만 허용, 쿠키 허용 없음', async () => {
        const r = await get(join(api, '/v1/env-tiles/meta'), { origin });
        const allow = r.headers.get('access-control-allow-origin');
        const creds = r.headers.get('access-control-allow-credentials');
        return [
          r.status === 200 && allow === origin && creds === null,
          `allow ${allow}, credentials ${creds}`,
        ];
      }),
    );
  }
  return Promise.all(checks);
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  const value = i > 0 ? process.argv[i + 1] : undefined;
  return value?.startsWith('--') ? undefined : value;
}

function allowed(url: string, allowHttp: boolean): boolean {
  const u = new URL(url);
  return u.protocol === 'https:' || (allowHttp && u.protocol === 'http:');
}

if (isMain(import.meta.url)) {
  const api = argValue('--api');
  const dashboard = argValue('--dashboard');
  const web = argValue('--web');
  const allowHttp = process.argv.includes('--allow-http');
  const transit = process.argv.includes('--transit');
  if (transit && !api) {
    console.error('--transit 점검에는 --api 주소가 필요합니다.');
    process.exit(2);
  }
  if (!api && !dashboard && !web) {
    console.error(
      '사용법: pnpm run deploy:smoke -- --api <https://…> --dashboard <https://…> [--web <https://…>] [--allow-http] [--transit]',
    );
    process.exit(2);
  }
  for (const url of [api, dashboard, web]) {
    if (url && !allowed(url, allowHttp)) {
      console.error(`https 주소만 점검한다(로컬은 --allow-http): ${url}`);
      process.exit(2);
    }
  }
  const results = [
    ...(api ? await smokeApi(api) : []),
    ...(api && transit ? await smokeTransit(api) : []),
    ...(dashboard ? await smokeDashboard(dashboard) : []),
    ...(web ? await smokeWeb(web, api) : []),
  ];
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} — ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    `DEPLOY-SMOKE: ${failed ? 'FAIL' : 'PASS'} (${results.length - failed}/${results.length})`,
  );
  process.exitCode = failed ? 1 : 0;
}
