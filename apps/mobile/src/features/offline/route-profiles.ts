import {
  DEFAULT_CLIENT_POLICY,
  FACILITY_RADIUS_M,
  type PreferenceKey,
  type WalkRouteProfile,
} from '@modu/contracts';
import {
  isJinjuPoint,
  jinjuPublicFacilities,
  localFrame,
  projectOnSegment,
  type LatLng,
  type XY,
} from '@modu/nav-core';
import jinjuPlaces from '../../../assets/offline/jinju-places.json';
import suwonPlaces from '../../../assets/offline/suwon-places.json';
import { edgeGreenCover, knownCover } from './environment.ts';
import { OfflineEdgeFlag, type OfflineWalkingGraph } from './pack.ts';

type Profile = Exclude<WalkRouteProfile, 'DEFAULT'>;
type Part = { edge: number; from: number; to: number };
type ProfileRule = {
  costOf: (edge: number) => number;
  allowsEdge?: (edge: number) => boolean;
  supports: (parts: readonly Part[], baseline: readonly Part[]) => boolean;
  restCount?: (parts: readonly Part[]) => number;
};

const {
  steep_slope_violation_abs_pct: steep,
  width_violation_m: minimumWidth,
  kerb_violation_cm: maximumKerb,
} = DEFAULT_CLIENT_POLICY.thresholds;

function envPenalty(value: number | undefined): number {
  return 1 - (knownCover(value) ?? 0) / 100;
}

function slopeBurden(slope: number): number {
  return Math.min(1.5, Math.abs(slope) / steep);
}

function slopePreferencePenalty(
  graph: OfflineWalkingGraph,
  edge: number,
  weight: number,
  unknown: number,
): number {
  const measured = graph.edgeSlopePct(edge);
  if (measured !== null) return weight * slopeBurden(measured);
  const terrain = graph.edgeTerrainSlopePct(edge);
  // A 30 m surface grid is a weaker signal than the grade recorded for a footway.
  return terrain === null ? unknown : 0.65 * unknown + 0.35 * weight * slopeBurden(terrain);
}

function terrainBurden(graph: OfflineWalkingGraph, parts: readonly Part[]): number | null {
  let distance = 0;
  let covered = 0;
  let burden = 0;
  for (const { edge, from, to } of parts) {
    const length = graph.edgeLengthM(edge) * (to - from);
    distance += length;
    const grade = graph.edgeTerrainSlopePct(edge);
    if (grade === null) continue;
    covered += length;
    burden += length * slopeBurden(grade);
  }
  return covered > 0 && covered >= distance * 0.8 ? burden / covered : null;
}

function terrainImproves(
  graph: OfflineWalkingGraph,
  parts: readonly Part[],
  baseline: readonly Part[],
): boolean {
  const current = terrainBurden(graph, parts);
  if (current === null) return false;
  const original = terrainBurden(graph, baseline);
  return original !== null && current + 0.1 <= original;
}

function narrowBurden(width: number | null): number {
  return width === null ? 0 : Math.max(0, 1 - width / 1.5);
}

function knownGentleOrWide(graph: OfflineWalkingGraph, edge: number): boolean {
  const width = graph.edgeWidthM(edge);
  const slope = graph.edgeSlopePct(edge);
  return (width !== null && width >= minimumWidth) || (slope !== null && Math.abs(slope) <= steep);
}

function knownMobilityObstacle(graph: OfflineWalkingGraph, edge: number): boolean {
  const width = graph.edgeWidthM(edge);
  const slope = graph.edgeSlopePct(edge);
  const kerb = graph.edgeKerbCm(edge);
  return (
    graph.flag(edge, OfflineEdgeFlag.steps) === true ||
    graph.flag(edge, OfflineEdgeFlag.wheelchair) === false ||
    (slope !== null && Math.abs(slope) > steep) ||
    (kerb !== null && kerb > maximumKerb) ||
    (width !== null && width < minimumWidth)
  );
}

