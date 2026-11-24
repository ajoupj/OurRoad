import {
  CONDITION_VIOLATION_MAX,
  DEFAULT_CLIENT_POLICY,
  UNVERIFIED_SPAN_COORDS_MAX,
  UNVERIFIED_SPAN_MAX,
  WalkRouteRequest,
  type ConstraintKey,
  type ConditionViolation,
  type NoRouteReason,
  type UnverifiedAttribute,
  type UnverifiedSummary,
  type WalkRoute,
  type WalkRouteRequestInput,
  type WalkRouteResponse,
} from '@modu/contracts';
import {
  buildManeuvers,
  dist,
  localFrame,
  projectOnSegment,
  shortestIndexedPath,
  type LatLng,
  type ManeuverSegment,
} from '@modu/nav-core';
import { containsOfflinePoint, OfflineEdgeFlag, type OfflineWalkingGraph } from './pack.ts';
import { environmentForEdges, prioritizeEnvironmentRoutes } from './environment.ts';

// The dated policy identifier distinguishes local responses from the online API.
export const OFFLINE_POLICY_VERSION = '2026-11-21.0';
export const OFFLINE_NETWORK_DATE = '2026-11-21';
const OFFLINE_ID_MARKER = '0FF11NE';
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SNAP_RADIUS_M = 50;
const SNAP_TIE_M = 6;
const MAX_SNAPS = 12;
const CONNECTOR_THRESHOLD_M = 5;
const METRES_PER_DEGREE = 111_195;
const ALTERNATIVE_PENALTY = 1.5;
const MAX_ALTERNATIVE_OVERLAP = 0.7;

type Point = [lng: number, lat: number];

export function isOfflineRouteId(id: string): boolean {
  return id.startsWith(`rt_${OFFLINE_ID_MARKER}`);
}

function localId(prefix: 'req' | 'rt', at: Date): string {
  let time = Math.max(0, at.getTime());
  let stamp = '';
  for (let i = 0; i < 9; i++) {
    stamp = CROCKFORD[time % 32] + stamp;
    time = Math.floor(time / 32);
  }
  let random = '';
  for (let i = 0; i < 10; i++) random += CROCKFORD[Math.floor(Math.random() * 32)];
  return `${prefix}_${OFFLINE_ID_MARKER}${stamp}${random}`;
}

interface Snap {
  edge: number;
  fraction: number;
  distance: number;
}

function nearestSnaps(graph: OfflineWalkingGraph, point: LatLng): Snap[] {
  const latMargin = SNAP_RADIUS_M / METRES_PER_DEGREE;
  const lngMargin = latMargin / Math.cos((point.lat * Math.PI) / 180);
  const maxLng = point.lng + lngMargin;
  const minLng = point.lng - lngMargin;
  const maxLat = point.lat + latMargin;
  const minLat = point.lat - latMargin;
  const frame = localFrame(point);
  const candidates: Snap[] = [];
  for (let edge = 0; edge < graph.edgeCount; edge++) {
    const from = graph.edgeFrom(edge);
    const to = graph.edgeTo(edge);
    const lngA = graph.nodeLng(from);
    const lngB = graph.nodeLng(to);
    if ((lngA < minLng && lngB < minLng) || (lngA > maxLng && lngB > maxLng)) continue;
    const latA = graph.nodeLat(from);
    const latB = graph.nodeLat(to);
    if ((latA < minLat && latB < minLat) || (latA > maxLat && latB > maxLat)) continue;
    if (lngA === lngB && latA === latB) continue;
    const a = frame.toXY({ lng: lngA, lat: latA });
    const b = frame.toXY({ lng: lngB, lat: latB });
    const { t, d } = projectOnSegment({ x: 0, y: 0 }, a, b);
    if (d <= SNAP_RADIUS_M) candidates.push({ edge, fraction: t, distance: d });
  }
  candidates.sort((a, b) => a.distance - b.distance || a.edge - b.edge);
  const best = candidates[0];
  return best
    ? candidates.slice(0, MAX_SNAPS).filter((snap) => snap.distance <= best.distance + SNAP_TIE_M)
    : [];
}

