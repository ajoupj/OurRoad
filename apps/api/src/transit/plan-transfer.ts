import { directionName, MINUTES_PER_STOP, type StopCandidate } from './plan-direct.ts';

export const TRANSFER_MAX_M = 150;
export const TRANSFER_DETOUR_MAX_MIN = 15;

export function dropDetours<T extends { _total: number }>(
  direct: readonly T[],
  transferred: readonly T[],
  maxMin: number = TRANSFER_DETOUR_MAX_MIN,
): T[] {
  const all = [...direct, ...transferred];
  if (all.length === 0) return [];
  const best = Math.min(...all.map((p) => p._total));
  return transferred.filter((p) => p._total - best <= maxMin);
}
const WALK_PENALTY_PER_M = 20;
const candScore = (c: TransferCandidate) =>
  (c.first.stops_count + c.second.stops_count) * 1000 +
  c.transfer_m * WALK_PENALTY_PER_M +
  (c.first.board.distance_m + c.second.alight.distance_m) / 1000;

export interface GeoStop {
  seq: number;
  station_id: string;
  name: string;
  lat: number;
  lng: number;
  turn_point: boolean;
}

export interface RouteSeqGeo {
  route_id: string;
  route_no: string;
  stops: GeoStop[];
}

export interface Leg {
  route_id: string;
  route_no: string;
  direction_name: string;
  board: StopCandidate & { seq: number };
  alight: StopCandidate & { seq: number };
  stops_count: number;
  est_ride_min: number;
}

export interface TransferCandidate {
  first: Leg;
  second: Leg;
  transfer_m: number;
}

export const haversineM = (
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number => {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};

interface Half {
  route: RouteSeqGeo;
  sorted: GeoStop[];
  end: StopCandidate & { idx: number };
  mid: GeoStop & { idx: number };
  stops: number;
}

function firstHalves(boards: StopCandidate[], routes: RouteSeqGeo[]): Half[] {
  const boardBy = new Map(boards.map((b) => [b.station_id, b]));
  const best = new Map<string, Half>();
  for (const route of routes) {
    const sorted = [...route.stops].sort((a, b) => a.seq - b.seq);
    for (let i = 0; i < sorted.length; i++) {
      const b = boardBy.get(sorted[i]!.station_id);
      if (!b) continue;
      for (let j = i + 1; j < sorted.length; j++) {
        const mid = sorted[j]!;
        if (mid.station_id === b.station_id) continue;
        const stops = mid.seq - sorted[i]!.seq;
        const key = `${route.route_id}|${mid.station_id}`;
        const prev = best.get(key);
        if (
          !prev ||
          stops < prev.stops ||
          (stops === prev.stops && b.distance_m < prev.end.distance_m)
        )
          best.set(key, { route, sorted, end: { ...b, idx: i }, mid: { ...mid, idx: j }, stops });
      }
    }
  }
  return [...best.values()];
}

function secondHalves(alights: StopCandidate[], routes: RouteSeqGeo[]): Half[] {
  const alightBy = new Map(alights.map((a) => [a.station_id, a]));
  const best = new Map<string, Half>();
  for (const route of routes) {
    const sorted = [...route.stops].sort((a, b) => a.seq - b.seq);
    for (let l = 0; l < sorted.length; l++) {
      const a = alightBy.get(sorted[l]!.station_id);
      if (!a) continue;
      for (let k = 0; k < l; k++) {
        const mid = sorted[k]!;
        if (mid.station_id === a.station_id) continue;
        const stops = sorted[l]!.seq - mid.seq;
        const key = `${route.route_id}|${mid.station_id}`;
        const prev = best.get(key);
        if (
          !prev ||
          stops < prev.stops ||
          (stops === prev.stops && a.distance_m < prev.end.distance_m)
        )
          best.set(key, { route, sorted, end: { ...a, idx: l }, mid: { ...mid, idx: k }, stops });
      }
    }
  }
  return [...best.values()];
}

const CELL = 0.002;
const cellOf = (p: { lat: number; lng: number }) =>
  `${Math.floor(p.lat / CELL)}:${Math.floor(p.lng / CELL)}`;

export function transferCandidates(
  boards: StopCandidate[],
  alights: StopCandidate[],
  routes: RouteSeqGeo[],
  opts: { maxTransferM?: number; minutesPerStop?: number; limit?: number } = {},
): TransferCandidate[] {
  const maxM = opts.maxTransferM ?? TRANSFER_MAX_M;
  const mps = opts.minutesPerStop ?? MINUTES_PER_STOP;
  const firsts = firstHalves(boards, routes);
  const seconds = secondHalves(alights, routes);
  const grid = new Map<string, Half[]>();
  for (const s of seconds) {
    const key = cellOf(s.mid);
    const list = grid.get(key);
    if (list) list.push(s);
    else grid.set(key, [s]);
  }
  const bestPair = new Map<string, { f: Half; s: Half; m: number }>();
  const score = (f: Half, s: Half, m: number) =>
    (f.stops + s.stops) * 1000 +
    m * WALK_PENALTY_PER_M +
    (f.end.distance_m + s.end.distance_m) / 1000;
  for (const f of firsts) {
    const ci = Math.floor(f.mid.lat / CELL);
    const cj = Math.floor(f.mid.lng / CELL);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        for (const s of grid.get(`${ci + di}:${cj + dj}`) ?? []) {
          if (s.route.route_id === f.route.route_id) continue;
          const m =
            s.mid.station_id === f.mid.station_id ? 0 : Math.round(haversineM(f.mid, s.mid));
          if (m > maxM) continue;
          const key = `${f.route.route_id}|${s.route.route_id}`;
          const prev = bestPair.get(key);
          if (!prev || score(f, s, m) < score(prev.f, prev.s, prev.m))
            bestPair.set(key, { f, s, m });
        }
      }
  }
  const asStop = (g: GeoStop, distance: number) => ({
    station_id: g.station_id,
    name: g.name,
    lat: g.lat,
    lng: g.lng,
    distance_m: distance,
    seq: g.seq,
  });
  const out: TransferCandidate[] = [...bestPair.values()].map(({ f, s, m }) => ({
    transfer_m: m,
    first: {
      route_id: f.route.route_id,
      route_no: f.route.route_no,
      direction_name: directionName(f.sorted, f.end.idx),
      board: { ...f.end, seq: f.sorted[f.end.idx]!.seq },
      alight: asStop(f.mid, 0),
      stops_count: f.stops,
      est_ride_min: f.stops * mps,
    },
    second: {
      route_id: s.route.route_id,
      route_no: s.route.route_no,
      direction_name: directionName(s.sorted, s.mid.idx),
      board: asStop(s.mid, m),
      alight: { ...s.end, seq: s.sorted[s.end.idx]!.seq },
      stops_count: s.stops,
      est_ride_min: s.stops * mps,
    },
  }));
  for (const c of out) {
    delete (c.first.board as { idx?: number }).idx;
    delete (c.second.alight as { idx?: number }).idx;
  }
  return out
    .sort(
      (x, y) =>
        candScore(x) - candScore(y) ||
        `${x.first.route_no}${x.second.route_no}`.localeCompare(
          `${y.first.route_no}${y.second.route_no}`,
        ),
    )
    .slice(0, opts.limit ?? 10);
}
