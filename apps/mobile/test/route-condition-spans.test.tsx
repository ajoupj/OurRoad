import { UnverifiedSpan, WalkRouteEnvironmentSpan } from '@modu/contracts';
import { routeCrossingSpans } from '@modu/nav-core';
import {
  routeEnvironmentSpans,
  routeStructureSpans,
} from '../src/features/offline/route-condition-spans.ts';

test('colors overlapping greenery and shade independently along measured route edges', () => {
  const estimates = [
    { model: 50, worldcover: 0, shade: 255 },
    { model: 255, worldcover: 80, shade: 60 },
    { model: 49, worldcover: 90, shade: 50 },
    undefined,
    { model: 75, worldcover: 20, shade: 255 },
  ];
  const points: [number, number][] = Array.from({ length: 7 }, (_, i) => [127 + i / 10000, 37]);
  const segments = points.slice(1).map((point, index) => ({
    ...(index < estimates.length ? { edge: index } : {}),
    coords: [points[index]!, point],
  }));

  const spans = routeEnvironmentSpans(
    { edgeEnvironment: (edge) => estimates[edge] },
    segments,
    [0, 9, 18, 27, 36, 45, 54],
  );

  expect(WalkRouteEnvironmentSpan.array().parse(spans)).toEqual([
    {
      kind: 'GREEN',
      start_m: 0,
      end_m: 18,
      geometry: { type: 'LineString', coordinates: points.slice(0, 3) },
    },
    {
      kind: 'SHADE',
      start_m: 9,
      end_m: 27,
      geometry: { type: 'LineString', coordinates: points.slice(1, 4) },
    },
    {
      kind: 'GREEN',
      start_m: 36,
      end_m: 45,
      geometry: { type: 'LineString', coordinates: points.slice(4, 6) },
    },
  ]);
});

test('retains recorded crossing geometry and breaks at a non-crossing segment or connector', () => {
  const points: [number, number][] = Array.from({ length: 7 }, (_, i) => [127 + i / 10000, 37]);
  const segments = points.slice(1).map((point, index) => ({
    ...(index === 0 ? {} : { edge: index }),
    coords: [points[index]!, point],
    isCrossing: index !== 0 && index !== 3 && index !== 5,
  }));

  const spans = routeCrossingSpans(segments, [0, 9, 18, 27, 36, 45, 54]);

  expect(UnverifiedSpan.array().parse(spans)).toEqual([
    {
      start_m: 9,
      end_m: 27,
      geometry: { type: 'LineString', coordinates: points.slice(1, 4) },
    },
    {
      start_m: 36,
      end_m: 45,
      geometry: { type: 'LineString', coordinates: points.slice(4, 6) },
    },
  ]);
});

test('omits a structure touched only by a sub-meter endpoint snap', () => {
  const structures = new Map([[1, 'ROAD_OVERPASS'] as const, [2, 'FOOTBRIDGE'] as const]);
  const start: [number, number] = [128, 35];
  const middle: [number, number] = [128.0001, 35];
  const destination: [number, number] = [128.000101, 35];
  const spans = routeStructureSpans(
    structures,
    [
      { edge: 1, coords: [start, middle] },
      { edge: 2, coords: [middle, destination] },
    ],
    [0, 9, 9.1],
  );
  expect(spans.map(({ kind }) => kind)).toEqual(['ROAD_OVERPASS']);
});