interface Part {
  edge: number;
  from: number;
  to: number;
}

interface VirtualArc extends Part {
  id: number;
  target: number;
  cost: number;
  origin?: Snap;
  destination?: Snap;
}

interface Path {
  parts: Part[];
  origin: Snap;
  destination: Snap;
}

function search(
  graph: OfflineWalkingGraph,
  origin: Snap[],
  destination: Snap[],
  allowed: (edge: number) => boolean,
  costOf: (edge: number) => number = (edge) => graph.edgeLengthM(edge),
): Path | null {
  const source = graph.nodeCount;
  const target = source + 1;
  const arcs = new Map<number, VirtualArc[]>();
  const virtualEdges: VirtualArc[] = [];
  const addArc = (node: number, arc: Omit<VirtualArc, 'id' | 'cost'>) => {
    const id = graph.edgeCount + virtualEdges.length;
    const cost =
      (arc.to - arc.from) * costOf(arc.edge) +
      2 * ((arc.origin?.distance ?? 0) + (arc.destination?.distance ?? 0));
    const full = { ...arc, id, cost };
    virtualEdges.push(full);
    const outgoing = arcs.get(node);
    if (outgoing) outgoing.push(full);
    else arcs.set(node, [full]);
  };
  const beginnings = origin.filter((snap) => allowed(snap.edge));
  const endings = destination.filter((snap) => allowed(snap.edge));
  if (!beginnings.length || !endings.length) return null;

  for (const snap of beginnings) {
    const { edge, fraction } = snap;
    addArc(source, { edge, from: fraction, to: 1, target: graph.edgeTo(edge), origin: snap });
    if (fraction === 0) {
      addArc(source, { edge, from: 0, to: 0, target: graph.edgeFrom(edge), origin: snap });
    }
    for (const end of endings) {
      if (end.edge === edge && end.fraction >= fraction) {
        addArc(source, {
          edge,
          from: fraction,
          to: end.fraction,
          target,
          origin: snap,
          destination: end,
        });
      }
    }
  }
  for (const snap of endings) {
    const { edge, fraction } = snap;
    addArc(graph.edgeFrom(edge), { edge, from: 0, to: fraction, target, destination: snap });
    if (fraction === 1) {
      addArc(graph.edgeTo(edge), { edge, from: 1, to: 1, target, destination: snap });
    }
  }

  const path = shortestIndexedPath(graph.nodeCount + 2, source, target, (node, visit) => {
    const virtual = arcs.get(node);
    if (virtual) for (const arc of virtual) visit(arc.target, arc.cost, arc.id);
    if (node >= graph.nodeCount) return;
    for (let edge = graph.firstOutgoing(node); edge !== -1; edge = graph.nextOutgoing(edge)) {
      if (allowed(edge)) visit(graph.edgeTo(edge), costOf(edge), edge);
    }
  });
  if (!path) return null;
  const first = virtualEdges[path[0]!.edge - graph.edgeCount]?.origin;
  const last = virtualEdges[path.at(-1)!.edge - graph.edgeCount]?.destination;
  if (!first || !last) return null;
  const parts = path.map(
    ({ edge }) => virtualEdges[edge - graph.edgeCount] ?? { edge, from: 0, to: 1 },
  );
  return { parts, origin: first, destination: last };
}

interface Candidate {
  path: Path;
  lengths: Map<number, number>;
  distance: number;
  burdenCost: number;
}

function segmentKey(graph: OfflineWalkingGraph, edge: number): number {
  const from = graph.edgeFrom(edge);
  const to = graph.edgeTo(edge);
  return Math.min(from, to) * graph.nodeCount + Math.max(from, to);
}