function activeEdge(parts: readonly Part[], predicate: (edge: number) => boolean): boolean {
  return parts.some(({ edge, from, to }) => from < to && predicate(edge));
}

function mappedRestPoints(origin: LatLng): readonly LatLng[] {
  const jinju = isJinjuPoint(origin);
  const places = jinju ? jinjuPlaces.places : suwonPlaces.places;
  const mapped = places.filter(
    (p) => 'facilityType' in p && (p.facilityType === 'REST_AREA' || p.facilityType === 'SHELTER'),
  );
  return jinju ? [...mapped, ...jinjuPublicFacilities.filter((p) => p.type === 'SHELTER')] : mapped;
}

function restPointIndex(graph: OfflineWalkingGraph, origin: LatLng) {
  const frame = localFrame(origin);
  const cell = (coordinate: number) => Math.floor(coordinate / FACILITY_RADIUS_M);
  type IndexedPoint = XY & { id: number };
  const points: IndexedPoint[] = [];
  for (const location of mappedRestPoints(origin)) {
    const point = frame.toXY(location);
    if (points.some(({ x, y }) => (x - point.x) ** 2 + (y - point.y) ** 2 <= 9)) continue;
    points.push({ ...point, id: points.length });
  }
  const buckets = new Map<number, Map<number, IndexedPoint[]>>();
  for (const point of points) {
    const x = cell(point.x);
    const y = cell(point.y);
    const row = buckets.get(x) ?? new Map<number, IndexedPoint[]>();
    const bucket = row.get(y) ?? [];
    bucket.push(point);
    row.set(y, bucket);
    buckets.set(x, row);
  }

  type RestMatch = { id: number; fraction: number; distance: number };
  const noMatches: readonly RestMatch[] = [];
  const near = (a: XY, b: XY): readonly RestMatch[] => {
    let matches: RestMatch[] | undefined;
    const minX = cell(Math.min(a.x, b.x) - FACILITY_RADIUS_M);
    const maxX = cell(Math.max(a.x, b.x) + FACILITY_RADIUS_M);
    const minY = cell(Math.min(a.y, b.y) - FACILITY_RADIUS_M);
    const maxY = cell(Math.max(a.y, b.y) + FACILITY_RADIUS_M);
    const visit = (point: IndexedPoint) => {
      const projection = projectOnSegment(point, a, b);
      if (projection.d <= FACILITY_RADIUS_M) {
        (matches ??= []).push({ id: point.id, fraction: projection.t, distance: projection.d });
      }
    };
    if ((maxX - minX + 1) * (maxY - minY + 1) > points.length) points.forEach(visit);
    else {
      for (let x = minX; x <= maxX; x++) {
        const row = buckets.get(x);
        if (!row) continue;
        for (let y = minY; y <= maxY; y++) row.get(y)?.forEach(visit);
      }
    }
    return matches ?? noMatches;
  };

  const endpoints = (edge: number) => {
    const [lngA, latA] = graph.nodePoint(graph.edgeFrom(edge));
    const [lngB, latB] = graph.nodePoint(graph.edgeTo(edge));
    return [frame.toXY({ lat: latA, lng: lngA }), frame.toXY({ lat: latB, lng: lngB })] as const;
  };
  const atFraction = (a: XY, b: XY, fraction: number) => ({
    x: a.x + (b.x - a.x) * fraction,
    y: a.y + (b.y - a.y) * fraction,
  });
  return {
    nearEdge(edge: number): boolean {
      if (points.length === 0) return false;
      return near(...endpoints(edge)).length > 0;
    },
    alongPath(parts: readonly Part[]): { count: number; longestGapM: number } {
      const found = new Map<number, { alongM: number; distance: number }>();
      let length = 0;
      for (const { edge, from, to } of parts) {
        if (from === to) continue;
        const metres = graph.edgeLengthM(edge) * (to - from);
        const [a, b] = endpoints(edge);
        for (const { id, fraction, distance } of near(
          atFraction(a, b, from),
          atFraction(a, b, to),
        )) {
          const prior = found.get(id);
          if (!prior || distance < prior.distance) {
            found.set(id, { alongM: length + metres * fraction, distance });
          }
        }
        length += metres;
      }
      const offsets = [...found.values()].map(({ alongM }) => alongM).sort((a, b) => a - b);
      let previous = 0;
      let longestGapM = 0;
      for (const offset of offsets) {
        longestGapM = Math.max(longestGapM, offset - previous);
        previous = offset;
      }
      return { count: found.size, longestGapM: Math.max(longestGapM, length - previous) };
    },
  };
}

