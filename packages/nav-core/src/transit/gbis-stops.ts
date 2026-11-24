import type { NearbyStopsResponse } from '@modu/contracts';
import { correctedBusStopPosition } from '../bus-stop-positions.ts';
import { localFrame } from '../geo.ts';
import {
  dataPortalUrl,
  GBIS_API_BASE_URL,
  normalizeServiceKey,
  withProviderTimeout,
} from './provider-http.ts';

export const GBIS_NEARBY_RADIUS_M = 500;
export const isGbisStationId = (id: string): boolean => /^\d{9}$/.test(id);

type NearbyStops = NearbyStopsResponse['items'];
export type NearbyStopSource = (lat: number, lng: number, radiusM: number) => Promise<NearbyStops>;

function numeric(value: unknown): number {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

function parseStop(value: unknown): NearbyStops[number] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id =
    typeof row.stationId === 'string' || typeof row.stationId === 'number'
      ? String(row.stationId).trim()
      : '';
  const name = typeof row.stationName === 'string' ? row.stationName.trim() : '';
  const lat = numeric(row.y);
  const lng = numeric(row.x);
  const distance = numeric(row.distance);
  if (
    !isGbisStationId(id) ||
    !name ||
    !(lat >= 33 && lat <= 39) ||
    !(lng >= 124 && lng <= 132) ||
    !(distance >= 0 && distance <= GBIS_NEARBY_RADIUS_M)
  )
    return null;

  const mobileNo =
    typeof row.mobileNo === 'string' || typeof row.mobileNo === 'number'
      ? String(row.mobileNo).trim()
      : '';
  return {
    station_id: id,
    name,
    mobile_no: /^\d{1,5}$/.test(mobileNo) ? mobileNo.padStart(5, '0') : null,
    lat,
    lng,
    distance_m: Math.round(distance),
    route_count: 0,
  };
}

export function createGbisNearbyStopSource(opts: {
  serviceKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): NearbyStopSource {
  const endpoint = `${(opts.baseUrl ?? GBIS_API_BASE_URL).replace(/\/$/, '')}/busstationservice/v2/getBusStationAroundListv2`;
  const serviceKey = normalizeServiceKey(opts.serviceKey);
  const request = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;
  return async (lat, lng, radiusM) => {
    if (
      !(Math.abs(lat) <= 90) ||
      !(Math.abs(lng) <= 180) ||
      !Number.isInteger(radiusM) ||
      radiusM < 100 ||
      radiusM > GBIS_NEARBY_RADIUS_M
    )
      throw new RangeError('Invalid GBIS nearby stops query');

    const url = dataPortalUrl(endpoint, serviceKey, {
      format: 'json',
      x: String(lng),
      y: String(lat),
    });
    const response = await withProviderTimeout(timeoutMs, (signal) => request(url, { signal }));
    if (!response.ok) throw new Error(`GBIS nearby stops HTTP ${response.status}`);
    const body = (await response.json()) as {
      response?: {
        msgHeader?: { resultCode?: unknown };
        msgBody?: { busStationAroundList?: unknown; busStationList?: unknown };
      };
    } | null;
    const code = String(body?.response?.msgHeader?.resultCode ?? '');
    if (code === '4') return [];
    if (code !== '0') throw new Error('GBIS rejected nearby stops query');

    const msgBody = body?.response?.msgBody;
    const list = msgBody?.busStationAroundList ?? msgBody?.busStationList;
    if (!list || typeof list !== 'object') throw new Error('Invalid GBIS nearby stops response');
    const rows = Array.isArray(list) ? list : [list];
    const valid = rows.map(parseStop).filter((stop) => stop !== null);
    if (rows.length && valid.length === 0) throw new Error('Invalid GBIS nearby stops rows');
    const frame = localFrame({ lat, lng });
    const byId = new Map<string, NearbyStops[number]>();
    for (const rawStop of valid) {
      const { station_id, mobile_no } = rawStop;
      const position = correctedBusStopPosition(station_id, mobile_no, rawStop.lat, rawStop.lng);
      let stop = rawStop;
      if (position) {
        const { x, y } = frame.toXY(position);
        stop = { ...rawStop, ...position, distance_m: Math.round(Math.hypot(x, y)) };
      }
      if (stop.distance_m > radiusM) continue;
      const current = byId.get(stop.station_id);
      if (!current || stop.distance_m < current.distance_m) byId.set(stop.station_id, stop);
    }
    return [...byId.values()]
      .sort((a, b) => a.distance_m - b.distance_m || a.station_id.localeCompare(b.station_id))
      .slice(0, 20);
  };
}
