import {
  CONDITION_VIOLATION_MAX,
  DEFAULT_CLIENT_POLICY,
  PREFERENCE_DETOUR_CAP,
  ProfiledWalkRouteRequest,
  ROUTE_PROFILE_MAX_ALTERNATIVES,
  TIRED_DETOUR_CAP,
  UNVERIFIED_SPAN_COORDS_MAX,
  UNVERIFIED_SPAN_MAX,
  type ConstraintKey,
  type ConditionViolation,
  type NoRouteReason,
  type ProfiledWalkRouteRequestInput,
  type UnverifiedAttribute,
  type UnverifiedSummary,
  type WalkRoute,
  type WalkRouteProfile,
  type WalkRouteResponse,
} from '@modu/contracts';
import {
  buildManeuvers,
  dist,
  localFrame,
  projectOnSegment,
  routeCrossingSpans,
  shortestIndexedPath,
  walkingSegmentOffsets,
  type LatLng,
  type ManeuverSegment,
} from '@modu/nav-core';
import { containsOfflinePoint, OfflineEdgeFlag, type OfflineWalkingGraph } from './pack.ts';
import { environmentForEdges, prioritizePreferredRoutes } from './environment.ts';
import { routeEnvironmentSpans, routeStructureSpans } from './route-condition-spans.ts';
import { createCustomPreferenceRule, createProfileRule } from './route-profiles.ts';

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
const MAX_PROFILE_ALTERNATIVE_OVERLAP = 0.85;
const ROUTE_WORK_SLICE_MS = 8;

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
  score: number;
}

function segmentKey(graph: OfflineWalkingGraph, edge: number): number {
  const from = graph.edgeFrom(edge);
  const to = graph.edgeTo(edge);
  return Math.min(from, to) * graph.nodeCount + Math.max(from, to);
}

function describeCandidate(
  graph: OfflineWalkingGraph,
  path: Path,
  scoreEdge: (edge: number) => number,
): Candidate {
  const lengths = new Map<number, number>();
  let distance = 0;
  let score = 2 * (path.origin.distance + path.destination.distance);
  for (const { edge, from, to } of path.parts) {
    const fraction = to - from;
    if (fraction === 0) continue;
    const metres = fraction * graph.edgeLengthM(edge);
    const key = segmentKey(graph, edge);
    lengths.set(key, (lengths.get(key) ?? 0) + metres);
    distance += metres;
    score += fraction * scoreEdge(edge);
  }
  return { path, lengths, distance, score };
}

function isDistinct(a: Candidate, b: Candidate, overlap = MAX_ALTERNATIVE_OVERLAP): boolean {
  let shared = 0;
  for (const [key, length] of a.lengths) {
    shared += Math.min(length, b.lengths.get(key) ?? 0);
  }
  return shared < Math.min(a.distance, b.distance) * overlap;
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

function* alternativeCandidates(
  graph: OfflineWalkingGraph,
  first: Path,
  origin: Snap[],
  destination: Snap[],
  allowed: (edge: number) => boolean,
  attempts: number,
  profileCost?: (edge: number) => number,
): Generator<Candidate> {
  let penalties: Float64Array | undefined;
  let path: Path | null = first;
  const searchCost = profileCost ?? ((edge: number) => graph.edgeLengthM(edge));
  const scoreEdge = profileCost ?? ((edge: number) => graph.edgeSearchCost(edge));
  for (let i = 0; i < attempts && path; i++) {
    const candidate = describeCandidate(graph, path, scoreEdge);
    if (candidate.distance === 0) break;
    yield candidate;
    if (i + 1 === attempts) break;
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
      (edge) => searchCost(edge) * (factors[edge] || 1),
    );
  }
}

