import type {
  NearbyStopsResponse,
  NoRouteReason,
  RouteStopsResponse,
  TransitPlan,
  TransitPlanRequest,
  TransitPlansResponse,
  WalkRoute,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import { degreeMargin } from '../platform/geo-box.ts';
import { inRegionSql } from '../routing/area.sql.ts';
import { walkRouteResponse } from '../routing/routes.ts';
import type { WalkPlanner } from '../routing/plan-walk.ts';
import { directCandidates, type RouteSeq, type StopCandidate } from './plan-direct.ts';
import { dropDetours, transferCandidates, type RouteSeqGeo } from './plan-transfer.ts';

export const PLAN_STOP_RADIUS_M = 500;
export const LEG_CONCURRENCY = 3;
const TRANSFER_KEEP = 4;

export function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= n) return;
    const job = queue.shift();
    if (job) job();
  };
  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            next();
          });
      });
      next();
    });
}
export const STALE_REFERENCE_DAYS = 7;
const AT_STOP_M = 10;

const haversineM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};

type PlansBody = Omit<TransitPlansResponse, 'source_mode'>;

export function createTransitPlanService(deps: {
  pool: Pool;
  planner: WalkPlanner;
  now?: () => Date;
}) {
  const { pool, planner } = deps;
  const now = deps.now ?? (() => new Date());

  async function nearby(
    lat: number,
    lng: number,
    radius: number,
  ): Promise<NearbyStopsResponse['items']> {
    const box = degreeMargin(radius, lat);
    const { rows } = await pool.query<{
      station_id: string;
      name: string;
      mobile_no: string | null;
      lat: number;
      lng: number;
      distance_m: number;
      route_count: number;
    }>(
      `with p as (select st_setsrid(st_makepoint($1, $2), 4326) as g)
       select s.station_id, s.name, s.mobile_no, st_y(s.geom) as lat, st_x(s.geom) as lng,
              round(st_distance(s.geom::geography, p.g::geography))::int as distance_m,
              (select count(distinct rs.route_id) from core.bus_route_station rs where rs.station_id = s.station_id)::int as route_count
         from core.bus_station s, p
        where s.geom && st_expand(p.g, $4, $5)
          and st_dwithin(s.geom::geography, p.g::geography, $3)
        order by distance_m, s.station_id
        limit 20`,
      [lng, lat, radius, box.dLng, box.dLat],
    );
    return rows;
  }

  async function inServiceArea(p: { lat: number; lng: number }): Promise<boolean> {
    const { rowCount } = await pool.query(
      `select 1 from core.region r where r.is_active and r.boundary is not null
         and ${inRegionSql('$1', '$2')} limit 1`,
      [p.lng, p.lat],
    );
    return (rowCount ?? 0) > 0;
  }

  async function routesNear(boardIds: string[], alightIds: string[]) {
    const { rows } = await pool.query<{
      route_id: string;
      route_no: string;
      synced_at: Date;
      stops: {
        seq: number;
        station_id: string;
        name: string;
        lat: number;
        lng: number;
        turn_point: boolean;
      }[];
    }>(
      `select r.route_id, r.route_no, r.synced_at,
              json_agg(json_build_object('seq', rs.seq, 'station_id', rs.station_id, 'name', s.name,
                                         'lat', st_y(s.geom), 'lng', st_x(s.geom), 'turn_point', rs.turn_point)
                       order by rs.seq) as stops
         from core.bus_route r
         join core.bus_route_station rs on rs.route_id = r.route_id
         join core.bus_station s on s.station_id = rs.station_id
        where r.route_id in (select route_id from core.bus_route_station where station_id = any($1::text[]))
           or r.route_id in (select route_id from core.bus_route_station where station_id = any($2::text[]))
        group by r.route_id, r.route_no, r.synced_at
        order by r.route_id`,
      [boardIds, alightIds],
    );
    return rows;
  }

  async function walkLeg(
    body: TransitPlanRequest,
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
    requestId: string,
  ): Promise<{
    walk: WalkRoute | null;
    status: NoRouteReason | null;
    minutes: number;
    demo: boolean;
  }> {
    if (haversineM(from, to) < AT_STOP_M)
      return { walk: null, status: null, minutes: 0, demo: false };
    const { response } = await walkRouteResponse(
      planner,
      {
        origin: { lat: from.lat, lng: from.lng },
        destination: { lat: to.lat, lng: to.lng },
        constraints: body.constraints,
        preferences: body.preferences,
        voice_guidance: body.voice_guidance,
        max_alternatives: 1,
        ...(body.min_width_m !== undefined ? { min_width_m: body.min_width_m } : {}),
        ...(body.pace ? { pace: body.pace } : {}),
        ...(body.level ? { level: body.level } : {}),
        ...(body.client_policy_version
          ? { client_policy_version: body.client_policy_version }
          : {}),
      },
      requestId,
    );
    const r = response.routes[0];
    if (r && r.distance_m > 0)
      return {
        walk: r,
        status: null,
        minutes: Math.ceil(r.duration_s / 60),
        demo: response.demo_network,
      };
    return { walk: null, status: response.no_route_reason, minutes: 0, demo: false };
  }

  async function plans(body: TransitPlanRequest, requestId: string): Promise<PlansBody> {
    const policy = await planner.policy.get();
    const empty = (reason: TransitPlansResponse['no_plan_reason']): PlansBody => ({
      policy_version: policy.version,
      plans: [],
      no_plan_reason: reason,
      demo_network: false,
    });
    const [originIn, destinationIn] = await Promise.all([
      inServiceArea(body.origin),
      inServiceArea(body.destination),
    ]);
    if (!originIn || !destinationIn) return empty('OUT_OF_SERVICE_AREA');
    const toCand = (x: NearbyStopsResponse['items'][number]): StopCandidate => ({
      station_id: x.station_id,
      name: x.name,
      lat: x.lat,
      lng: x.lng,
      distance_m: x.distance_m,
    });
    const [boardRows, alightRows] = await Promise.all([
      nearby(body.origin.lat, body.origin.lng, PLAN_STOP_RADIUS_M),
      nearby(body.destination.lat, body.destination.lng, PLAN_STOP_RADIUS_M),
    ]);
    const boards = boardRows.map(toCand);
    const alights = alightRows.map(toCand);
    if (boards.length === 0 || alights.length === 0) return empty('NO_DIRECT_ROUTE');
    const near = await routesNear(
      boards.map((b) => b.station_id),
      alights.map((a) => a.station_id),
    );
    const seqs: RouteSeq[] = near.map((r) => ({
      route_id: r.route_id,
      route_no: r.route_no,
      stops: r.stops.map(({ seq, station_id, name, turn_point }) => ({
        seq,
        station_id,
        name,
        turn_point,
      })),
    }));
    const geo: RouteSeqGeo[] = near.map((r) => ({
      route_id: r.route_id,
      route_no: r.route_no,
      stops: r.stops,
    }));
    const cands = directCandidates(boards, alights, seqs);
    const transfers = transferCandidates(boards, alights, geo, { limit: 8 });
    if (cands.length === 0 && transfers.length === 0) return empty('NO_DIRECT_ROUTE');
    const used = new Set([
      ...cands.map((c) => c.route_id),
      ...transfers.flatMap((c) => [c.first.route_id, c.second.route_id]),
    ]);
    const oldest = Math.min(
      ...near.filter((r) => used.has(r.route_id)).map((r) => r.synced_at.getTime()),
    );
    if (now().getTime() - oldest > STALE_REFERENCE_DAYS * 86_400_000)
      return empty('REFERENCE_DATA_STALE');

    const legCache = new Map<string, ReturnType<typeof walkLeg>>();
    const run = limiter(LEG_CONCURRENCY);
    const leg = (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => {
      const key = `${from.lat},${from.lng}>${to.lat},${to.lng}`;
      let v = legCache.get(key);
      if (!v) {
        v = run(() => walkLeg(body, from, to, requestId));
        v.catch(() => undefined);
        legCache.set(key, v);
      }
      return v;
    };

    type Scored = TransitPlan & { _ok: boolean; _total: number; _demo: boolean };
    const station = (x: StopCandidate & { seq: number }): TransitPlan['board_station'] => ({
      station_id: x.station_id,
      name: x.name,
      lat: x.lat,
      lng: x.lng,
      seq: x.seq,
      distance_m: Math.round(x.distance_m),
    });
    const directWork = Promise.all(
      cands.slice(0, body.max_plans * 2).map(async (c): Promise<Scored> => {
        const [access, egress] = await Promise.all([
          leg(body.origin, c.board),
          leg(c.alight, body.destination),
        ]);
        return {
          plan_id: `tp_${c.route_id}_${c.board.seq}_${c.alight.seq}`,
          route_id: c.route_id,
          route_no: c.route_no,
          direction_name: c.direction_name,
          board_station: station(c.board),
          alight_station: station(c.alight),
          stops_count: c.stops_count,
          est_ride_min: c.est_ride_min,
          access_walk: access.walk,
          access_status: access.status,
          egress_walk: egress.walk,
          egress_status: egress.status,
          low_floor_hint: 'UNKNOWN',
          note_key: 'transit.estimate_only',
          transfer: null,
          _ok: access.status === null,
          _demo: access.demo || egress.demo,
          _total: access.minutes + c.est_ride_min + egress.minutes,
        };
      }),
    );
    directWork.catch(() => undefined);
    const transferred: Scored[] = [];
    for (
      let i = 0;
      i < transfers.length && transferred.length < TRANSFER_KEEP;
      i += LEG_CONCURRENCY
    ) {
      const wave = transfers.slice(i, i + LEG_CONCURRENCY);
      const betweens = await Promise.all(wave.map((c) => leg(c.first.alight, c.second.board)));
      const usable = wave
        .map((c, k) => ({ c, between: betweens[k]! }))
        .filter((x) => x.between.status === null)
        .slice(0, TRANSFER_KEEP - transferred.length);
      const built = await Promise.all(
        usable.map(async ({ c, between }): Promise<Scored> => {
          const [access, egress] = await Promise.all([
            leg(body.origin, c.first.board),
            leg(c.second.alight, body.destination),
          ]);
          return {
            plan_id: `tp_${c.first.route_id}_${c.first.board.seq}_${c.first.alight.seq}__${c.second.route_id}_${c.second.board.seq}_${c.second.alight.seq}`,
            route_id: c.first.route_id,
            route_no: c.first.route_no,
            direction_name: c.first.direction_name,
            board_station: station(c.first.board),
            alight_station: station(c.first.alight),
            stops_count: c.first.stops_count,
            est_ride_min: c.first.est_ride_min,
            access_walk: access.walk,
            access_status: access.status,
            egress_walk: egress.walk,
            egress_status: egress.status,
            low_floor_hint: 'UNKNOWN',
            note_key: 'transit.estimate_only',
            transfer: {
              route_id: c.second.route_id,
              route_no: c.second.route_no,
              direction_name: c.second.direction_name,
              board_station: station(c.second.board),
              alight_station: station(c.second.alight),
              stops_count: c.second.stops_count,
              est_ride_min: c.second.est_ride_min,
              walk: between.walk,
              walk_m: c.transfer_m,
            },
            _ok: access.status === null,
            _demo: access.demo || egress.demo || between.demo,
            _total:
              access.minutes +
              c.first.est_ride_min +
              between.minutes +
              c.second.est_ride_min +
              egress.minutes,
          };
        }),
      );
      transferred.push(...built);
    }
    const direct = await directWork;
    const rank = (a: Scored, b: Scored) =>
      Number(b._ok) - Number(a._ok) || a._total - b._total || a.stops_count - b.stops_count;
    direct.sort(rank);
    const kept = dropDetours(direct, transferred).sort(rank);
    const pickedDirect = direct.slice(0, body.max_plans);
    const pickedTransfer = kept.slice(0, pickedDirect.length > 0 ? 2 : 3);
    const picked = [...pickedDirect, ...pickedTransfer];
    if (picked.length === 0) return empty('NO_DIRECT_ROUTE');
    const top = picked.map(({ _ok, _total, _demo, ...p }) => p);
    return {
      policy_version: policy.version,
      plans: top,
      demo_network: picked.some((p) => p._demo),
      no_plan_reason: [...direct, ...transferred].some((p) => p._ok) ? null : 'ACCESS_ALL_VIOLATE',
    };
  }

  async function routeStops(routeId: string): Promise<RouteStopsResponse | null> {
    const { rows } = await pool.query<{
      route_no: string;
      synced_at: Date;
      stops: RouteStopsResponse['stops'];
    }>(
      `select r.route_no, max(rs.synced_at) as synced_at,
              json_agg(json_build_object('seq', rs.seq, 'station_id', rs.station_id, 'name', s.name,
                                         'lat', st_y(s.geom), 'lng', st_x(s.geom), 'turn_point', rs.turn_point)
                       order by rs.seq) as stops
         from core.bus_route r
         join core.bus_route_station rs on rs.route_id = r.route_id
         join core.bus_station s on s.station_id = rs.station_id
        where r.route_id = $1
        group by r.route_no`,
      [routeId],
    );
    const r = rows[0];
    if (!r) return null;
    const shape = await pool.query<{ coords: [number, number][]; synced_at: Date }>(
      `select (st_asgeojson(geom, 6)::json -> 'coordinates') as coords, synced_at
         from core.bus_route_shape where route_id = $1`,
      [routeId],
    );
    const sh = shape.rows[0];
    return {
      route_id: routeId,
      route_no: r.route_no,
      reference_synced_at: r.synced_at.toISOString(),
      stops: r.stops,
      shape: sh ? { coordinates: sh.coords, synced_at: sh.synced_at.toISOString() } : null,
    };
  }

  return { nearby, plans, routeStops };
}
