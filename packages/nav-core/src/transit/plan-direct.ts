export interface StopCandidate {
  station_id: string;
  name: string;
  lat: number;
  lng: number;
  distance_m: number;
}

export interface RouteSeq {
  route_id: string;
  route_no: string;
  stops: { seq: number; station_id: string; name: string; turn_point: boolean }[];
}

export interface DirectCandidate {
  route_id: string;
  route_no: string;
  board: StopCandidate & { seq: number };
  alight: StopCandidate & { seq: number };
  stops_count: number;
  est_ride_min: number;
  direction_name: string;
}

export const MINUTES_PER_STOP = 2;

export function directCandidates(
  boards: StopCandidate[],
  alights: StopCandidate[],
  routes: RouteSeq[],
  minutesPerStop = MINUTES_PER_STOP,
): DirectCandidate[] {
  const out: DirectCandidate[] = [];
  const boardBy = new Map(boards.map((b) => [b.station_id, b]));
  const alightBy = new Map(alights.map((a) => [a.station_id, a]));
  for (const r of routes) {
    const stops = [...r.stops].sort((a, b) => a.seq - b.seq);
    let best: DirectCandidate | null = null;
    for (let i = 0; i < stops.length; i++) {
      const b = boardBy.get(stops[i]!.station_id);
      if (!b) continue;
      for (let j = i + 1; j < stops.length; j++) {
        const a = alightBy.get(stops[j]!.station_id);
        if (!a || a.station_id === b.station_id) continue;
        const count = stops[j]!.seq - stops[i]!.seq;
        const cand: DirectCandidate = {
          route_id: r.route_id,
          route_no: r.route_no,
          board: { ...b, seq: stops[i]!.seq },
          alight: { ...a, seq: stops[j]!.seq },
          stops_count: count,
          est_ride_min: count * minutesPerStop,
          direction_name: directionName(stops, i),
        };
        if (
          !best ||
          cand.stops_count < best.stops_count ||
          (cand.stops_count === best.stops_count &&
            cand.board.distance_m + cand.alight.distance_m <
              best.board.distance_m + best.alight.distance_m)
        ) {
          best = cand;
        }
      }
    }
    if (best) out.push(best);
  }
  return out.sort(
    (x, y) =>
      x.stops_count - y.stops_count ||
      x.board.distance_m + x.alight.distance_m - (y.board.distance_m + y.alight.distance_m) ||
      x.route_no.localeCompare(y.route_no),
  );
}

export function directionName(stops: RouteSeq['stops'], from: number): string {
  for (let k = from + 1; k < stops.length; k++) if (stops[k]!.turn_point) return stops[k]!.name;
  return stops.at(-1)!.name;
}