export function createCustomPreferenceRule(
  graph: OfflineWalkingGraph,
  preferences: readonly PreferenceKey[],
  origin: LatLng,
  singleCandidate: boolean,
) {
  const tactile = preferences.includes('PREFER_TACTILE');
  const gentle = preferences.includes('PREFER_GENTLE');
  const restPlaces = preferences.includes('PREFER_REST');
  const restSpacing = preferences.includes('PREFER_REST_SPACING');
  const hasAccessibilityPreference = tactile || gentle || restPlaces || restSpacing;
  if (!hasAccessibilityPreference && !singleCandidate) return null;
  const green = preferences.includes('PREFER_GREEN');
  const shade = preferences.includes('PREFER_SHADE');
  const fewCrossings = preferences.includes('PREFER_FEW_CROSSINGS');
  if (!hasAccessibilityPreference && !green && !shade && !fewCrossings) return null;

  const rest = restPlaces || restSpacing ? restPointIndex(graph, origin) : null;
  const tactileOn = (edge: number) => graph.flag(edge, OfflineEdgeFlag.tactile) === true;
  const gentleValue = (edge: number) => 1 - slopePreferencePenalty(graph, edge, 1, 1);
  return {
    costOf(edge: number): number {
      const tactilePenalty = tactile && !tactileOn(edge) ? 0.18 : 0;
      const slopePenalty = gentle ? 0.55 * (1 - gentleValue(edge)) : 0;
      const restPenalty = rest && !rest.nearEdge(edge) ? 0.8 : 0;
      const environment = green || shade ? graph.edgeEnvironment(edge) : undefined;
      const coverPenalty =
        (green ? 0.65 * envPenalty(edgeGreenCover(environment)) : 0) +
        (shade ? 0.9 * envPenalty(environment?.shade) : 0);
      const crossingPenalty =
        fewCrossings && graph.flag(edge, OfflineEdgeFlag.crossing) === true ? 24 : 0;
      return (
        graph.edgeSearchCost(edge) +
        graph.edgeLengthM(edge) * (tactilePenalty + slopePenalty + restPenalty + coverPenalty) +
        crossingPenalty
      );
    },
    evidence(parts: readonly Part[]): { score: number; mappedRestPlaceCount?: number } {
      let length = 0;
      let edgeBenefit = 0;
      if (tactile || gentle) {
        for (const { edge, from, to } of parts) {
          if (from === to) continue;
          const metres = graph.edgeLengthM(edge) * (to - from);
          const tactileBenefit = tactile && tactileOn(edge) ? 1 : 0;
          const slopeBenefit = gentle ? gentleValue(edge) : 0;
          edgeBenefit += (tactileBenefit + slopeBenefit) * metres;
          length += metres;
        }
      }
      const score = length === 0 ? 0 : (100 * edgeBenefit) / length;
      const places = rest?.alongPath(parts);
      if (!places?.count) return { score };
      const countBenefit = restPlaces ? (100 * places.count) / (1 + places.count) : 0;
      const spacingBenefit = restSpacing
        ? (100 * FACILITY_RADIUS_M) / (FACILITY_RADIUS_M + places.longestGapM)
        : 0;
      return { score: score + countBenefit + spacingBenefit, mappedRestPlaceCount: places.count };
    },
  };
}

