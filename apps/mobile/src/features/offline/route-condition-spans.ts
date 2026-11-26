import {
  ROUTE_ENVIRONMENT_SPAN_MAX,
  ROUTE_STRUCTURE_SPAN_MAX,
  WalkRouteStructureKind,
  type WalkRouteEnvironmentKind,
  type WalkRouteEnvironmentSpan,
  type WalkRouteStructureSpan,
} from '@modu/contracts';
import { collectWalkingSpans } from '@modu/nav-core';
import { edgeGreenCover, knownCover } from './environment.ts';
import type { OfflineWalkingGraph } from './pack.ts';

type Point = [lng: number, lat: number];
type Segment = { edge?: number; coords: readonly Point[] };

const MIN_COVER_PERCENT = 50;
const MAX_PER_KIND = ROUTE_ENVIRONMENT_SPAN_MAX / 2;

export function routeEnvironmentSpans(
  graph: Pick<OfflineWalkingGraph, 'edgeEnvironment'>,
  segments: readonly Segment[],
  cumulative: readonly number[],
): WalkRouteEnvironmentSpan[] {
  const kinds: readonly WalkRouteEnvironmentKind[] = ['GREEN', 'SHADE'];
  const spans = kinds.flatMap((kind) =>
    collectWalkingSpans(
      segments,
      cumulative,
      ({ edge }) => {
        const estimate = edge === undefined ? undefined : graph.edgeEnvironment(edge);
        const cover = kind === 'SHADE' ? knownCover(estimate?.shade) : edgeGreenCover(estimate);
        return (cover ?? 0) >= MIN_COVER_PERCENT;
      },
      MAX_PER_KIND,
    ).map((span) => ({ ...span, kind })),
  );
  return spans.sort((a, b) => a.start_m - b.start_m);
}

export function routeStructureSpans(
  structures: OfflineWalkingGraph['edgeStructures'],
  segments: readonly Segment[],
  cumulative: readonly number[],
): WalkRouteStructureSpan[] {
  if (!structures?.size) return [];
  return WalkRouteStructureKind.options
    .flatMap((kind) =>
      collectWalkingSpans(
        segments,
        cumulative,
        ({ edge }) => edge !== undefined && structures.get(edge) === kind,
        ROUTE_STRUCTURE_SPAN_MAX,
      ).map((span) => ({ ...span, kind })),
    )
    .filter(({ start_m, end_m }) => end_m > start_m)
    .sort((a, b) => a.start_m - b.start_m)
    .slice(0, ROUTE_STRUCTURE_SPAN_MAX);
}