function describeCandidate(graph: OfflineWalkingGraph, path: Path): Candidate {
  const lengths = new Map<number, number>();
  let distance = 0;
  let burdenCost = 2 * (path.origin.distance + path.destination.distance);
  for (const { edge, from, to } of path.parts) {
    const fraction = to - from;
    if (fraction === 0) continue;
    const metres = fraction * graph.edgeLengthM(edge);
    const key = segmentKey(graph, edge);
    lengths.set(key, (lengths.get(key) ?? 0) + metres);
    distance += metres;
    burdenCost += fraction * graph.edgeSearchCost(edge);
  }
  return { path, lengths, distance, burdenCost };
}

function isDistinct(a: Candidate, b: Candidate): boolean {
  let shared = 0;
  for (const [key, length] of a.lengths) {
    shared += Math.min(length, b.lengths.get(key) ?? 0);
  }
  return shared < Math.min(a.distance, b.distance) * MAX_ALTERNATIVE_OVERLAP;
}

function penalizeDirection(
  graph: OfflineWalkingGraph,
  penalties: Float64Array,
  from: number,
  to: number,
): void {
  for (let edge = graph.firstOutgoing(from); edge !== -1; edge = graph.nextOutgoing(edge)) {
    if (graph.edgeTo(edge) === to) {
      penalties[edge] = (penalties[edge] || 1) * ALTERNATIVE_PENALTY;
    }
  }
}

function alternativePaths(
  graph: OfflineWalkingGraph,
  first: Path,
  origin: Snap[],
  destination: Snap[],
  allowed: (edge: number) => boolean,
  count: number,
): Path[] {
  let penalties: Float64Array | undefined;
  const candidates: Candidate[] = [];
  let path: Path | null = first;
  // The online rule engine also tries up to four searches per requested route.
  for (let i = 0; i < count * 4 && path; i++) {
    const candidate = describeCandidate(graph, path);
    if (candidate.distance === 0) break;
    if (candidates.every((kept) => isDistinct(kept, candidate))) {
      candidates.push(candidate);
      if (candidates.length === count) break;
    }
    if (i + 1 < count * 4) {
      const factors = (penalties ??= new Float64Array(graph.edgeCount));
      // Penalize both directions once for each segment used by the latest path.
      for (const key of candidate.lengths.keys()) {
        const from = Math.floor(key / graph.nodeCount);
        const to = key % graph.nodeCount;
        penalizeDirection(graph, factors, from, to);
        if (from !== to) penalizeDirection(graph, factors, to, from);
      }
      path = search(
        graph,
        origin,
        destination,
        allowed,
        (edge) => graph.edgeLengthM(edge) * (factors[edge] || 1),
      );
    }
  }
  // The model can order eligible routes. It cannot admit an edge or discard a candidate.
  return candidates.sort((a, b) => a.burdenCost - b.burdenCost).map((c) => c.path);
}

const CONSTRAINT_ATTRIBUTES: Record<ConstraintKey, UnverifiedAttribute> = {
  AVOID_STAIRS: 'STAIRS',
  AVOID_STEEP_SLOPE: 'SLOPE',
  AVOID_KERB: 'KERB',
  AVOID_NARROW: 'WIDTH',
};

