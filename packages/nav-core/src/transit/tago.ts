import {
  STATION_ARRIVAL_LIMIT,
  type BusRouteHit,
  type BusRoutesSearchRequest,
  type NearbyStopsResponse,
  type RouteStopsResponse,
  type RouteVehiclePositionsResponse,
  type TransitArrivalsResponse,
  type TransitStationArrival,
  type TransitStationArrivalsResponse,
} from '@modu/contracts';
import { localFrame } from '../geo.ts';
import jinjuStopSnapshot from './jinju-tago-stops.json' with { type: 'json' };
import {
  ArrivalFetchError,
  dataPortalUrl,
  gatewayError,
  normalizeServiceKey,
  parseDataPortalJson,
  PUBLIC_DATA_API_BASE_URL,
  withProviderTimeout,
} from './provider-http.ts';

const TAGO_API = `${PUBLIC_DATA_API_BASE_URL}/1613000`;
const JINJU_BUS_API = `${PUBLIC_DATA_API_BASE_URL}/5310000/jinjubus`;
const JINJU_CITY_CODE = '38030';
const JINJU_STATION_PREFIX = `TAGO-${JINJU_CITY_CODE}-`;
const TAGO_NEARBY_RADIUS_M = 500;
const PROVIDER_ID = /^[A-Za-z0-9_-]{1,29}$/;
const TAGO_ROUTE_API = 'BusRouteInfoInqireService';
const JINJU_ROUTE_NO = /^[A-Za-z0-9-]{1,14}$/;
const JINJU_SUPPORT_NO = /^\d{1,4}$/;
const JINJU_LOCAL_ROUTE = /^JJB-local-([A-Za-z0-9-]{1,14})-(\d{1,4})$/;
const JINJU_ROUTE_LIST_TTL_MS = 5 * 60_000;
const JINJU_REQUEST_SPACING_MS = 150;
const JINJU_REQUEST_WAIT_MS = 4_000;
const JINJU_REQUEST_CONCURRENCY = 4;
const VEHICLE_MAX_AGE_MS = 5 * 60_000;
const VEHICLE_CLOCK_SKEW_MS = 15_000;
const VEHICLE_CACHE_LIMIT = 128;
const VEHICLE_POLL_S = 30;
const VEHICLE_LIMIT = 50;
const VEHICLE_GROUP_BUDGET_MS = 8_000;
const VEHICLE_GEOMETRY_TTL_MS = 30 * 60_000;
const VEHICLE_GEOMETRY_MISS_TTL_MS = 60_000;
const VEHICLE_GEOMETRY_LIMIT = 64;

export const ROUTE_VEHICLES_UNAVAILABLE: RouteVehiclePositionsResponse = {
  status: 'unavailable',
  fetched_at: null,
  poll_after_s: 60,
  vehicles: [],
};

type JinjuVariant = { routeNo: string; suptNo: string };
type JinjuRoute = BusRouteHit & { variant: JinjuVariant };
type NearbyStop = NearbyStopsResponse['items'][number];
type MunicipalStop = { serviceId: string; lat: number; lng: number };
type VehicleCacheEntry = { expiresAt: number; value: Promise<RouteVehiclePositionsResponse> };
type VehicleObservation = RouteVehiclePositionsResponse['vehicles'][number];
type RouteGeometryResult<T> = { rows: T[]; syncedAt: string };
type RouteGeometryCacheEntry<T> = { expiresAt: number; value: Promise<RouteGeometryResult<T>> };
type JinjuRouteShapePoint = { id: string; stationId: string; lat: number; lng: number };

export type JinjuVehicleRouteShape = {
  variantId: string;
  dir: string;
  coordinates: [number, number][];
  stops?: JinjuRouteShapePoint[];
};

export type JinjuVehicleRouteHint = {
  variantId: string;
  dir?: string;
  passedStopId?: string;
};

export const isTagoRouteId = (routeId: string): boolean => /^JJB[A-Za-z0-9_-]{1,27}$/.test(routeId);

export function isTagoStationId(stationId: string): boolean {
  return (
    stationId.startsWith(JINJU_STATION_PREFIX) &&
    PROVIDER_ID.test(stationId.slice(JINJU_STATION_PREFIX.length))
  );
}

export function tagoRouteArrivals(
  board: TransitStationArrivalsResponse,
  routeId: string,
): TransitArrivalsResponse {
  const unavailable = board.status === 'unavailable' || JINJU_LOCAL_ROUTE.test(routeId);
  const first = unavailable ? undefined : board.items.find((item) => item.route_id === routeId);
  const observation = (order: number, seconds: number, lowFloor: boolean | null) => ({
    order,
    predict_min: Math.ceil(seconds / 60),
    remaining_stops: null,
    plate_no: null,
    low_floor: lowFloor,
    stable: false,
  });
  const arrivals: TransitArrivalsResponse['arrivals'] = [];
  if (first) {
    arrivals.push(observation(1, first.eta_seconds, first.low_floor ?? null));
    if (first.low_floor !== true && typeof first.low_floor_eta_seconds === 'number') {
      arrivals.push(observation(2, first.low_floor_eta_seconds, true));
    }
  }
  return {
    status: unavailable ? 'SOURCE_ERROR' : first ? 'OK' : 'NO_SERVICE',
    source_mode: 'live',
    fetched_at: unavailable ? null : board.fetched_at,
    source_time: null,
    source_age_s: unavailable ? null : 0,
    poll_after_s: board.poll_after_s,
    arrivals,
  };
}

