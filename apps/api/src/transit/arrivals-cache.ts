import {
  STATION_ARRIVAL_LIMIT,
  type ArrivalStatus,
  type TransitStationArrivalsResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { ArrivalSource } from './gbis-client.ts';
import { ArrivalFetchError } from './provider-http.ts';
import { isTagoStationId, type TagoTransitSource } from './tago.ts';
import {
  decideStatus,
  isFrozen,
  isStable,
  updateHistory,
  type ArrivalObs,
  type FailKind,
  type PlateHistory,
} from './stability.ts';

export interface TransitSettings {
  ttlS: number;
  pollAfterS: number;
  slowPollAfterS: number;
  dailyLimit: number;
}

export interface ArrivalsResponseBody {
  status: ArrivalStatus;
  fetched_at: string | null;
  source_time: string | null;
  source_age_s: number | null;
  poll_after_s: number;
  arrivals: (ArrivalObs & { stable: boolean })[];
}

interface Payload {
  arrivals: ArrivalObs[];
  source_time: string | null;
  no_service: boolean;
  last_fail: FailKind | null;
}

interface Row {
  fetched_at: Date;
  last_success_at: Date | null;
  payload: Payload | null;
  history: PlateHistory[];
  fail_count: number;
}

export type OpsAlert = (event: string, fields: Record<string, unknown>) => void;

const koreaDay = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const STATION_CACHE_LIMIT = 256;
const STATION_CACHE_MAX_AGE_S = 15;
type StationSnapshot = { checkedAt: number; response: TransitStationArrivalsResponse };

export function createArrivalsService(deps: {
  pool: Pool;
  source: ArrivalSource | null;
  tago?: TagoTransitSource | null;
  allowUnlistedStation?: ((stationId: string) => boolean) | undefined;
  settings: TransitSettings;
  now?: () => Date;
  alert?: OpsAlert;
}) {
  const { pool, source, settings } = deps;
  const now = deps.now ?? (() => new Date());
  const alert = deps.alert ?? (() => undefined);
  const inflight = new Map<string, Promise<void>>();
  const stationCache = new Map<string, StationSnapshot>();
  const stationInflight = new Map<string, Promise<TransitStationArrivalsResponse>>();

  async function callsToday(at: Date): Promise<number> {
    const { rows } = await pool.query<{ calls: number }>(
      'select calls from ops.transit_call_daily where day = $1',
      [koreaDay(at)],
    );
    return rows[0]?.calls ?? 0;
  }

  async function countCall(at: Date): Promise<void> {
    const day = koreaDay(at);
    const { rows } = await pool.query<{ calls: number; alerted_at: Date | null }>(
      `insert into ops.transit_call_daily (day, calls) values ($1, 1)
       on conflict (day) do update set calls = ops.transit_call_daily.calls + 1
         where ops.transit_call_daily.calls < $2
       returning calls, alerted_at`,
      [day, settings.dailyLimit],
    );
    const r = rows[0];
    if (!r) throw new ArrivalFetchError('quota');
    if (r.calls >= settings.dailyLimit * 0.8 && !r.alerted_at) {
      const set = await pool.query(
        'update ops.transit_call_daily set alerted_at = now() where day = $1 and alerted_at is null',
        [day],
      );
      if (set.rowCount) alert('ops_alert', { reason: 'gbis_quota_80', limit: settings.dailyLimit });
    }
  }

  async function read(stationId: string, routeId: string): Promise<Row | null> {
    const { rows } = await pool.query<Row>(
      `select fetched_at, last_success_at, payload, history, fail_count
         from ops.transit_arrival_cache where station_id = $1 and route_id = $2`,
      [stationId, routeId],
    );
    return rows[0] ?? null;
  }

  async function refresh(
    stationId: string,
    routeId: string,
    cacheRouteId: string,
    staOrder: number | undefined,
    prev: Row | null,
  ): Promise<void> {
    const at = now();
    let payload: Payload;
    let history = prev?.history ?? [];
    let lastSuccess = prev?.last_success_at ?? null;
    let failCount = prev?.fail_count ?? 0;
    try {
      if (!source) throw new ArrivalFetchError('http');
      const r = await source.fetch({ stationId, routeId, staOrder }, () => countCall(now()));
      history = updateHistory(history, r.arrivals, at);
      payload = {
        arrivals: r.arrivals,
        source_time: r.sourceTime ? r.sourceTime.toISOString() : null,
        no_service: r.noService,
        last_fail: null,
      };
      lastSuccess = at;
      failCount = 0;
    } catch (e) {
      const kind: FailKind = e instanceof ArrivalFetchError ? e.kind : 'http';
      if (kind === 'key') alert('ops_alert', { reason: 'gbis_key_error' });
      if (kind === 'quota') alert('ops_alert', { reason: 'gbis_upstream_quota' });
      payload = {
        ...(prev?.payload ?? { arrivals: [], source_time: null, no_service: false }),
        last_fail: kind,
      };
      failCount += 1;
    }
    await pool.query(
      `insert into ops.transit_arrival_cache (station_id, route_id, fetched_at, last_success_at, payload, history, fail_count)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (station_id, route_id) do update set fetched_at = excluded.fetched_at,
         last_success_at = excluded.last_success_at, payload = excluded.payload, history = excluded.history,
         fail_count = excluded.fail_count`,
      [
        stationId,
        cacheRouteId,
        at,
        lastSuccess,
        JSON.stringify(payload),
        JSON.stringify(history),
        failCount,
      ],
    );
  }

  async function get(q: {
    stationId: string;
    routeId: string;
    staOrder?: number;
  }): Promise<ArrivalsResponseBody> {
    // Route IDs cannot contain colons. A numbered stop uses a separate cache
    // entry so the opposite direction never supplies an arrival.
    const cacheRouteId = q.staOrder === undefined ? q.routeId : `${q.routeId}:${q.staOrder}`;
    const key = `${q.stationId}\u0000${cacheRouteId}`;
    let row = await read(q.stationId, cacheRouteId);
    const fresh = row && (now().getTime() - row.fetched_at.getTime()) / 1000 < settings.ttlS;
    if (!fresh) {
      let p = inflight.get(key);
      if (!p) {
        p = refresh(q.stationId, q.routeId, cacheRouteId, q.staOrder, row).finally(() =>
          inflight.delete(key),
        );
        inflight.set(key, p);
      }
      await p;
      row = await read(q.stationId, cacheRouteId);
    }
    const at = now();
    const payload = row?.payload ?? null;
    const sourceTime = payload?.source_time ? new Date(payload.source_time) : null;
    const arrivals = payload?.arrivals ?? [];
    const history = row?.history ?? [];
    const status = decideStatus({
      now: at,
      lastSuccessAt: row?.last_success_at ?? null,
      failCount: row?.fail_count ?? 1,
      lastFail: payload?.last_fail ?? null,
      noService: payload?.no_service ?? false,
      frozen: isFrozen(arrivals, history, sourceTime, at),
    });
    const nearQuota = (await callsToday(at)) >= settings.dailyLimit * 0.8;
    const basis = sourceTime ?? row?.last_success_at ?? null;
    return {
      status,
      fetched_at: row?.last_success_at ? row.last_success_at.toISOString() : null,
      source_time: sourceTime ? sourceTime.toISOString() : null,
      source_age_s: basis ? Math.max(0, Math.round((at.getTime() - basis.getTime()) / 1000)) : null,
      poll_after_s: status !== 'OK' || nearQuota ? settings.slowPollAfterS : settings.pollAfterS,
      arrivals:
        status === 'SOURCE_ERROR' || status === 'NO_SERVICE'
          ? []
          : arrivals.map((a) => ({
              ...a,
              stable: status === 'OK' && isStable(history.find((h) => h.plate === a.plate_no)),
            })),
    };
  }

  const unavailable = (stationId: string): TransitStationArrivalsResponse => ({
    station_id: stationId,
    status: 'unavailable',
    fetched_at: null,
    poll_after_s: settings.slowPollAfterS,
    items: [],
  });

  function rememberStation(
    response: TransitStationArrivalsResponse,
  ): TransitStationArrivalsResponse {
    const id = response.station_id;
    stationCache.delete(id);
    stationCache.set(id, { checkedAt: now().getTime(), response });
    if (stationCache.size > STATION_CACHE_LIMIT) {
      const oldest = stationCache.keys().next().value;
      if (oldest !== undefined) stationCache.delete(oldest);
    }
    return response;
  }

  async function refreshStation(stationId: string): Promise<TransitStationArrivalsResponse> {
    const provider = isTagoStationId(stationId) ? 'tago' : 'gbis';
    const fetchStation =
      provider === 'tago'
        ? deps.tago?.fetchStation
        : source?.mode === 'live'
          ? source.fetchStation
          : undefined;
    if (!fetchStation) return unavailable(stationId);
    try {
      if (provider === 'gbis' && !deps.allowUnlistedStation?.(stationId)) {
        const known = await pool.query('select 1 from core.bus_station where station_id = $1', [
          stationId,
        ]);
        if (!known.rowCount) return unavailable(stationId);
      }
      const arrivals = await fetchStation(stationId, () => countCall(now()));
      const at = now();
      const nearQuota = provider === 'gbis' && (await callsToday(at)) >= settings.dailyLimit * 0.8;
      const entries = { station_id: stationId, fetched_at: at.toISOString() };
      if (arrivals.length === 0) {
        return rememberStation({
          ...entries,
          status: 'none',
          poll_after_s: settings.slowPollAfterS,
          items: [],
        });
      }
      return rememberStation({
        ...entries,
        status: 'live',
        poll_after_s: nearQuota ? settings.slowPollAfterS : settings.pollAfterS,
        items: arrivals.slice(0, STATION_ARRIVAL_LIMIT),
      });
    } catch (error) {
      const kind = error instanceof ArrivalFetchError ? error.kind : 'http';
      if (kind === 'key') alert('ops_alert', { reason: `${provider}_key_error` });
      if (kind === 'quota') alert('ops_alert', { reason: `${provider}_upstream_quota` });
      return rememberStation(unavailable(stationId));
    }
  }

  async function getStation(stationId: string): Promise<TransitStationArrivalsResponse> {
    const stored = stationCache.get(stationId);
    if (stored) {
      const ageS = (now().getTime() - stored.checkedAt) / 1000;
      if (ageS >= 0 && ageS < Math.min(settings.ttlS, STATION_CACHE_MAX_AGE_S))
        return stored.response;
    }
    let pending = stationInflight.get(stationId);
    if (!pending) {
      pending = refreshStation(stationId).finally(() => stationInflight.delete(stationId));
      stationInflight.set(stationId, pending);
    }
    return pending;
  }

  return { get, getStation };
}