function constraintFilter(
  graph: OfflineWalkingGraph,
  constraints: ReadonlySet<ConstraintKey>,
  wheelchairWidth: number | undefined,
  allowUnknownWidth = wheelchairWidth === undefined,
) {
  if (constraints.size === 0) return () => true;
  const enforceStairs = constraints.has('AVOID_STAIRS');
  const enforceSlope = constraints.has('AVOID_STEEP_SLOPE');
  const enforceKerb = constraints.has('AVOID_KERB');
  const enforceWidth = constraints.has('AVOID_NARROW');
  const wheelchairAccess = enforceStairs || enforceKerb || enforceWidth;
  const thresholds = DEFAULT_CLIENT_POLICY.thresholds;
  const minWidth = Math.max(thresholds.width_violation_m, (wheelchairWidth ?? 0) + 0.3);
  const allowed = new Int8Array(graph.edgeCount);
  return (edge: number): boolean => {
    const prev = allowed[edge];
    if (prev !== 0) return prev === 1;
    const width = enforceWidth ? graph.edgeWidthM(edge) : null;
    const accepted =
      (!wheelchairAccess || graph.flag(edge, OfflineEdgeFlag.wheelchair) !== false) &&
      (!enforceStairs || graph.flag(edge, OfflineEdgeFlag.steps) !== true) &&
      (!enforceSlope ||
        Math.abs(graph.edgeSlopePct(edge) ?? 0) <= thresholds.steep_slope_violation_abs_pct) &&
      (!enforceKerb || (graph.edgeKerbCm(edge) ?? 0) <= thresholds.kerb_violation_cm) &&
      (!enforceWidth || (width === null ? allowUnknownWidth : width + 1e-9 >= minWidth));
    allowed[edge] = accepted ? 1 : -1;
    return accepted;
  };
}

