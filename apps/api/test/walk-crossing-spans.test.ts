import { DEFAULT_CLIENT_POLICY, PolicyValues, WalkRoute, WalkRouteRequest } from '@modu/contracts';
import { expect, it, vi } from 'vitest';
import type { AreaEdge } from '../src/routing/area.sql.ts';
import { planBase } from '../src/routing/plan-walk.ts';
import { assembleWalkResponse } from '../src/routing/summarize.ts';

it('shares recorded crossing boundaries between the walk response and voice maneuvers', async () => {
  const geometries: [number, number][][] = [
    [
      [127, 37],
      [127.0001, 37],
    ],
    [
      [127.0001, 37],
      [127.0002, 37.0001],
      [127.0003, 37],
    ],
    [
      [127.0003, 37],
      [127.0004, 37.0001],
      [127.0005, 37],
    ],
    [
      [127.0005, 37],
      [127.0006, 37],
    ],
  ];
  const db = {
    query: vi
      .fn()
      .mockResolvedValueOnce({
        rows: geometries.map((coordinates) => ({
          r: 0,
          gj: JSON.stringify({ type: 'LineString', coordinates }),
        })),
      })
      .mockResolvedValue({ rows: [] }),
  };
  const edges = geometries.map((_, id): AreaEdge => ({
    id,
    source: id,
    target: id + 1,
    lengthM: 15,
    forward: true,
    backward: true,
    isCrossing: id === 1 || id === 2,
    groupKey: `edge-${id}`,
    groupName: null,
    groupPublicId: null,
    highway: 'footway',
    isDemo: false,
  }));
  const now = new Date('2026-11-25T00:00:00Z');
  const { policy_version: version, ...clientPolicy } = DEFAULT_CLIENT_POLICY;
  const { response } = await assembleWalkResponse(
    {
      db,
      area: {
        regionId: 1,
        edges: new Map(edges.map((edge) => [edge.id, edge])),
        evidence: new Map(),
        originSnaps: [],
        destinationSnaps: [],
      },
      decisions: null,
      now,
      plan: {
        ...planBase(version, 'BASIC', '2026-11-25', []),
        noRouteReason: null,
        unverifiedSummary: null,
        routes: [
          {
            status: 'NOT_EVALUATED',
            edgeIds: edges.map(({ id }) => id),
            segments: edges.map(({ id, source, lengthM }) => ({
              edgeId: id,
              startNode: source,
              lengthM,
              from: 0,
              to: 1,
            })),
            distanceM: 60,
            crossingCount: 1,
            unknownSegments: [],
          },
        ],
      },
      policy: {
        version,
        requireVerifiedBase: false,
        values: PolicyValues.parse({ ...clientPolicy, server: { ai_confidence_min: 0.8 } }),
        eval: {
          thresholds: DEFAULT_CLIENT_POLICY.thresholds,
          require_verified_base: false,
          acceptedPublicSources: new Set(),
        },
      },
    },
    WalkRouteRequest.parse({
      origin: { lat: 37, lng: 127 },
      destination: { lat: 37, lng: 127.0006 },
      constraints: [],
    }),
    'req_00000000000000000000000000',
  );

  const route = WalkRoute.parse(response.routes[0]);
  const start = route.maneuvers.find((maneuver) => maneuver.type === 'CROSSING')?.at;
  expect(start).toEqual({ lng: 127.0001, lat: 37 });
  expect(route.crossing_spans).toEqual([
    {
      start_m: 9,
      end_m: 66,
      geometry: {
        type: 'LineString',
        coordinates: [...geometries[1]!, ...geometries[2]!.slice(1)],
      },
    },
  ]);
});