// Use a broad search window for routing. TAGO city codes determine which stops belong to Jinju.
export function isJinjuBusArea(lat: number, lng: number): boolean {
  return lat >= 34.93 && lat <= 35.43 && lng >= 127.76 && lng <= 128.42;
}

export function nearbyJinjuStops(
  lat: number,
  lng: number,
  radiusM: number,
  items: readonly unknown[] = jinjuStopSnapshot,
): NearbyStop[] {
  if (!isJinjuBusArea(lat, lng)) return [];
  const frame = localFrame({ lat, lng });
  const maximum = Math.min(radiusM, TAGO_NEARBY_RADIUS_M);
  const stops = new Map<string, NearbyStop>();
  for (const item of items) {
    const row = record(item);
    if (label(row?.citycode) !== JINJU_CITY_CODE) continue;
    const id = `${JINJU_STATION_PREFIX}${label(row?.nodeid)}`;
    const name = label(row?.nodenm);
    const stopLat = number(row?.gpslati);
    const stopLng = number(row?.gpslong);
    if (!isTagoStationId(id) || !name || !isJinjuBusArea(stopLat, stopLng)) continue;

    const { x, y } = frame.toXY({ lat: stopLat, lng: stopLng });
    const distance = Math.hypot(x, y);
    if (distance > maximum) continue;
    const distanceM = Math.round(distance);
    if ((stops.get(id)?.distance_m ?? Infinity) <= distanceM) continue;
    const mobileNo = label(row?.nodeno);
    stops.set(id, {
      station_id: id,
      name,
      lat: stopLat,
      lng: stopLng,
      mobile_no: /^\d{1,5}$/.test(mobileNo) ? mobileNo.padStart(5, '0') : null,
      distance_m: distanceM,
      route_count: 0,
    });
  }
  return [...stops.values()]
    .sort((a, b) => a.distance_m - b.distance_m || a.station_id.localeCompare(b.station_id))
    .slice(0, 20);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function label(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function number(value: unknown): number {
  const raw = label(value);
  return raw ? Number(raw) : NaN;
}

function vehicleLowFloor(value: unknown): boolean | null {
  switch (label(value).replace(/\s+/g, '')) {
    case '저상':
    case '저상버스':
      return true;
    case '고상':
    case '고상버스':
    case '일반버스':
      return false;
    default:
      return null;
  }
}

function routeHit(row: Record<string, unknown> | undefined): BusRouteHit | null {
  const id = label(row?.routeid);
  const routeNo = label(row?.routeno);
  if (!isTagoRouteId(id) || !routeNo) return null;
  return {
    id,
    number: routeNo,
    type: label(row?.routetp) || null,
    start: label(row?.startnodenm) || null,
    end: label(row?.endnodenm) || null,
    nearestStop: null,
  };
}

const normalizeStopName = (value: string) => value.normalize('NFKC').replace(/\s+/g, '');

function validCoordinates(lat: number, lng: number): boolean {
  return lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;
}

function localRoute(routeId: string): JinjuVariant | null {
  const [, routeNo, suptNo] = JINJU_LOCAL_ROUTE.exec(routeId) ?? [];
  return routeNo && suptNo ? { routeNo, suptNo } : null;
}

const localRouteId = ({ routeNo, suptNo }: JinjuVariant) => `JJB-local-${routeNo}-${suptNo}`;

function municipalStopId(value: unknown): string | undefined {
  const id = label(value);
  return /^\d{1,12}$/.test(id) ? id.replace(/^0+(?=\d)/, '') : undefined;
}

function cityRoute(value: unknown): JinjuRoute | null {
  const row = record(value);
  const routeNo = label(row?.routeNo);
  const suptNo = label(row?.suptNo);
  if (!JINJU_ROUTE_NO.test(routeNo) || !JINJU_SUPPORT_NO.test(suptNo)) return null;
  return {
    id: localRouteId({ routeNo, suptNo }),
    number: routeNo,
    type: label(row?.routeType) || null,
    start: label(row?.stptNm) || null,
    end: label(row?.edpntNm) || null,
    nearestStop: null,
    variant: { routeNo, suptNo },
  };
}

function municipalRouteRows(value: unknown, variant: JinjuVariant, key: 'bsta' | 'path') {
  const parent = record(value);
  if (label(parent?.routeNo) !== variant.routeNo || label(parent?.suptNo) !== variant.suptNo)
    return null;
  const list: unknown = parent?.[key];
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const ordered = [];
  for (const item of list) {
    const row = record(item);
    const dir = label(row?.drct) || '0';
    const seq = number(row?.sqno);
    const lat = number(row?.lttd);
    const lng = number(row?.lgtd);
    const id = `${dir}:${seq}`;
    if (
      !row ||
      !/^[012]$/.test(dir) ||
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      !validCoordinates(lat, lng) ||
      seen.has(id)
    )
      return null;
    seen.add(id);
    ordered.push({ dir, seq, lat, lng, row });
  }
  return ordered.sort((a, b) => a.dir.localeCompare(b.dir) || a.seq - b.seq);
}

function municipalTimestamp(value: unknown): number {
  const [, day, hour, minute, second] = /^(\d{8})(\d{2})(\d{2})(\d{2})$/.exec(label(value)) ?? [];
  return day
    ? Date.parse(
        `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${hour}:${minute}:${second}+09:00`,
      )
    : NaN;
}

const stopByArs = new Map<string, (typeof jinjuStopSnapshot)[number] | null>();
for (const stop of jinjuStopSnapshot) {
  if (stop.nodeno) stopByArs.set(stop.nodeno, stopByArs.has(stop.nodeno) ? null : stop);
}

function municipalStationId(serviceId: string, point: { lat: number; lng: number }) {
  const candidate = stopByArs.get(serviceId.padStart(5, '0'));
  if (candidate) {
    const { x, y } = localFrame(point).toXY({ lat: candidate.gpslati, lng: candidate.gpslong });
    if (Math.hypot(x, y) <= 100) return `${JINJU_STATION_PREFIX}${candidate.nodeid}`;
  }
  return `JINJU-LOCAL-${serviceId}`;
}

export function createTagoTransitSource(opts: {
  serviceKey: string;
  vehicleId: (routeNo: string, plate: string) => string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => Date;
}) {
  const serviceKey = normalizeServiceKey(opts.serviceKey);
  const request = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const arrivalTimeoutMs = opts.timeoutMs ?? 8_000;
  const now = opts.now ?? (() => new Date());
  const vehicleCache = new Map<string, VehicleCacheEntry>();
  const vehicleRouteHints = new WeakMap<
    VehicleObservation,
    { variant: JinjuVariant; hint: JinjuVehicleRouteHint }
  >();
  const pathCache = new Map<string, RouteGeometryCacheEntry<JinjuVehicleRouteShape>>();
  const shapeStopCache = new Map<
    string,
    RouteGeometryCacheEntry<NonNullable<ReturnType<typeof municipalRouteRows>>[number]>
  >();
  let routeList: { expiresAt: number; value: Promise<JinjuRoute[]> } | undefined;
  let stopList:
    { expiresAt: number; value: Promise<Map<string, MunicipalStop | null>> } | undefined;
  let tagoStationRoutesRetryAt = 0;
  let nextMunicipalCallAt = 0;
  let municipalCalls = 0;

  async function fetchJson(
    url: string,
    query: Record<string, string>,
    deadlineMs = timeoutMs,
  ): Promise<unknown> {
    let response: Response;
    let body: string;
    try {
      ({ response, body } = await withProviderTimeout(deadlineMs, async (signal) => {
        const response = await request(dataPortalUrl(url, serviceKey, query), {
          signal,
          redirect: 'error',
        });
        return { response, body: await response.text() };
      }));
    } catch (error) {
      throw new ArrivalFetchError(
        error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'http',
      );
    }
    return parseDataPortalJson(response, body, 'tago');
  }

  async function rows(
    endpoint: string,
    query: Record<string, string>,
    deadlineMs = timeoutMs,
  ): Promise<unknown[]> {
    const decoded = await fetchJson(
      `${TAGO_API}/${endpoint}`,
      {
        _type: 'json',
        numOfRows: '100',
        ...query,
      },
      deadlineMs,
    );
    const result = record(record(decoded)?.response);
    const code = label(record(result?.header)?.resultCode);
    if (code === '03' || code === '3') return [];
    if (!code) throw new ArrivalFetchError('parse');
    if (code !== '00' && code !== '0') throw gatewayError(code, 'tago');

    const data = record(result?.body);
    if (!data) throw new ArrivalFetchError('parse');
    const list = record(data.items)?.item;
    if (Array.isArray(list)) return list;
    if (record(list)) return [list];
    if (number(data.totalCount) === 0) return [];
    throw new ArrivalFetchError('parse');
  }

  async function jinjuData(operation: string, query: Record<string, string>) {
    const deadline = Date.now() + JINJU_REQUEST_WAIT_MS;
    while (municipalCalls >= JINJU_REQUEST_CONCURRENCY || nextMunicipalCallAt > Date.now()) {
      const wait = Math.max(
        municipalCalls >= JINJU_REQUEST_CONCURRENCY ? 50 : 0,
        nextMunicipalCallAt - Date.now(),
      );
      if (wait > deadline - Date.now()) throw new ArrivalFetchError('quota');
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
    nextMunicipalCallAt = Date.now() + JINJU_REQUEST_SPACING_MS;
    municipalCalls += 1;
    try {
      const data = record(await fetchJson(`${JINJU_BUS_API}/${operation}`, query));
      const code = label(data?.resultCode);
      if (!data || !code) throw new ArrivalFetchError('parse');
      if (
        (operation === 'getBusLoc' || operation === 'getBstaArrival') &&
        code === '100' &&
        label(data.resultMsg).startsWith('[101]')
      )
        return data;
      if (code !== '00' && code !== '0' && code !== '200') throw gatewayError(code, 'tago');
      return data;
    } finally {
      municipalCalls -= 1;
    }
  }

  function jinjuRoutes(): Promise<JinjuRoute[]> {
    const at = now().getTime();
    if (routeList && routeList.expiresAt > at) return routeList.value;
    const value = jinjuData('getRouteList', {}).then((data) => {
      if (!Array.isArray(data.routeAll)) throw new ArrivalFetchError('parse');
      const routes = new Map<string, JinjuRoute>();
      for (const entry of data.routeAll) {
        const route = cityRoute(entry);
        if (route) routes.set(route.id, route);
      }
      if (data.routeAll.length && !routes.size) throw new ArrivalFetchError('parse');
      return [...routes.values()];
    });
    routeList = { expiresAt: at + JINJU_ROUTE_LIST_TTL_MS, value };
    void value.catch(() => {
      if (routeList?.value === value) routeList = undefined;
    });
    return value;
  }

  function jinjuStops(): Promise<Map<string, MunicipalStop | null>> {
    const at = now().getTime();
    if (stopList && stopList.expiresAt > at) return stopList.value;
    const value = jinjuData('getBstaList', {}).then((data) => {
      if (!Array.isArray(data.bstaAll)) throw new ArrivalFetchError('parse');
      const stops = new Map<string, MunicipalStop | null>();
      for (const entry of data.bstaAll) {
        const row = record(entry);
        const serviceId = label(row?.bstaSrvcId);
        const lat = number(row?.lttd);
        const lng = number(row?.lgtd);
        if (!/^\d{1,5}$/.test(serviceId) || !validCoordinates(lat, lng)) continue;
        const ars = serviceId.padStart(5, '0');
        stops.set(ars, stops.has(ars) ? null : { serviceId, lat, lng });
      }
      if (data.bstaAll.length && !stops.size) throw new ArrivalFetchError('parse');
      return stops;
    });
    stopList = { expiresAt: at + JINJU_ROUTE_LIST_TTL_MS, value };
    void value.catch(() => {
      if (stopList?.value === value) stopList = undefined;
    });
    return value;
  }

  async function routesAtMunicipalStops(stops: readonly NearbyStop[]) {
    const [cityStops, catalog] = await Promise.all([jinjuStops(), jinjuRoutes()]);
    const routeById = new Map(catalog.map((route) => [route.id, route]));
    const matched = stops.flatMap((stop) => {
      const ars =
        stop.mobile_no ??
        jinjuStopSnapshot.find(
          (entry) => `${JINJU_STATION_PREFIX}${entry.nodeid}` === stop.station_id,
        )?.nodeno;
      const cityStop = ars ? cityStops.get(ars) : null;
      if (!cityStop) return [];
      const point = localFrame(stop).toXY(cityStop);
      return Math.hypot(point.x, point.y) <= 100 ? [{ stop, serviceId: cityStop.serviceId }] : [];
    });
    return Promise.allSettled(
      matched.map(async ({ stop, serviceId }) => {
        const response = await jinjuData('getBstaArrival', { bstaSrvcId: serviceId });
        if (label(response.resultCode) === '100') return { stop, routes: [] };
        if (!Array.isArray(response.bstaArrival)) throw new ArrivalFetchError('parse');
        const routes: BusRouteHit[] = [];
        for (const value of response.bstaArrival) {
          const row = record(value);
          const route = routeById.get(`JJB-local-${label(row?.routeNo)}-${label(row?.suptNo)}`);
          if (!route) continue;
          const { variant: _variant, ...hit } = route;
          routes.push(hit);
        }
        return { stop, routes };
      }),
    );
  }

  async function routesAtTagoStop(stop: NearbyStop) {
    const rowsAtStop = await rows('BusSttnInfoInqireService/getSttnThrghRouteList', {
      cityCode: JINJU_CITY_CODE,
      nodeid: stop.station_id.slice(JINJU_STATION_PREFIX.length),
    });
    return {
      stop,
      routes: rowsAtStop.map((value) => routeHit(record(value))).filter((route) => route !== null),
    };
  }

  async function routesAtStops(stops: readonly NearbyStop[]) {
    if (!stops.length) return [];
    if (tagoStationRoutesRetryAt > now().getTime()) return routesAtMunicipalStops(stops);
    try {
      const first = await routesAtTagoStop(stops[0]!);
      const rest = await Promise.allSettled(stops.slice(1).map(routesAtTagoStop));
      return [{ status: 'fulfilled', value: first } as const, ...rest];
    } catch (error) {
      if (!(error instanceof ArrivalFetchError)) throw error;
      if (error.kind === 'key')
        tagoStationRoutesRetryAt = now().getTime() + JINJU_ROUTE_LIST_TTL_MS;
      return routesAtMunicipalStops(stops);
    }
  }

  async function tagoRoute(routeId: string): Promise<BusRouteHit | null> {
    const details = await rows(`${TAGO_ROUTE_API}/getRouteInfoIem`, {
      cityCode: JINJU_CITY_CODE,
      routeId,
    });
    return (
      details.map((value) => routeHit(record(value))).find((hit) => hit?.id === routeId) ?? null
    );
  }

  async function variantFor(route: BusRouteHit): Promise<JinjuVariant | null> {
    const start = normalizeStopName(route.start ?? '');
    const end = normalizeStopName(route.end ?? '');
    const variants = (await jinjuRoutes()).filter((entry) => entry.number === route.number);
    const matches = variants.filter(
      (entry) =>
        start &&
        end &&
        normalizeStopName(entry.start ?? '') === start &&
        normalizeStopName(entry.end ?? '') === end,
    );
    if (matches.length === 1) return matches[0]!.variant;
    if (variants.length !== 1) return null;
    const only = variants[0]!;
    const cityStart = normalizeStopName(only.start ?? '');
    const cityEnd = normalizeStopName(only.end ?? '');
    // A missing terminal label cannot disambiguate variants. A conflicting label can rule one out.
    if ((start && cityStart && start !== cityStart) || (end && cityEnd && end !== cityEnd))
      return null;
    return only.variant;
  }

  function cachedMunicipalList<T>(
    cache: Map<string, RouteGeometryCacheEntry<T>>,
    variant: JinjuVariant,
    load: () => Promise<T[]>,
  ): Promise<RouteGeometryResult<T>> {
    const key = localRouteId(variant);
    const existing = cache.get(key);
    if (existing && existing.expiresAt > now().getTime()) return existing.value;
    const entry: RouteGeometryCacheEntry<T> = {
      expiresAt: Infinity,
      value: load().then(
        (list) => {
          const syncedAt = now();
          entry.expiresAt =
            syncedAt.getTime() +
            (list.length ? VEHICLE_GEOMETRY_TTL_MS : VEHICLE_GEOMETRY_MISS_TTL_MS);
          return { rows: list, syncedAt: syncedAt.toISOString() };
        },
        (error: unknown) => {
          // A single bad request must not leave an unresolved or permanently stale shape.
          entry.expiresAt = now().getTime() + VEHICLE_GEOMETRY_MISS_TTL_MS;
          throw error;
        },
      ),
    };
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > VEHICLE_GEOMETRY_LIMIT) cache.delete(cache.keys().next().value!);
    return entry.value;
  }

  function municipalShapes(
    variant: JinjuVariant,
  ): Promise<RouteGeometryResult<JinjuVehicleRouteShape>> {
    return cachedMunicipalList(pathCache, variant, async () => {
      const result = await jinjuData('getRoutePath', variant);
      const points = municipalRouteRows(result.routePath, variant, 'path') ?? [];
      const byDirection = new Map<string, [number, number][]>();
      for (const { dir, lng, lat } of points) {
        const coordinates = byDirection.get(dir) ?? [];
        coordinates.push([lng, lat]);
        byDirection.set(dir, coordinates);
      }
      return [...byDirection].flatMap(([dir, coordinates]) =>
        coordinates.length >= 2 ? [{ variantId: localRouteId(variant), dir, coordinates }] : [],
      );
    });
  }

  function municipalStopRows(variant: JinjuVariant) {
    return cachedMunicipalList(shapeStopCache, variant, async () => {
      const data = await jinjuData('getRouteBsta', variant);
      const ordered = municipalRouteRows(data.routeBsta, variant, 'bsta');
      if (!ordered?.length) throw new ArrivalFetchError('parse');
      return ordered;
    });
  }

  async function municipalShape(variant: JinjuVariant): Promise<RouteStopsResponse['shape']> {
    try {
      // The public route-stop contract has one line. Preserve that shape for legacy callers.
      const { rows, syncedAt } = await municipalShapes(variant);
      const lead = rows[0];
      return lead ? { coordinates: lead.coordinates, synced_at: syncedAt } : null;
    } catch (error) {
      if (error instanceof ArrivalFetchError) return null;
      throw error;
    }
  }

  async function variantVehicleShapes(variant: JinjuVariant): Promise<JinjuVehicleRouteShape[]> {
    const [{ rows: shapes }, stops] = await Promise.all([
      municipalShapes(variant),
      municipalStopRows(variant)
        .then(({ rows }) => rows)
        .catch((error: unknown) => {
          if (error instanceof ArrivalFetchError) return [];
          throw error;
        }),
    ]);
    const byDirection = new Map<string, JinjuRouteShapePoint[]>();
    for (const { dir, lat, lng, row } of stops) {
      const id = municipalStopId(row.bstaSrvcId);
      if (!id) continue;
      const list = byDirection.get(dir) ?? [];
      list.push({
        id,
        stationId: municipalStationId(label(row.bstaSrvcId), { lat, lng }),
        lat,
        lng,
      });
      byDirection.set(dir, list);
    }
    return shapes.map((shape) => {
      const ordered = byDirection.get(shape.dir);
      return ordered ? { ...shape, stops: ordered } : shape;
    });
  }

  async function routeShape(route: BusRouteHit): Promise<RouteStopsResponse['shape']> {
    try {
      const variant = await variantFor(route);
      return variant ? municipalShape(variant) : null;
    } catch (error) {
      if (error instanceof ArrivalFetchError) return null;
      throw error;
    }
  }

  async function localRouteStops(
    routeId: string,
    variant: JinjuVariant,
  ): Promise<RouteStopsResponse | null> {
    if (!(await jinjuRoutes()).some((route) => route.id === routeId)) return null;
    const [{ rows: ordered, syncedAt }, shape] = await Promise.all([
      municipalStopRows(variant),
      municipalShape(variant),
    ]);
    const stops = ordered.map(({ dir, lat, lng, row }, index) => {
      const serviceId = label(row.bstaSrvcId);
      const name = label(row.bstaNm);
      if (!/^\d{1,12}$/.test(serviceId) || !name) throw new ArrivalFetchError('parse');
      return {
        seq: index + 1,
        station_id: municipalStationId(serviceId, { lat, lng }),
        name,
        lat,
        lng,
        turn_point: index > 0 && ordered[index - 1]!.dir !== dir,
      };
    });
    return {
      route_id: routeId,
      route_no: variant.routeNo,
      reference_synced_at: syncedAt,
      stops,
      shape,
    };
  }

  async function loadVariantVehicles(
    variant: JinjuVariant,
  ): Promise<RouteVehiclePositionsResponse> {
    const data = await jinjuData('getBusLoc', variant);
    const at = now();
    const common = { fetched_at: at.toISOString(), poll_after_s: VEHICLE_POLL_S };
    if (label(data.resultCode) === '100') return { ...common, status: 'none', vehicles: [] };
    const container = record(data.busLoc);
    if (
      label(container?.routeNo) !== variant.routeNo ||
      label(container?.suptNo) !== variant.suptNo ||
      !Array.isArray(container?.bus)
    )
      throw new ArrivalFetchError('parse');

    const vehicles = new Map<string, RouteVehiclePositionsResponse['vehicles'][number]>();
    let hasUsableObservation = false;
    for (const value of container.bus) {
      const row = record(value);
      const plate = label(row?.vhno);
      const lat = number(row?.lttd);
      const lng = number(row?.lgtd);
      const observedAt = municipalTimestamp(row?.altrDtm);
      const age = at.getTime() - observedAt;
      if (
        !plate ||
        !validCoordinates(lat, lng) ||
        !Number.isFinite(age) ||
        age < -VEHICLE_CLOCK_SKEW_MS
      )
        continue;
      hasUsableObservation = true;
      if (age > VEHICLE_MAX_AGE_MS) continue;

      const id = opts.vehicleId(variant.routeNo, plate);
      const observed_at = new Date(observedAt).toISOString();
      const previous = vehicles.get(id);
      if (previous && previous.observed_at >= observed_at) continue;
      const lowFloor = label(row?.lfbusYn).toUpperCase();
      const observation: VehicleObservation = {
        id,
        lat,
        lng,
        observed_at,
        low_floor: lowFloor === 'Y' ? true : lowFloor === 'N' ? false : null,
        direction: label(row?.drctNm) || null,
      };
      const passedStopId = municipalStopId(row?.pasgBstaSrvcId);
      const dir = label(row?.drct);
      vehicleRouteHints.set(observation, {
        variant,
        hint: {
          variantId: localRouteId(variant),
          ...(/^[012]$/.test(dir) ? { dir } : {}),
          ...(passedStopId ? { passedStopId } : {}),
        },
      });
      vehicles.set(id, observation);
    }
    if (container.bus.length && !hasUsableObservation) throw new ArrivalFetchError('parse');
    const positions = [...vehicles.values()]
      .sort((a, b) => b.observed_at.localeCompare(a.observed_at) || a.id.localeCompare(b.id))
      .slice(0, VEHICLE_LIMIT);
    return positions.length
      ? { ...common, status: 'live', vehicles: positions }
      : { ...common, status: 'none', vehicles: [] };
  }

  function cachedVehicles(
    key: string,
    load: () => Promise<RouteVehiclePositionsResponse>,
  ): Promise<RouteVehiclePositionsResponse> {
    const cached = vehicleCache.get(key);
    if (cached && cached.expiresAt > now().getTime()) return cached.value;

    const entry: VehicleCacheEntry = {
      expiresAt: Infinity,
      value: load()
        .catch((error: unknown) => {
          if (!(error instanceof ArrivalFetchError)) throw error;
          return ROUTE_VEHICLES_UNAVAILABLE;
        })
        .then(
          (result) => {
            const nextPoll = now().getTime() + result.poll_after_s * 1_000;
            const oldestPositionExpiry = result.vehicles.reduce(
              (expiry, vehicle) =>
                Math.min(expiry, Date.parse(vehicle.observed_at) + VEHICLE_MAX_AGE_MS),
              nextPoll,
            );
            entry.expiresAt = oldestPositionExpiry;
            return result;
          },
          (error: unknown) => {
            if (vehicleCache.get(key) === entry) vehicleCache.delete(key);
            throw error;
          },
        ),
    };
    vehicleCache.delete(key);
    vehicleCache.set(key, entry);
    if (vehicleCache.size > VEHICLE_CACHE_LIMIT) {
      const oldest = vehicleCache.keys().next().value;
      if (oldest) vehicleCache.delete(oldest);
    }
    return entry.value;
  }

  function variantVehicles(variant: JinjuVariant) {
    return cachedVehicles(`variant:${variant.routeNo}:${variant.suptNo}`, () =>
      loadVariantVehicles(variant),
    );
  }

  async function loadVehicleGroup(routeNo: string): Promise<RouteVehiclePositionsResponse> {
    const deadline = Date.now() + VEHICLE_GROUP_BUDGET_MS;
    const variants = (await jinjuRoutes()).filter((route) => route.number === routeNo);
    if (!variants.length || deadline <= Date.now()) return ROUTE_VEHICLES_UNAVAILABLE;

    const responses: RouteVehiclePositionsResponse[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Requests already in progress can refresh their shared variant cache for later polls.
      await Promise.race([
        Promise.all(
          variants.map(async ({ variant }) => {
            responses.push(await variantVehicles(variant));
          }),
        ),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, deadline - Date.now());
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }

    const vehicles = new Map<string, RouteVehiclePositionsResponse['vehicles'][number]>();
    const cutoff = new Date(now().getTime() - VEHICLE_MAX_AGE_MS).toISOString();
    let fetched_at: string | null = null;
    for (const response of responses) {
      if (response.fetched_at && (!fetched_at || response.fetched_at > fetched_at)) {
        fetched_at = response.fetched_at;
      }
      for (const vehicle of response.vehicles) {
        const previous = vehicles.get(vehicle.id);
        if (
          vehicle.observed_at < cutoff ||
          (previous && previous.observed_at >= vehicle.observed_at)
        )
          continue;
        vehicles.set(vehicle.id, vehicle);
      }
    }
    if (!fetched_at) return ROUTE_VEHICLES_UNAVAILABLE;
    const positions = [...vehicles.values()]
      .sort((a, b) => b.observed_at.localeCompare(a.observed_at) || a.id.localeCompare(b.id))
      .slice(0, VEHICLE_LIMIT);
    if (
      !positions.length &&
      (responses.length !== variants.length ||
        responses.some((item) => item.status === 'unavailable'))
    )
      return ROUTE_VEHICLES_UNAVAILABLE;
    const common = { fetched_at, poll_after_s: VEHICLE_POLL_S };
    return positions.length
      ? { ...common, status: 'live', vehicles: positions }
      : { ...common, status: 'none', vehicles: [] };
  }

  async function loadRouteVehicles(routeId: string): Promise<RouteVehiclePositionsResponse> {
    const local = localRoute(routeId);
    if (local) {
      return (await jinjuRoutes()).some((route) => route.id === routeId)
        ? variantVehicles(local)
        : ROUTE_VEHICLES_UNAVAILABLE;
    }
    const route = await tagoRoute(routeId);
    const variant = route ? await variantFor(route) : null;
    return variant ? variantVehicles(variant) : ROUTE_VEHICLES_UNAVAILABLE;
  }

  const source = {
    async nearbyStops(
      lat: number,
      lng: number,
      radiusM: number,
    ): Promise<NearbyStopsResponse['items']> {
      if (!isJinjuBusArea(lat, lng)) return [];
      const items = await rows('BusSttnInfoInqireService/getCrdntPrxmtSttnList', {
        gpsLati: String(lat),
        gpsLong: String(lng),
      }).catch((error: unknown) => {
        if (!(error instanceof ArrivalFetchError)) throw error;
        return jinjuStopSnapshot;
      });
      return nearbyJinjuStops(lat, lng, radiusM, items);
    },

    async fetchStation(stationId: string): Promise<TransitStationArrival[]> {
      if (!isTagoStationId(stationId)) throw new ArrivalFetchError('parse');
      const nodeId = stationId.slice(JINJU_STATION_PREFIX.length);
      const items = await rows(
        'ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList',
        {
          cityCode: JINJU_CITY_CODE,
          nodeId,
        },
        arrivalTimeoutMs,
      );
      const arrivals = new Map<string, TransitStationArrival>();
      for (const item of items) {
        const row = record(item);
        const routeId = label(row?.routeid);
        const routeNo = label(row?.routeno);
        const eta = number(row?.arrtime);
        if (
          !/^[A-Za-z0-9_-]{1,40}$/.test(routeId) ||
          !routeNo ||
          label(row?.nodeid) !== nodeId ||
          !Number.isSafeInteger(eta) ||
          eta < 0
        )
          continue;

        const lowFloor = vehicleLowFloor(row?.vehicletp);
        const previous = arrivals.get(routeId);
        const first =
          previous && previous.eta_seconds <= eta
            ? previous
            : {
                route_id: routeId,
                route_no: routeNo,
                direction: null,
                eta_seconds: eta,
                eta_precision: 'seconds' as const,
                low_floor: lowFloor,
              };
        const lowFloorEta = Math.min(
          previous?.low_floor_eta_seconds ?? Infinity,
          lowFloor === true ? eta : Infinity,
        );
        arrivals.set(routeId, {
          ...first,
          low_floor_eta_seconds: Number.isFinite(lowFloorEta) ? lowFloorEta : null,
          ...(Number.isFinite(lowFloorEta) ? { low_floor_eta_precision: 'seconds' as const } : {}),
        });
      }
      if (items.length && arrivals.size === 0) throw new ArrivalFetchError('parse');
      return [...arrivals.values()]
        .sort((a, b) => a.eta_seconds - b.eta_seconds || a.route_id.localeCompare(b.route_id))
        .slice(0, STATION_ARRIVAL_LIMIT);
    },

    async searchRoutes({
      lat,
      lng,
      radius_m,
      query,
    }: BusRoutesSearchRequest): Promise<BusRouteHit[]> {
      if (!isJinjuBusArea(lat, lng)) return [];
      const hits = new Map<string, BusRouteHit>();
      if (/^[A-Za-z]*\d[A-Za-z0-9-]*$/.test(query)) {
        const prefix = query.toLowerCase();
        try {
          const values = await rows(`${TAGO_ROUTE_API}/getRouteNoList`, {
            cityCode: JINJU_CITY_CODE,
            routeNo: query,
          });
          for (const value of values) {
            const route = routeHit(record(value));
            if (route && route.number.toLowerCase().startsWith(prefix)) hits.set(route.id, route);
          }
        } catch (error) {
          if (!(error instanceof ArrivalFetchError)) throw error;
          for (const { variant: _variant, ...route } of await jinjuRoutes()) {
            if (route.number.toLowerCase().startsWith(prefix)) hits.set(route.id, route);
          }
        }
      } else {
        const nearby = await source.nearbyStops(lat, lng, radius_m);
        const stops = nearby.filter((stop) => !query || stop.name.includes(query)).slice(0, 5);
        const stopRoutes = await routesAtStops(stops);
        const first = stopRoutes[0];
        if (
          first?.status === 'rejected' &&
          stopRoutes.every((result) => result.status === 'rejected')
        )
          throw first.reason;
        for (const result of stopRoutes) {
          if (result.status !== 'fulfilled') continue;
          const { station_id, name, lat, lng, distance_m } = result.value.stop;
          for (const route of result.value.routes) {
            if (hits.has(route.id)) continue;
            hits.set(route.id, {
              ...route,
              nearestStop: { station_id, name, lat, lng, distance_m },
            });
          }
        }
      }
      const exact = query.toLowerCase();
      return [...hits.values()]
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
      if (!isTagoRouteId(routeId)) return null;
      const local = localRoute(routeId);
      if (local) return localRouteStops(routeId, local);
      const query = { cityCode: JINJU_CITY_CODE, routeId };
      const [route, items] = await Promise.all([
        tagoRoute(routeId),
        rows(`${TAGO_ROUTE_API}/getRouteAcctoThrghSttnList`, { ...query, numOfRows: '500' }),
      ]);
      if (!route) return null;
      const ordered = new Map<
        number,
        RouteStopsResponse['stops'][number] & { direction: string }
      >();
      for (const item of items) {
        const row = record(item);
        const receivedRouteId = label(row?.routeid);
        if (receivedRouteId && receivedRouteId !== routeId) continue;
        const stationId = `${JINJU_STATION_PREFIX}${label(row?.nodeid)}`;
        const name = label(row?.nodenm);
        const seq = number(row?.nodeord);
        const lat = number(row?.gpslati);
        const lng = number(row?.gpslong);
        if (
          !isTagoStationId(stationId) ||
          !name ||
          !Number.isSafeInteger(seq) ||
          seq < 1 ||
          !validCoordinates(lat, lng)
        )
          continue;
        const existing = ordered.get(seq);
        if (existing && existing.station_id !== stationId) throw new ArrivalFetchError('parse');
        ordered.set(seq, {
          seq,
          station_id: stationId,
          name,
          lat,
          lng,
          turn_point: false,
          direction: label(row?.updowncd),
        });
      }
      if (items.length && !ordered.size) throw new ArrivalFetchError('parse');
      const stops = [...ordered.values()]
        .sort((a, b) => a.seq - b.seq)
        .map(({ direction, ...stop }, index, all) => ({
          ...stop,
          turn_point: index > 0 && all[index - 1]?.direction === '0' && direction === '1',
        }));
      const syncedAt = new Date().toISOString();
      return {
        route_id: route.id,
        route_no: route.number,
        reference_synced_at: syncedAt,
        stops,
        shape: await routeShape(route),
      };
    },

    fetchRouteVehiclePositions(
      routeId: string,
      routeNo?: string,
    ): Promise<RouteVehiclePositionsResponse> {
      if (!isTagoRouteId(routeId)) return Promise.resolve(ROUTE_VEHICLES_UNAVAILABLE);
      if (routeNo) {
        const local = localRoute(routeId);
        if (!JINJU_ROUTE_NO.test(routeNo) || (local && local.routeNo !== routeNo)) {
          return Promise.resolve(ROUTE_VEHICLES_UNAVAILABLE);
        }
        if (!local) return cachedVehicles(`number:${routeNo}`, () => loadVehicleGroup(routeNo));
      }
      return cachedVehicles(`route:${routeId}`, () => loadRouteVehicles(routeId));
    },

    routeVehicleHint(observation: VehicleObservation): JinjuVehicleRouteHint | undefined {
      return vehicleRouteHints.get(observation)?.hint;
    },

    async fetchVehicleRouteShapes(
      routeId: string,
      routeNo?: string,
      observations?: readonly VehicleObservation[],
    ): Promise<JinjuVehicleRouteShape[]> {
      if (!isTagoRouteId(routeId)) return [];
      const local = localRoute(routeId);
      if (routeNo && (!JINJU_ROUTE_NO.test(routeNo) || (local && local.routeNo !== routeNo)))
        return [];

      const variants = new Map<string, JinjuVariant>();
      if (observations) {
        // Fetch only variants present in this position feed. The hints are internal and cannot be
        // reconstructed from the public wire response.
        for (const observation of observations) {
          const entry = vehicleRouteHints.get(observation);
          if (
            entry &&
            (!local || entry.hint.variantId === routeId) &&
            (!routeNo || entry.variant.routeNo === routeNo)
          ) {
            variants.set(entry.hint.variantId, entry.variant);
          }
        }
      } else if (local) {
        if ((await jinjuRoutes()).some((route) => route.id === routeId))
          variants.set(routeId, local);
      } else {
        const route = await tagoRoute(routeId);
        const variant =
          route && (!routeNo || route.number === routeNo) ? await variantFor(route) : null;
        if (variant) variants.set(localRouteId(variant), variant);
      }
      const shapes = await Promise.all(
        [...variants.values()].map((variant) =>
          variantVehicleShapes(variant).catch((error: unknown) => {
            if (error instanceof ArrivalFetchError) return [];
            throw error;
          }),
        ),
      );
      return shapes.flat();
    },
  };
  return source;
}

export type TagoTransitSource = ReturnType<typeof createTagoTransitSource>;
