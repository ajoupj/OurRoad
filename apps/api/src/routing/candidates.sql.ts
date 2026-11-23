import { CROSSING_COST_M, type AreaEdge, type Queryable, type SnapCandidate } from './area.sql.ts';

export const ORIGIN_VERTEX = -101;
export const DESTINATION_VERTEX = -102;
export const PENALTY_FACTOR = 1.5;
export const MAX_OVERLAP = 0.7;
const MIN_SEGMENT_M = 0.01;

const V_ORIGIN_FORWARD = -11;
const V_ORIGIN_BACKWARD = -12;
const V_DEST_FORWARD = -13;
const V_DEST_BACKWARD = -14;
const V_SAME_EDGE = -15;

export interface GraphEdge {
  id: number;
  source: number;
  target: number;
  cost: number;
  reverseCost: number;
}

export interface PathStep {
  node: number;
  edge: number;
}

export type PathFinder = (
  edges: readonly GraphEdge[],
  from: number,
  to: number,
) => Promise<PathStep[] | null>;

interface Part {
  edgeId: number;
  lengthM: number;
  isCrossing: boolean;
  source: number;
  target: number;
  from?: number;
  to?: number;
}

export interface SearchGraph {
  edges: GraphEdge[];
  parts: Map<number, Part>;
}

export interface Snap extends SnapCandidate {
  edge: AreaEdge;
}

export interface RouteSegment {
  edgeId: number;
  lengthM: number;
  from: number;
  to: number;
  startNode: number;
}

export interface Candidate {
  edgeIds: number[];
  segments: RouteSegment[];
  distanceM: number;
  crossingCount: number;
}

const DIJKSTRA_SQL = `
select node::text as node, edge::text as edge
from pgr_dijkstra(
  format(
    'select (e->>0)::bigint as id, (e->>1)::bigint as source, (e->>2)::bigint as target,'
    ' (e->>3)::float8 as cost, (e->>4)::float8 as reverse_cost'
    ' from jsonb_array_elements(%L::jsonb) as e',
    $1::text
  ),
  $2::bigint, $3::bigint, true
)
where edge <> -1
order by seq`;

export function pgrDijkstraFinder(db: Queryable): PathFinder {
  return async (edges, from, to) => {
    if (edges.length === 0) return null;
    const payload = JSON.stringify(
      edges.map((e) => [e.id, e.source, e.target, e.cost, e.reverseCost]),
    );
    const { rows } = await db.query<{ node: string; edge: string }>(DIJKSTRA_SQL, [
      payload,
      from,
      to,
    ]);
    return rows.length === 0
      ? null
      : rows.map((r) => ({ node: Number(r.node), edge: Number(r.edge) }));
  };
}

const baseCost = (lengthM: number, isCrossing: boolean) =>
  lengthM + (isCrossing ? CROSSING_COST_M : 0);

export function buildSearchGraph(
  edges: Iterable<AreaEdge>,
  origin: Snap,
  destination: Snap,
  weight: (edgeId: number) => number = () => 1,
): SearchGraph {
  const out: GraphEdge[] = [];
  const parts = new Map<number, Part>();
  for (const e of edges) {
    const c = baseCost(e.lengthM, e.isCrossing) * weight(e.id);
    out.push({
      id: e.id,
      source: e.source,
      target: e.target,
      cost: e.forward ? c : -1,
      reverseCost: e.backward ? c : -1,
    });
    parts.set(e.id, {
      edgeId: e.id,
      lengthM: e.lengthM,
      isCrossing: e.isCrossing,
      source: e.source,
      target: e.target,
    });
  }
  const virtual = (
    id: number,
    source: number,
    target: number,
    edge: AreaEdge,
    from: number,
    to: number,
    ok: boolean,
  ) => {
    const lengthM = Math.abs(to - from) * edge.lengthM;
    out.push({
      id,
      source,
      target,
      cost: ok ? baseCost(lengthM, edge.isCrossing) * weight(edge.id) : -1,
      reverseCost: -1,
    });
    parts.set(id, {
      edgeId: edge.id,
      lengthM,
      isCrossing: edge.isCrossing,
      source: edge.source,
      target: edge.target,
      from,
      to,
    });
  };
  const o = origin.edge;
  const d = destination.edge;
  const fo = origin.fraction;
  const fd = destination.fraction;
  virtual(V_ORIGIN_FORWARD, ORIGIN_VERTEX, o.target, o, fo, 1, o.forward);
  virtual(V_ORIGIN_BACKWARD, ORIGIN_VERTEX, o.source, o, fo, 0, o.backward);
  virtual(V_DEST_FORWARD, d.source, DESTINATION_VERTEX, d, 0, fd, d.forward);
  virtual(V_DEST_BACKWARD, d.target, DESTINATION_VERTEX, d, 1, fd, d.backward);
  if (o.id === d.id) {
    virtual(
      V_SAME_EDGE,
      ORIGIN_VERTEX,
      DESTINATION_VERTEX,
      o,
      fo,
      fd,
      fd >= fo ? o.forward : o.backward,
    );
  }
  return { edges: out, parts };
}

