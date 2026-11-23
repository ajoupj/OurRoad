import type { PlaceCategory } from '@modu/contracts';
import {
  ProviderError,
  withTimeout,
  type LatLng,
  type PlaceProvider,
  type ProviderAddress,
  type ProviderPlace,
} from '../provider.ts';

export const TMAP_BASE_URL = 'https://apis.openapi.sk.com';

type Row = Record<string, unknown>;
const str = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v);
const coord = (v: unknown): number | null => {
  const n = Number(str(v));
  return str(v) !== '' && Number.isFinite(n) ? n : null;
};

export function tmapCategory(p: Row): PlaceCategory {
  const biz = ['upperBizName', 'middleBizName', 'lowerBizName', 'detailBizName']
    .map((k) => str(p[k]))
    .join(' ');
  if (/지하철|전철|버스|기차역|철도|터미널|정류|공항|여객/.test(biz)) return 'TRANSIT';
  if (/의료|병원|의원|약국|보건/.test(biz)) return 'MEDICAL';
  if (/교육|학교|대학|학원/.test(biz)) return 'EDUCATION';
  if (/공원/.test(biz)) return 'PARK';
  if (/쇼핑|마트|백화점|시장|상가/.test(biz)) return 'SHOPPING';
  if (/공공|행정|관공서|우체국|경찰|소방|도서관|주민센터/.test(biz)) return 'PUBLIC';
  return 'OTHER';
}

function toPlace(p: Row): ProviderPlace | null {
  const id = (str(p.pkey) || str(p.id)).replace(/[^A-Za-z0-9_.:-]/g, '');
  const name = str(p.name);
  const lat = coord(p.frontLat) ?? coord(p.noorLat);
  const lng = coord(p.frontLon) ?? coord(p.noorLon);
  if (!id || !name || lat === null || lng === null) return null;
  const roads = (p.newAddressList as { newAddress?: Row[] } | undefined)?.newAddress ?? [];
  const road = roads.map((r) => str(r.fullAddressRoad)).find(Boolean);
  const jibun = [
    str(p.upperAddrName),
    str(p.middleAddrName),
    str(p.lowerAddrName),
    str(p.detailAddrName),
    str(p.firstNo) && str(p.firstNo) !== '0'
      ? `${str(p.firstNo)}${str(p.secondNo) && str(p.secondNo) !== '0' ? `-${str(p.secondNo)}` : ''}`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { id, name, address: road || jibun, lat, lng, category: tmapCategory(p) };
}

export function createTmapProvider(opts: {
  appKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): PlaceProvider {
  const base = (opts.baseUrl ?? TMAP_BASE_URL).replace(/\/$/, '');
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;

  async function get(path: string, params: Record<string, string>): Promise<Row | null> {
    let res: Response;
    try {
      res = await withTimeout(
        f(`${base}${path}?${new URLSearchParams(params)}`, {
          headers: { appKey: opts.appKey, Accept: 'application/json' },
        }),
        timeoutMs,
      );
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError('unavailable');
    }
    if (res.status === 204) return null;
    const text = await res.text().catch(() => '');
    if (res.status === 429 || /QUOTA|LIMIT_EXCEEDED|TOO_MANY/i.test(text)) {
      throw new ProviderError('quota');
    }
    if (!res.ok) throw new ProviderError('unavailable');
    try {
      return JSON.parse(text) as Row;
    } catch {
      throw new ProviderError('unavailable');
    }
  }

  return {
    name: 'tmap',
    async search(query, near, limit) {
      const params: Record<string, string> = {
        version: '1',
        searchKeyword: query,
        count: String(Math.min(Math.max(limit, 1), 20)),
        searchtypCd: 'A',
        reqCoordType: 'WGS84GEO',
        resCoordType: 'WGS84GEO',
      };
      if (near) {
        params.centerLat = near.lat.toFixed(6);
        params.centerLon = near.lng.toFixed(6);
      }
      const body = await get('/tmap/pois', params);
      if (!body) return [];
      const info = body.searchPoiInfo as { pois?: { poi?: Row[] | Row } } | undefined;
      const raw = info?.pois?.poi;
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const seen = new Set<string>();
      const out: ProviderPlace[] = [];
      for (const p of list) {
        const place = toPlace(p);
        if (!place || seen.has(place.id)) continue;
        seen.add(place.id);
        out.push(place);
        if (out.length >= limit) break;
      }
      return out;
    },
    async reverse(point: LatLng): Promise<ProviderAddress> {
      const body = await get('/tmap/geo/reversegeocoding', {
        version: '1',
        lat: point.lat.toFixed(6),
        lon: point.lng.toFixed(6),
        coordType: 'WGS84GEO',
        addressType: 'A10',
      });
      const a = (body?.addressInfo ?? null) as Row | null;
      if (!a) return { label: '선택한 위치', address: '' };
      const area = [str(a.city_do), str(a.gu_gun), str(a.eup_myun)].filter(Boolean).join(' ');
      const road =
        str(a.roadName) && str(a.buildingIndex)
          ? `${area} ${str(a.roadName)} ${str(a.buildingIndex)}`
          : '';
      const jibun = [area, str(a.legalDong), str(a.ri), str(a.bunji)].filter(Boolean).join(' ');
      const address = road || jibun;
      const building = str(a.buildingName);
      return { label: building ? `${building} 앞` : address || '선택한 위치', address };
    },
  };
}
