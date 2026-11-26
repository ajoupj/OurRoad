import type { BusRouteHit, BusRoutesSearchRequest, RouteStopsResponse } from '@modu/contracts';
import { createGbisNearbyStopSource, GBIS_NEARBY_RADIUS_M, isGbisStationId } from './gbis-stops.ts';
import {
  ArrivalFetchError,
  dataPortalUrl,
  GBIS_API_BASE_URL,
  normalizeServiceKey,
  parseDataPortalJson,
  withProviderTimeout,
} from './provider-http.ts';

type DataRow = Record<string, unknown>;

function row(value: unknown): DataRow | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as DataRow)
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function routeHit(raw: DataRow): BusRouteHit | undefined {
  const id = text(raw.routeId);
  const number = text(raw.routeName);
  if (!isGbisStationId(id) || !number) return undefined;
  return {
    id,
    number,
    type: text(raw.routeTypeName) || null,
    start: text(raw.startStationName) || null,
    end: text(raw.endStationName) || null,
    nearestStop: null,
  };
}

export function createGbisRouteSource(options: {
  serviceKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  nearbyStops?: ReturnType<typeof createGbisNearbyStopSource>;
}) {
  const base = (options.baseUrl ?? GBIS_API_BASE_URL).replace(/\/$/, '');
  const key = normalizeServiceKey(options.serviceKey);
  const request = options.fetch ?? fetch;
  const nearbyStops = options.nearbyStops ?? createGbisNearbyStopSource(options);

  async function rows(
    endpoint: string,
    listKey: string,
    query: Record<string, string>,
  ): Promise<DataRow[]> {
    const url = dataPortalUrl(`${base}/${endpoint}`, key, {
      format: 'json',
      ...query,
    });
    try {
      return await withProviderTimeout(4_000, async (signal) => {
        const http = await request(url, { signal, redirect: 'error' });
        const response = row(row(parseDataPortalJson(http, await http.text(), 'gbis'))?.response);
        const code = text(row(response?.msgHeader)?.resultCode);
        if (code === '4') return [];
        if (code !== '0') throw new ArrivalFetchError(code ? 'http' : 'parse');
        const values = row(response?.msgBody)?.[listKey];
        const entries = Array.isArray(values)
          ? values
          : values === null || values === undefined
            ? []
            : [values];
        const list = entries.map(row).filter((r) => r !== undefined);
        if (entries.length > 0 && !list.length) throw new ArrivalFetchError('parse');
        return list;
      });
    } catch (error) {
      if (error instanceof ArrivalFetchError) throw error;
      throw new ArrivalFetchError(
        error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'http',
      );
    }
  }

  return {
    async searchRoutes({ lat, lng, query, radius_m }: BusRoutesSearchRequest) {
      const term = query.trim();
      const numberSearch = /^[A-Za-z]*\d[A-Za-z0-9-]*$/.test(term);
      const byId = new Map<string, BusRouteHit>();
      if (numberSearch) {
        const matches = await rows('busrouteservice/v2/getBusRouteListv2', 'busRouteList', {
          keyword: term,
        });
        for (const raw of matches) {
          const item = routeHit(raw);
          if (item) byId.set(item.id, item);
        }
      } else {
        const stops = await nearbyStops(lat, lng, Math.min(radius_m, GBIS_NEARBY_RADIUS_M));
        const relevant = stops.filter((stop) => !term || stop.name.includes(term)).slice(0, 3);
        const settled = await Promise.allSettled(
          relevant.map(async ({ station_id, name, lat, lng, distance_m }) => {
            const matches = await rows(
              'busstationservice/v2/getBusStationViaRouteListv2',
              'busRouteList',
              { stationId: station_id },
            );
            return { matches, stop: { station_id, name, lat, lng, distance_m } };
          }),
        );
        const first = settled[0];
        if (first?.status === 'rejected' && settled.every((item) => item.status === 'rejected'))
          throw first.reason;
        for (const result of settled) {
          if (result.status !== 'fulfilled') continue;
          for (const raw of result.value.matches) {
            const item = routeHit(raw);
            if (item && !byId.has(item.id))
              byId.set(item.id, { ...item, nearestStop: result.value.stop });
          }
        }
      }
      const exact = term.toLowerCase();
      return [...byId.values()]
        .sort(
          (a, b) =>
            Number(b.number.toLowerCase() === exact) - Number(a.number.toLowerCase() === exact) ||
            (a.nearestStop?.distance_m ?? 0) - (b.nearestStop?.distance_m ?? 0) ||
            a.number.localeCompare(b.number, 'ko', { numeric: true }) ||
            a.id.localeCompare(b.id),
        )
        .slice(0, 20);
    },

    async fetchRouteStops(routeId: string): Promise<RouteStopsResponse | null> {
      if (!isGbisStationId(routeId)) return null;
      const query = { routeId };
      const [details, stations, line] = await Promise.all([
        rows('busrouteservice/v2/getBusRouteInfoItemv2', 'busRouteInfoItem', query),
        rows('busrouteservice/v2/getBusRouteStationListv2', 'busRouteStationList', query),
        rows('busrouteservice/v2/getBusRouteLineListv2', 'busRouteLineList', query).catch(() => []),
      ]);
      const route = details.map(routeHit).find((item) => item?.id === routeId);
      if (!route) return null;
      const stops = new Map<number, RouteStopsResponse['stops'][number]>();
      for (const raw of stations) {
        const seq = Number(text(raw.stationSeq));
        const station_id = text(raw.stationId);
        const name = text(raw.stationName);
        const lat = Number(text(raw.y));
        const lng = Number(text(raw.x));
        if (
          !Number.isSafeInteger(seq) ||
          seq < 1 ||
          !isGbisStationId(station_id) ||
          !name ||
          !(lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132)
        )
          continue;
        stops.set(seq, { seq, station_id, name, lat, lng, turn_point: text(raw.turnYn) === 'Y' });
      }
      if (stations.length && !stops.size) throw new ArrivalFetchError('parse');
      const coordinates = line
        .map((raw) => ({
          seq: Number(text(raw.lineSeq)),
          lat: Number(text(raw.y)),
          lng: Number(text(raw.x)),
        }))
        .filter(
          ({ seq, lat, lng }) =>
            Number.isSafeInteger(seq) &&
            seq >= 0 &&
            lat >= 33 &&
            lat <= 39 &&
            lng >= 124 &&
            lng <= 132,
        )
        .sort((a, b) => a.seq - b.seq)
        .map(({ lng, lat }): [number, number] => [lng, lat]);
      const updatedAt = new Date().toISOString();
      return {
        route_id: routeId,
        route_no: route.number,
        reference_synced_at: updatedAt,
        stops: [...stops.values()].sort((a, b) => a.seq - b.seq),
        shape: coordinates.length >= 2 ? { coordinates, synced_at: updatedAt } : null,
      };
    },
  };
}