export function toCandidate(
  path: readonly PathStep[],
  parts: ReadonlyMap<number, Part>,
): Candidate {
  const segments: (RouteSegment & { isCrossing: boolean })[] = [];
  for (const step of path) {
    const p = parts.get(step.edge);
    if (!p) throw new Error(`path edge ${step.edge} is not in the search graph`);
    const from = p.from ?? (step.node === p.source ? 0 : 1);
    const to = p.to ?? (step.node === p.source ? 1 : 0);
    const last = segments.at(-1);
    if (last && last.edgeId === p.edgeId) {
      last.lengthM += p.lengthM;
      last.to = to;
    } else {
      segments.push({
        edgeId: p.edgeId,
        lengthM: p.lengthM,
        isCrossing: p.isCrossing,
        from,
        to,
        startNode: step.node,
      });
    }
  }
  const kept = segments.filter((s) => s.lengthM >= MIN_SEGMENT_M);
  return {
    edgeIds: kept.map((s) => s.edgeId),
    segments: kept.map(({ isCrossing: _c, ...seg }) => seg),
    distanceM: kept.reduce((n, s) => n + s.lengthM, 0),
    crossingCount: kept.filter((s) => s.isCrossing).length,
  };
}

export function overlapRatio(a: Candidate, b: Candidate): number {
  if (b.distanceM <= 0) return 1;
  const inA = new Set(a.edgeIds);
  const shared = b.segments.filter((s) => inA.has(s.edgeId)).reduce((n, s) => n + s.lengthM, 0);
  return shared / b.distanceM;
}

export async function kCandidates(
  finder: PathFinder,
  graph: SearchGraph,
  k: number,
): Promise<Candidate[]> {
  const factor = new Map<number, number>();
  const kept: Candidate[] = [];
  const maxIterations = k * 4;
  for (let i = 0; i < maxIterations && kept.length < k; i++) {
    const edges =
      factor.size === 0
        ? graph.edges
        : graph.edges.map((e) => {
            const f = factor.get(graph.parts.get(e.id)!.edgeId) ?? 1;
            if (f === 1) return e;
            return {
              ...e,
              cost: e.cost < 0 ? e.cost : e.cost * f,
              reverseCost: e.reverseCost < 0 ? e.reverseCost : e.reverseCost * f,
            };
          });
    const path = await finder(edges, ORIGIN_VERTEX, DESTINATION_VERTEX);
    if (!path) break;
    const cand = toCandidate(path, graph.parts);
    if (cand.edgeIds.length > 0 && kept.every((c) => overlapRatio(c, cand) < MAX_OVERLAP)) {
      kept.push(cand);
    }
    for (const id of new Set(cand.edgeIds)) factor.set(id, (factor.get(id) ?? 1) * PENALTY_FACTOR);
    if (cand.edgeIds.length === 0) break;
  }
  return kept;
}