export function createProfileRule(
  graph: OfflineWalkingGraph,
  profile: Profile,
  origin: LatLng,
): ProfileRule {
  switch (profile) {
    case 'MOBILITY':
      return {
        costOf: (edge) => {
          const width = graph.edgeWidthM(edge);
          const slopePenalty = slopePreferencePenalty(graph, edge, 0.55, 0.32);
          const widthPenalty = width === null ? 0.12 : narrowBurden(width);
          return graph.edgeLengthM(edge) * (1 + slopePenalty + widthPenalty);
        },
        supports: (parts, baseline) =>
          activeEdge(
            parts,
            (edge) =>
              knownGentleOrWide(graph, edge) ||
              graph.flag(edge, OfflineEdgeFlag.steps) === false ||
              graph.flag(edge, OfflineEdgeFlag.wheelchair) === true,
          ) ||
          activeEdge(baseline, (edge) => knownMobilityObstacle(graph, edge)) ||
          terrainImproves(graph, parts, baseline),
      };
    case 'SAFETY': {
      const crossing = (edge: number) => graph.flag(edge, OfflineEdgeFlag.crossing) === true;
      const tooNarrow = (edge: number) => {
        const width = graph.edgeWidthM(edge);
        return width !== null && width < minimumWidth;
      };
      const crossingCount = (parts: readonly Part[]) =>
        parts.filter(({ edge, from, to }) => from < to && crossing(edge)).length;
      return {
        allowsEdge: (edge) => !tooNarrow(edge),
        costOf: (edge) => {
          const tactile = graph.flag(edge, OfflineEdgeFlag.tactile) === true;
          const signalled = graph.flag(edge, OfflineEdgeFlag.signal) === true;
          return (
            graph.edgeLengthM(edge) *
              (1 + narrowBurden(graph.edgeWidthM(edge)) + (tactile ? 0 : 0.18)) +
            (crossing(edge) ? (signalled ? 16 : 30) : 0)
          );
        },
        supports: (parts, baseline) =>
          activeEdge(baseline, tooNarrow) ||
          crossingCount(parts) < crossingCount(baseline) ||
          activeEdge(parts, (edge) => {
            const width = graph.edgeWidthM(edge);
            return (
              graph.flag(edge, OfflineEdgeFlag.tactile) === true ||
              (crossing(edge) && graph.flag(edge, OfflineEdgeFlag.signal) === true) ||
              (width !== null && width >= minimumWidth)
            );
          }),
      };
    }
    case 'COMFORT':
      return {
        costOf: (edge) => {
          const environment = graph.edgeEnvironment(edge);
          return (
            graph.edgeLengthM(edge) *
            (1 +
              0.9 * envPenalty(environment?.shade) +
              0.65 * envPenalty(edgeGreenCover(environment)))
          );
        },
        supports: (parts) =>
          activeEdge(parts, (edge) => {
            const environment = graph.edgeEnvironment(edge);
            return (
              (knownCover(environment?.shade) ?? 0) > 0 || (edgeGreenCover(environment) ?? 0) > 0
            );
          }),
      };
    case 'REST': {
      const rest = restPointIndex(graph, origin);
      const restCount = (parts: readonly Part[]) => rest.alongPath(parts).count;
      return {
        costOf: (edge) => {
          const environment = graph.edgeEnvironment(edge);
          const slopePenalty = slopePreferencePenalty(graph, edge, 0.4, 0.2);
          return (
            graph.edgeLengthM(edge) *
            (1 +
              (rest.nearEdge(edge) ? 0 : 1) +
              0.35 * envPenalty(environment?.shade) +
              slopePenalty +
              (graph.flag(edge, OfflineEdgeFlag.steps) === true ? 0.5 : 0))
          );
        },
        supports: (parts) => restCount(parts) > 0,
        restCount,
      };
    }
  }
}