function pointOn(graph: OfflineWalkingGraph, edge: number, fraction: number): Point {
  const from = graph.nodePoint(graph.edgeFrom(edge));
  const to = graph.nodePoint(graph.edgeTo(edge));
  if (fraction === 0) return from;
  if (fraction === 1) return to;
  return [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
}

function unverifiedSpans(coords: Point[], cumulative: number[]): WalkRoute['unverified_spans'] {
  // Preserve distances over exceptionally complex paths by retaining the full
  // navigation geometry and sampling only the warning overlay if it exceeds its limit.
  const maxSegments = (UNVERIFIED_SPAN_COORDS_MAX - 1) * UNVERIFIED_SPAN_MAX;
  const stride = Math.max(1, Math.ceil((coords.length - 1) / maxSegments));
  const result: WalkRoute['unverified_spans'] = [];
  const spanStep = (UNVERIFIED_SPAN_COORDS_MAX - 1) * stride;
  for (let start = 0; start < coords.length - 1; start += spanStep) {
    const end = Math.min(coords.length - 1, start + spanStep);
    const points: Point[] = [];
    for (let i = start; i < end; i += stride) points.push(coords[i]!);
    points.push(coords[end]!);
    result.push({
      start_m: Math.round(cumulative[start]!),
      end_m: Math.round(cumulative[end]!),
      geometry: { type: 'LineString', coordinates: points },
    });
  }
  return result;
}

function assemble(
  graph: OfflineWalkingGraph,
  path: Path,
  input: WalkRouteRequest,
  constraints: ConstraintKey[],
  at: Date,
): WalkRoute | null {
  const segments: (ManeuverSegment & { edge?: number })[] = [];
  const traversed = new Set<number>();
  const addSegment = (a: Point, b: Point, edge: number) => {
    const frame = localFrame({ lng: a[0], lat: a[1] });
    const lengthM = dist({ x: 0, y: 0 }, frame.toXY({ lng: b[0], lat: b[1] }));
    if (lengthM === 0) return false;
    segments.push({
      coords: [a, b],
      lengthM,
      isCrossing: graph.flag(edge, OfflineEdgeFlag.crossing) === true,
      isElevator: false,
      edge,
    });
    return true;
  };
  for (const part of path.parts) {
    if (part.from === part.to) continue;
    if (
      addSegment(
        pointOn(graph, part.edge, part.from),
        pointOn(graph, part.edge, part.to),
        part.edge,
      )
    )
      traversed.add(part.edge);
  }
  if (segments.length === 0) return null;

  const connectors: WalkRoute['connectors'] = [];
  const start = segments[0]!.coords[0]!;
  const end = segments.at(-1)!.coords[1]!;
  const toConnector = (side: 'ORIGIN' | 'DESTINATION', snap: Snap, coordinates: Point[]) => {
    connectors.push({
      end: side,
      length_m: Math.round(snap.distance),
      geometry: { type: 'LineString', coordinates },
    });
    return { coords: coordinates, lengthM: snap.distance, isCrossing: false, isElevator: false };
  };
  if (path.origin.distance > CONNECTOR_THRESHOLD_M) {
    segments.unshift(
      toConnector('ORIGIN', path.origin, [[input.origin.lng, input.origin.lat], start]),
    );
  }
  if (path.destination.distance > CONNECTOR_THRESHOLD_M) {
    segments.push(
      toConnector('DESTINATION', path.destination, [
        end,
        [input.destination.lng, input.destination.lat],
      ]),
    );
  }

  const geometry = [segments[0]!.coords[0]!, ...segments.map((segment) => segment.coords[1]!)];
  const frame = localFrame({ lng: geometry[0]![0], lat: geometry[0]![1] });
  const cumulative = [0];
  let prev = frame.toXY({ lng: geometry[0]![0], lat: geometry[0]![1] });
  for (const [lng, lat] of geometry.slice(1)) {
    const xy = frame.toXY({ lng, lat });
    cumulative.push(cumulative.at(-1)! + dist(prev, xy));
    prev = xy;
  }
  const lengthM = cumulative.at(-1)!;
  const cautions: ConditionViolation[] = [];
  const previous = new Map<ConstraintKey, { index: number; span: ConditionViolation }>();
  const thresholds = DEFAULT_CLIENT_POLICY.thresholds;
  const widthLimit = Math.max(thresholds.width_violation_m, (input.min_width_m ?? 0) + 0.3);
  segments.forEach(({ edge, coords }, index) => {
    if (edge === undefined) return;
    const slope = graph.edgeSlopePct(edge);
    const kerb = graph.edgeKerbCm(edge);
    const width = graph.edgeWidthM(edge);
    const add = (constraint: ConstraintKey) => {
      const last = previous.get(constraint);
      const endM = Math.round(cumulative[index + 1]!);
      if (
        last?.index === index - 1 &&
        last.span.geometry.coordinates.length < UNVERIFIED_SPAN_COORDS_MAX
      ) {
        last.span.geometry.coordinates.push(coords.at(-1)!);
        last.span.end_m = endM;
        last.index = index;
      } else if (cautions.length < CONDITION_VIOLATION_MAX) {
        const span: ConditionViolation = {
          constraint,
          start_m: Math.floor(cumulative[index]!),
          end_m: endM,
          source_types: ['OSM'],
          geometry: { type: 'LineString', coordinates: [...coords] },
        };
        cautions.push(span);
        previous.set(constraint, { index, span });
      }
    };
    if (graph.flag(edge, OfflineEdgeFlag.steps) === true) add('AVOID_STAIRS');
    if (slope !== null && Math.abs(slope) > thresholds.steep_slope_violation_abs_pct)
      add('AVOID_STEEP_SLOPE');
    if (kerb !== null && kerb > thresholds.kerb_violation_cm) add('AVOID_KERB');
    if (width !== null && width + 1e-9 < widthLimit) add('AVOID_NARROW');
  });
  const speed = DEFAULT_CLIENT_POLICY.walking_speed_mps * (input.pace === 'TIRED' ? 0.8 : 1);
  return {
    route_id: localId('rt', at),
    rank: 1,
    status: 'PARTLY_UNVERIFIED',
    distance_m: Math.round(lengthM),
    duration_s: Math.round(lengthM / speed),
    geometry: { type: 'LineString', coordinates: geometry },
    constraint_checks: constraints.map((constraint) => ({
      constraint,
      result: 'PARTLY_UNKNOWN',
      unknown_edge_groups: traversed.size,
    })),
    verified_ratio: 0,
    unknown_segments: [],
    unverified_spans: unverifiedSpans(geometry, cumulative),
    condition_violations: [],
    ...(cautions.length ? { caution_spans: cautions } : {}),
    connectors,
    report_flags: [],
    segment_attributes: [],
    rest_facilities: [],
    environment: environmentForEdges(graph, path.parts),
    maneuvers: buildManeuvers(
      segments,
      input.voice_guidance
        ? DEFAULT_CLIENT_POLICY.lead_distances.voice
        : DEFAULT_CLIENT_POLICY.lead_distances.default,
    ),
  };
}

function summarizeUnknown(path: Path, constraints: ConstraintKey[]): UnverifiedSummary {
  const edgeCount = new Set(path.parts.map((part) => part.edge)).size;
  const attributes: UnverifiedAttribute[] = [
    'PASSABLE',
    ...constraints.map((key) => CONSTRAINT_ATTRIBUTES[key]),
  ];
  return {
    by_attribute: attributes.map((attribute) => ({
      attribute,
      edge_group_count: edgeCount,
      sample_names: [],
    })),
    total_edge_group_count: edgeCount,
    expired_edge_group_count: 0,
  };
}

export function routeOfflineWalk(
  graph: OfflineWalkingGraph,
  request: WalkRouteRequestInput,
  at: Date = new Date(),
): WalkRouteResponse {
  const input = WalkRouteRequest.parse(request);
  const level = input.level ?? 'BASIC';
  const required = new Set(input.constraints);
  if (input.min_width_m !== undefined) required.add('AVOID_NARROW');
  const constraints = [...required];
  const response: WalkRouteResponse = {
    request_id: localId('req', at),
    policy_version: OFFLINE_POLICY_VERSION,
    generated_at: at.toISOString(),
    requested_level: level,
    level,
    fallback: [],
    conditions_relaxed: false,
    handoff: null,
    routes: [],
    blocked_segments: [],
    no_route_reason: 'NO_NETWORK',
    unverified_summary: null,
    data_freshness: { network_built_at: OFFLINE_NETWORK_DATE, evidence_latest: null },
    warnings:
      (input.origin.accuracy_m ?? 0) > DEFAULT_CLIENT_POLICY.location.map_low_accuracy_m
        ? ['ORIGIN_ACCURACY_LOW']
        : [],
    demo_network: false,
  };
  const fail = (
    reason: NoRouteReason,
    summary: UnverifiedSummary | null = null,
  ): WalkRouteResponse => ({ ...response, no_route_reason: reason, unverified_summary: summary });
  if (
    !containsOfflinePoint(graph, input.origin) ||
    !containsOfflinePoint(graph, input.destination)
  ) {
    return fail('OUT_OF_SERVICE_AREA');
  }
  const origin = nearestSnaps(graph, input.origin);
  const destination = nearestSnaps(graph, input.destination);
  const allowed = constraintFilter(graph, required, input.min_width_m);
  const path = search(graph, origin, destination, allowed);
  if (!path) {
    // A custom wheelchair width with missing measurements stays unverified.
    // This search only diagnoses missing evidence and never supplies a route.
    if (input.min_width_m !== undefined) {
      const candidate = search(
        graph,
        origin,
        destination,
        constraintFilter(graph, required, input.min_width_m, true),
      );
      if (candidate) return fail('ONLY_UNVERIFIED', summarizeUnknown(candidate, constraints));
    }
    return fail(
      required.size > 0 && search(graph, origin, destination, () => true)
        ? 'ALL_CANDIDATES_VIOLATE'
        : 'NO_NETWORK',
    );
  }
  // The bundled OpenStreetMap survey is not a verified-accessibility survey.
  if (level === 'ADVANCED' || (level === 'INTERMEDIATE' && constraints.length > 0)) {
    return fail('ONLY_UNVERIFIED', summarizeUnknown(path, constraints));
  }
  const routes: WalkRoute[] = [];
  for (const candidate of alternativePaths(
    graph,
    path,
    origin,
    destination,
    allowed,
    input.max_alternatives,
  )) {
    const route = assemble(graph, candidate, input, constraints, at);
    if (route) routes.push({ ...route, rank: routes.length + 1 });
  }
  return routes.length
    ? {
        ...response,
        routes: prioritizeEnvironmentRoutes(routes, input.preferences, input.pace === 'TIRED'),
        no_route_reason: null,
      }
    : response;
}