function* alternativePaths(
  graph: OfflineWalkingGraph,
  first: Path,
  origin: Snap[],
  destination: Snap[],
  allowed: (edge: number) => boolean,
  count: number,
): Generator<void, RankedPath[]> {
  const candidates: Candidate[] = [];
  for (const candidate of alternativeCandidates(
    graph,
    first,
    origin,
    destination,
    allowed,
    count * 4,
  )) {
    if (candidates.every((kept) => isDistinct(kept, candidate))) {
      candidates.push(candidate);
      if (candidates.length === count) break;
    }
    yield;
  }
  // The model can order eligible routes. It cannot admit an edge or discard a candidate.
  return candidates.sort((a, b) => a.score - b.score).map(({ path }) => ({ path }));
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

type RankedPath = { path: Path; profiles?: WalkRouteProfile[]; mappedRestPlaceCount?: number };

function pathLength(graph: OfflineWalkingGraph, path: Path): number {
  return path.parts.reduce(
    (total, { edge, from, to }) => total + graph.edgeLengthM(edge) * (to - from),
    path.origin.distance + path.destination.distance,
  );
}

function pathGeometryKey(graph: OfflineWalkingGraph, path: Path): string {
  const parts = path.parts.filter((part) => part.from < part.to);
  if (!parts.length) return '';
  const first = parts[0]!;
  return [
    pointOn(graph, first.edge, first.from),
    ...parts.map(({ edge, to }) => pointOn(graph, edge, to)),
  ]
    .map(([lng, lat]) => `${lng.toFixed(8)},${lat.toFixed(8)}`)
    .join(';');
}

type ProfileSearch = {
  graph: OfflineWalkingGraph;
  input: ProfiledWalkRouteRequest;
  baseline: Path;
  origin: Snap[];
  destination: Snap[];
  allowed: (edge: number) => boolean;
  required: ReadonlySet<ConstraintKey>;
};

function profileDetourLimit({ graph, input, baseline }: ProfileSearch): number {
  const cap = input.pace === 'TIRED' ? TIRED_DETOUR_CAP : PREFERENCE_DETOUR_CAP;
  return pathLength(graph, baseline) * (1 + cap);
}

function profileSearchRules(
  { graph, input, baseline, allowed, required }: ProfileSearch,
  profile: Exclude<WalkRouteProfile, 'DEFAULT'>,
) {
  const rule = createProfileRule(graph, profile, input.origin);
  const { allowsEdge } = rule;
  const mandatory =
    profile === 'MOBILITY'
      ? constraintFilter(
          graph,
          new Set<ConstraintKey>([
            ...required,
            'AVOID_STAIRS',
            'AVOID_STEEP_SLOPE',
            'AVOID_KERB',
            'AVOID_NARROW',
          ]),
          input.min_width_m,
        )
      : allowed;
  return {
    costOf: rule.costOf,
    filter: allowsEdge ? (edge: number) => mandatory(edge) && allowsEdge(edge) : mandatory,
    rankedPath(path: Path): RankedPath | null {
      const mappedRestPlaceCount = rule.restCount?.(path.parts);
      const supported =
        mappedRestPlaceCount === undefined
          ? rule.supports(path.parts, baseline.parts)
          : mappedRestPlaceCount > 0;
      return supported ? { path, profiles: [profile], mappedRestPlaceCount } : null;
    },
  };
}

function* selectedProfilePaths(
  context: ProfileSearch,
  profile: WalkRouteProfile,
): Generator<void, RankedPath[]> {
  const { graph, input, baseline, origin, destination, allowed } = context;
  const rule = profile === 'DEFAULT' ? null : profileSearchRules(context, profile);
  const filter = rule?.filter ?? allowed;
  const distanceCost = (edge: number) => graph.edgeLengthM(edge);
  const shortest = baseline.parts.every(({ edge, from, to }) => from === to || filter(edge))
    ? baseline
    : search(graph, origin, destination, filter, distanceCost);
  if (!shortest) return [];
  yield;
  const costCache = rule ? new Float64Array(graph.edgeCount) : null;
  const costOf =
    rule && costCache
      ? (edge: number) => costCache[edge] || (costCache[edge] = rule.costOf(edge))
      : distanceCost;
  const first = rule ? (search(graph, origin, destination, filter, costOf) ?? shortest) : shortest;
  yield;

  const limit = Math.min(input.max_alternatives, ROUTE_PROFILE_MAX_ALTERNATIVES);
  const maxLength = profileDetourLimit({ ...context, baseline: shortest });
  const discovered = new Map<string, Candidate & RankedPath & { fallback: boolean }>();
  const keep = (candidate: Candidate) => {
    const { path } = candidate;
    if (candidate.distance + path.origin.distance + path.destination.distance > maxLength) return;
    const key = pathGeometryKey(graph, path);
    const prior = discovered.get(key);
    if (!key || (prior && prior.score <= candidate.score)) return;
    const ranked = rule ? rule.rankedPath(path) : { path, profiles: [profile] };
    discovered.set(key, {
      ...candidate,
      ...(ranked ?? { profiles: ['DEFAULT'] }),
      fallback: ranked === null,
    });
  };
  for (const candidate of alternativeCandidates(
    graph,
    first,
    origin,
    destination,
    filter,
    limit * 4,
    costOf,
  )) {
    keep(candidate);
    if (limit === 1 && candidate.path === first) {
      const match = discovered.values().next().value;
      if (match && !match.fallback) return [match];
    }
    yield;
  }
  if (rule) keep(describeCandidate(graph, shortest, costOf));
  const pickDistinct = () => {
    const candidates: (Candidate & RankedPath)[] = [];
    const ordered = [...discovered.values()].sort(
      (a, b) =>
        Number(a.fallback) - Number(b.fallback) ||
        (a.fallback ? a.distance - b.distance : a.score - b.score || a.distance - b.distance),
    );
    for (const candidate of ordered) {
      if (
        candidates.every((kept) => isDistinct(kept, candidate, MAX_PROFILE_ALTERNATIVE_OVERLAP))
      ) {
        candidates.push(candidate);
        if (candidates.length === limit) break;
      }
    }
    return candidates;
  };
  let candidates = pickDistinct();
  if (rule && limit > 1 && candidates.length < limit) {
    // Distance alternatives can reveal eligible routes the selected profile didn't explore.
    for (const candidate of alternativeCandidates(
      graph,
      shortest,
      origin,
      destination,
      filter,
      limit * 2,
      distanceCost,
    )) {
      keep(describeCandidate(graph, candidate.path, costOf));
      candidates = pickDistinct();
      if (candidates.length === limit) break;
      yield;
    }
  }
  return candidates;
}

function* profiledPaths(context: ProfileSearch): Generator<void, RankedPath[]> {
  const { graph, input, baseline, origin, destination } = context;
  const matched = new Map<string, RankedPath>();
  const maxLength = profileDetourLimit(context);

  const keep = (path: Path, profile: WalkRouteProfile, mappedRestPlaceCount?: number) => {
    const key = pathGeometryKey(graph, path);
    if (!key) return;
    const prior = matched.get(key);
    if (prior) {
      prior.profiles!.push(profile);
      if (mappedRestPlaceCount !== undefined) prior.mappedRestPlaceCount = mappedRestPlaceCount;
    } else if (matched.size < input.max_alternatives) {
      matched.set(key, { path, profiles: [profile], mappedRestPlaceCount });
    }
  };

  for (const profile of input.profiles ?? []) {
    if (profile === 'DEFAULT') {
      keep(baseline, profile);
      continue;
    }
    const rule = profileSearchRules(context, profile);
    const path = search(graph, origin, destination, rule.filter, rule.costOf);
    yield;
    if (!path || pathLength(graph, path) > maxLength) continue;
    const ranked = rule.rankedPath(path);
    if (ranked) keep(path, profile, ranked.mappedRestPlaceCount);
  }

  if (!matched.size) keep(baseline, 'DEFAULT');
  return [...matched.values()];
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
  input: ProfiledWalkRouteRequest,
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
  const cumulative = walkingSegmentOffsets(segments);
  const lengthM = cumulative.at(-1)!;
  const environmentSpans = routeEnvironmentSpans(graph, segments, cumulative);
  const crossingSpans = routeCrossingSpans(segments, cumulative);
  const structureSpans = routeStructureSpans(graph.edgeStructures, segments, cumulative);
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
    ...(environmentSpans.length ? { environment_spans: environmentSpans } : {}),
    ...(crossingSpans.length ? { crossing_spans: crossingSpans } : {}),
    ...(structureSpans.length ? { structure_spans: structureSpans } : {}),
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

function* planOfflineWalk(
  graph: OfflineWalkingGraph,
  request: ProfiledWalkRouteRequestInput,
  at: Date,
): Generator<void, WalkRouteResponse> {
  const input = ProfiledWalkRouteRequest.parse(request);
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
  yield;
  const destination = nearestSnaps(graph, input.destination);
  yield;
  const allowed = constraintFilter(graph, required, input.min_width_m);
  const path = search(graph, origin, destination, allowed);
  yield;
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
      yield;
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
  const preferenceScores = new Map<string, number>();
  const context = { graph, input, baseline: path, origin, destination, allowed, required };
  const named = Boolean(input.profile || input.profiles);
  const customRule = named
    ? null
    : createCustomPreferenceRule(
        graph,
        input.preferences,
        input.origin,
        input.max_alternatives === 1,
      );
  const candidates: RankedPath[] = input.profile
    ? yield* selectedProfilePaths(context, input.profile)
    : input.profiles
      ? yield* profiledPaths(context)
      : yield* alternativePaths(graph, path, origin, destination, allowed, input.max_alternatives);
  if (customRule) {
    // Look for a route the distance alternatives would miss, using the same hard filter.
    const preferred = search(graph, origin, destination, allowed, customRule.costOf);
    yield;
    if (preferred && pathLength(graph, preferred) <= profileDetourLimit(context)) {
      const geometry = pathGeometryKey(graph, preferred);
      if (geometry && !candidates.some(({ path }) => pathGeometryKey(graph, path) === geometry))
        candidates.push({ path: preferred });
    }
  }
  for (const candidate of candidates) {
    const route = assemble(graph, candidate.path, input, constraints, at);
    yield;
    if (!route) continue;
    const preferenceEvidence = customRule?.evidence(candidate.path.parts);
    if (preferenceEvidence) preferenceScores.set(route.route_id, preferenceEvidence.score);
    const restCount = candidate.mappedRestPlaceCount ?? preferenceEvidence?.mappedRestPlaceCount;
    const shadeWeighted = candidate.profiles?.includes('COMFORT');
    routes.push({
      ...route,
      rank: routes.length + 1,
      ...(candidate.profiles ? { profiles: candidate.profiles } : {}),
      ...(restCount === undefined ? {} : { mapped_rest_place_count: restCount }),
      environment:
        shadeWeighted && route.environment
          ? { ...route.environment, ranking_applied: true }
          : route.environment,
    });
  }
  const profileFallback =
    input.profile !== undefined &&
    input.profile !== 'DEFAULT' &&
    routes.some((route) => route.profiles?.includes('DEFAULT'));
  return routes.length
    ? {
        ...response,
        fallback: profileFallback ? [{ level, reason: 'PROFILE_UNAVAILABLE' }] : response.fallback,
        routes: named
          ? routes
          : prioritizePreferredRoutes(
              routes,
              input.preferences,
              input.pace === 'TIRED',
              preferenceScores,
            ).slice(0, input.max_alternatives),
        no_route_reason: null,
      }
    : input.profile && input.profile !== 'DEFAULT'
      ? fail('PROFILE_UNAVAILABLE')
      : response;
}

export function routeOfflineWalk(
  graph: OfflineWalkingGraph,
  request: ProfiledWalkRouteRequestInput,
  at: Date = new Date(),
): WalkRouteResponse {
  const work = planOfflineWalk(graph, request, at);
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

export async function routeOfflineWalkAsync(
  graph: OfflineWalkingGraph,
  request: ProfiledWalkRouteRequestInput,
  signal?: AbortSignal,
  at: Date = new Date(),
): Promise<WalkRouteResponse> {
  const checkAborted = () => {
    if (!signal?.aborted) return;
    const error = new Error('Walking route calculation aborted');
    error.name = 'AbortError';
    throw error;
  };
  const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const work = planOfflineWalk(graph, request, at);
  checkAborted();
  await nextTurn();
  let sliceStart = performance.now();
  for (;;) {
    checkAborted();
    const step = work.next();
    if (step.done) return step.value;
    // Keep each graph search intact and give rendering and input time between searches.
    if (performance.now() - sliceStart >= ROUTE_WORK_SLICE_MS) {
      await nextTurn();
      sliceStart = performance.now();
    }
  }
}
