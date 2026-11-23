import type { PlaceCategory } from '@modu/contracts';
import {
  ProviderError,
  withTimeout,
  type LatLng,
  type PlaceProvider,
  type ProviderAddress,
  type ProviderPlace,
} from '../provider.ts';

export const KAKAO_LOCAL_BASE_URL = 'https://dapi.kakao.com';
export const KAKAO_NEAR_RADIUS_M = 20_000;

type Row = Record<string, unknown>;
const str = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v);
const coord = (v: unknown): number | null => {
  const n = Number(str(v));
  return str(v) !== '' && Number.isFinite(n) ? n : null;
};

const GROUP: Record<string, PlaceCategory> = {
  SW8: 'TRANSIT',
  PO3: 'PUBLIC',
  CT1: 'PUBLIC',
  HP8: 'MEDICAL',
  PM9: 'MEDICAL',
  SC4: 'EDUCATION',
  AC5: 'EDUCATION',
  MT1: 'SHOPPING',
  CS2: 'SHOPPING',
};

export function kakaoCategory(p: Row): PlaceCategory {
  const group = GROUP[str(p.category_group_code)];
  if (group) return group;
  const name = str(p.category_name);
  if (/지하철|전철|버스정류장|버스터미널|기차역|철도역|공항/.test(name)) return 'TRANSIT';
  if (/의료|병원|의원|약국|보건소/.test(name)) return 'MEDICAL';
  if (/학교|대학교|교육/.test(name)) return 'EDUCATION';
  if (/공원/.test(name)) return 'PARK';
  if (/쇼핑|백화점|시장|마트/.test(name)) return 'SHOPPING';
  if (/공공기관|행정|주민센터|우체국|경찰|소방|도서관/.test(name)) return 'PUBLIC';
  return 'OTHER';
}

function toPlace(p: Row): ProviderPlace | null {
  const id = str(p.id).replace(/[^A-Za-z0-9_.:-]/g, '');
  const name = str(p.place_name);
  const lng = coord(p.x);
  const lat = coord(p.y);
  if (!id || !name || lat === null || lng === null) return null;
  return {
    id,
    name,
    address: str(p.road_address_name) || str(p.address_name),
    lat,
    lng,
    category: kakaoCategory(p),
    categoryPath: str(p.category_name),
  };
}

export function createKakaoLocalProvider(opts: {
  restKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): PlaceProvider {
  const base = (opts.baseUrl ?? KAKAO_LOCAL_BASE_URL).replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;

  async function get(path: string, params: Record<string, string>): Promise<Row> {
    let res: Response;
    try {
      res = await withTimeout(
        f(`${base}${path}?${new URLSearchParams(params)}`, {
          headers: { Authorization: `KakaoAK ${opts.restKey}` },
        }),
        timeoutMs,
      );
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError('unavailable');
    }
    if (res.status === 429) throw new ProviderError('quota');
    if (!res.ok) throw new ProviderError('unavailable');
    try {
      return (await res.json()) as Row;
    } catch {
      throw new ProviderError('unavailable');
    }
  }

  return {
    name: 'kakao',
    async search(query, near, limit) {
      const size = Math.min(Math.max(limit, 1), 15);
      const params: Record<string, string> = { query, size: String(size), sort: 'accuracy' };
      if (near) {
        params.x = near.lng.toFixed(6);
        params.y = near.lat.toFixed(6);
      }
      const rows = (body: Row) => (Array.isArray(body.documents) ? (body.documents as Row[]) : []);
      const docs: Row[] = [];
      if (near) {
        docs.push(
          ...rows(
            await get('/v2/local/search/keyword.json', {
              ...params,
              radius: String(KAKAO_NEAR_RADIUS_M),
            }),
          ),
        );
      }
      if (docs.length < size)
        docs.push(...rows(await get('/v2/local/search/keyword.json', params)));
      const seen = new Set<string>();
      const out: ProviderPlace[] = [];
      for (const d of docs) {
        const place = toPlace(d);
        if (!place || seen.has(place.id)) continue;
        seen.add(place.id);
        out.push(place);
        if (out.length >= limit) break;
      }
      return out;
    },
    async reverse(point: LatLng): Promise<ProviderAddress> {
      const body = await get('/v2/local/geo/coord2address.json', {
        x: point.lng.toFixed(6),
        y: point.lat.toFixed(6),
      });
      const doc = (Array.isArray(body.documents) ? (body.documents as Row[]) : [])[0];
      const road = (doc?.road_address ?? null) as Row | null;
      const jibun = (doc?.address ?? null) as Row | null;
      const address = str(road?.address_name) || str(jibun?.address_name);
      if (!address) return { label: '선택한 위치', address: '' };
      const building = str(road?.building_name);
      return { label: building ? `${building} 앞` : address, address };
    },
  };
}
