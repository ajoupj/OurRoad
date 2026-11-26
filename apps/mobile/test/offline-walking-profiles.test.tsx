import {
  WalkRouteResponse,
  type ConstraintKey,
  type PreferenceKey,
  type WalkRouteProfile,
} from '@modu/contracts';
import { localFrame, type LatLng } from '@modu/nav-core';
import { mapStyle } from '@modu/ui/map';
import suwonPlaces from '../assets/offline/suwon-places.json';
import { navScene } from '../src/features/navigate/map-scene.ts';
import { currentCautionKinds } from '../src/features/navigate/unverified.ts';
import {
  decodeWalkingPack,
  OfflineEdgeFlag,
  type WalkingStructureData,
} from '../src/features/offline/pack.ts';
import { routeOfflineWalk, routeOfflineWalkAsync } from '../src/features/offline/solver.ts';
import { routeAtMapPress, routeCautionSpans, routeScene } from '../src/features/routes/present.ts';

jest.mock('../src/features/search/places.ts', () => ({ distanceParts: jest.fn() }));

const origin = { lat: 37.267, lng: 127.003 };
const profileNames = ['DEFAULT', 'MOBILITY', 'SAFETY', 'COMFORT', 'REST'] as const;
const noData = 255;
const graphHash = '00'.repeat(32);

type Branch = {
  y: number;
  stairs?: boolean;
  crossing?: boolean;
  tactile?: boolean;
  slope?: number;
  terrainSlope?: number;
  width?: number;
  kerb?: number;
  green?: number | [number, number];
  shade?: number | [number, number];
};

function fixture(branches: Branch[], start: LatLng = origin, structures?: WalkingStructureData) {
  const frame = localFrame(start);
  const destination = frame.toLatLng({ x: 160, y: 0 });
  const nodes = [start, destination, ...branches.map(({ y }) => frame.toLatLng({ x: 80, y }))];
  const ring = [
    [126, 36],
    [128, 36],
    [128, 38],
    [126, 38],
    [126, 36],
  ];
  const ascii = (input: string) => Uint8Array.from(Array.from(input, (c) => c.charCodeAt(0)));
  const area = ascii(JSON.stringify({ type: 'Polygon', coordinates: [ring] }));
  const bytes = new Uint8Array(20 + nodes.length * 8 + branches.length * 44 + area.length);
  const graphView = new DataView(bytes.buffer);
  const environment = new Uint8Array(44 + branches.length * 6);
  const terrain = new Uint8Array(44 + branches.length * 2).fill(noData, 44);
  bytes.set(ascii('ORWALK01'));
  graphView.setUint32(8, nodes.length, true);
  graphView.setUint32(12, branches.length * 2, true);
  graphView.setUint32(16, area.length, true);
  environment.set(ascii('ORWENV01'));
  new DataView(environment.buffer).setUint32(8, branches.length * 2, true);
  terrain.set(ascii('ORWTRN01'));
  new DataView(terrain.buffer).setUint32(8, branches.length * 2, true);

  for (const [i, point] of nodes.entries()) {
    graphView.setInt32(20 + i * 8, Math.round(point.lng * 1_000_000), true);
    graphView.setInt32(24 + i * 8, Math.round(point.lat * 1_000_000), true);
  }
  const edges = 20 + nodes.length * 8;
  const flag = (value: boolean | undefined, shift: number) =>
    (value === undefined ? 0 : value ? 2 : 1) << shift;
  for (const [i, branch] of branches.entries()) {
    const links = [
      [0, i + 2],
      [i + 2, 1],
    ] as const;
    for (const [j, [from, to]] of links.entries()) {
      const edge = edges + (i * 2 + j) * 22;
      graphView.setUint32(edge, from, true);
      graphView.setUint32(edge + 4, to, true);
      graphView.setUint16(edge + 8, Math.round(Math.hypot(80, branch.y) * 10), true);
      graphView.setInt16(
        edge + 10,
        branch.slope === undefined ? -32_768 : branch.slope * 100,
        true,
      );
      graphView.setUint16(
        edge + 12,
        branch.width === undefined ? 65_535 : branch.width * 100,
        true,
      );
      graphView.setUint16(edge + 14, branch.kerb === undefined ? 65_535 : branch.kerb * 10, true);
      graphView.setUint16(
        edge + 16,
        flag(branch.stairs, OfflineEdgeFlag.steps) |
          flag(branch.crossing, OfflineEdgeFlag.crossing) |
          flag(branch.tactile, OfflineEdgeFlag.tactile),
        true,
      );
      environment.set(
        [
          (Array.isArray(branch.green) ? branch.green[j] : branch.green) ?? noData,
          (Array.isArray(branch.shade) ? branch.shade[j] : branch.shade) ?? noData,
          noData,
        ],
        44 + (i * 2 + j) * 3,
      );
      terrain[44 + i * 2 + j] = branch.terrainSlope ?? noData;
    }
  }
  bytes.set(area, edges + branches.length * 44);
  return {
    graph: decodeWalkingPack(
      bytes,
      undefined,
      { bytes: environment, graphSha256: graphHash },
      { bytes: terrain, graphSha256: graphHash },
      structures && { data: structures, graphSha256: graphHash },
    ),
    destination,
    origin: start,
  };
}

function find(
  { graph, destination, origin }: ReturnType<typeof fixture>,
  profiles: readonly WalkRouteProfile[],
  constraints: ConstraintKey[] = [],
) {
  const result = routeOfflineWalk(graph, {
    origin,
    destination,
    constraints,
    profiles: [...profiles],
    max_alternatives: 5,
  });
  expect(WalkRouteResponse.safeParse(result).success).toBe(true);
  return result;
}

function findSelected(
  { graph, destination, origin }: ReturnType<typeof fixture>,
  profile: WalkRouteProfile,
  options: {
    max_alternatives?: number;
    pace?: 'NORMAL' | 'TIRED';
    constraints?: ConstraintKey[];
  } = {},
) {
  return WalkRouteResponse.parse(
    routeOfflineWalk(graph, { origin, destination, constraints: [], profile, ...options }),
  );
}

function findCustom(
  { graph, destination, origin }: ReturnType<typeof fixture>,
  preferences: PreferenceKey[],
  options: { constraints?: ConstraintKey[]; pace?: 'TIRED'; max_alternatives?: number } = {},
) {
  return WalkRouteResponse.parse(
    routeOfflineWalk(graph, {
      origin,
      destination,
      constraints: [],
      preferences,
      max_alternatives: 1,
      ...options,
    }),
  );
}

const varied = [
  { y: 0, stairs: true, crossing: true, width: 0.9, green: 5, shade: 5 },
  { y: 23, width: 1.8, slope: 1, green: 10, shade: 10 },
  { y: -19, tactile: true, green: 15, shade: 10 },
  { y: 37, green: 90, shade: 95 },
];

test.each([
  { profile: 'COMFORT' as const },
  { profiles: [...profileNames] },
  { preferences: ['PREFER_GREEN' as const] },
])('keeps cooperative route results equal to the synchronous results (%j)', async (options) => {
  const { graph, origin, destination } = fixture(varied);
  const request = { origin, destination, constraints: [], max_alternatives: 4, ...options };
  const at = new Date('2026-11-25T00:00:00Z');
  const expected = routeOfflineWalk(graph, request, at);
  expect(expected.routes.length).toBeGreaterThan(0);
  expect(await routeOfflineWalkAsync(graph, request, undefined, at)).toEqual({
    ...expected,
    request_id: expect.any(String),
    routes: expected.routes.map((route) => ({ ...route, route_id: expect.any(String) })),
  });
});

test('stops cooperative route calculation at a checkpoint when aborted during a search', async () => {
  const { graph, origin, destination } = fixture(varied);
  const controller = new AbortController();
  const firstOutgoing = graph.firstOutgoing.bind(graph);
  const search = jest.spyOn(graph, 'firstOutgoing').mockImplementation((node) => {
    controller.abort();
    return firstOutgoing(node);
  });

  await expect(
    routeOfflineWalkAsync(graph, { origin, destination, constraints: [] }, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(search).toHaveBeenCalled();
});

test('uses named rule weights and keeps the reference route shortest', () => {
  const { routes } = find(fixture(varied), profileNames);
  const routeFor = (profile: WalkRouteProfile) =>
    routes.find((route) => route.profiles?.includes(profile));
  const base = routeFor('DEFAULT');
  expect(base).toBe(routes[0]);
  expect(base?.distance_m).toBe(Math.min(...routes.map((route) => route.distance_m)));
  expect(
    routeFor('MOBILITY')?.caution_spans?.some((s) => s.constraint === 'AVOID_STAIRS'),
  ).toBeFalsy();
  expect(routeFor('MOBILITY')?.geometry.coordinates).not.toEqual(base?.geometry.coordinates);
  expect(routeFor('SAFETY')?.geometry.coordinates[1]?.[1]).toBeLessThan(origin.lat);
  expect(routeFor('COMFORT')?.environment).toMatchObject({
    shade_percent: 95,
    ranking_applied: true,
  });
});

test('ranks at most four distinct routes for the chosen profile by its rule cost', () => {
  const graph = fixture([
    { y: 0, green: 60, shade: 30 },
    { y: 12, green: 60, shade: 45 },
    { y: 25, green: 60, shade: 67 },
    { y: -20, green: 60, shade: 82 },
    { y: 32, green: 60, shade: 99 },
    { y: -32, green: 60, shade: 83 },
    { y: 89, green: 60, shade: 100 },
  ]);
  const { routes } = findSelected(graph, 'COMFORT', { max_alternatives: 5 });
  expect(routes.map((route) => route.profiles)).toEqual(
    Array.from({ length: 4 }, () => ['COMFORT']),
  );
  expect(routes.map((route) => route.rank)).toEqual([1, 2, 3, 4]);
  expect(routes.map((route) => route.environment?.shade_percent)).toEqual([99, 82, 83, 67]);
  expect(new Set(routes.map((route) => JSON.stringify(route.geometry))).size).toBe(4);

  const { routes: shortest } = findSelected(graph, 'DEFAULT', { max_alternatives: 2 });
  expect(shortest.map((route) => route.profiles)).toEqual([['DEFAULT'], ['DEFAULT']]);
  expect(shortest.map((route) => route.distance_m)).toEqual([160, 162]);
});

test('uses the chosen rule with hard constraints and limits tired detours', () => {
  const graph = fixture([
    { y: 0, green: 10, shade: 10 },
    { y: 13, green: 90, shade: 100, stairs: true },
    { y: 35, green: 20, shade: 30 },
    { y: -49, green: 90, shade: 95 },
  ]);
  const result = findSelected(graph, 'COMFORT', { pace: 'TIRED', constraints: ['AVOID_STAIRS'] });
  expect(result.routes.map((route) => route.environment?.shade_percent)).toEqual([30, 10]);
  expect(result.routes.every((route) => route.profiles?.[0] === 'COMFORT')).toBe(true);
  expect(
    result.routes.some((route) =>
      route.caution_spans?.some((span) => span.constraint === 'AVOID_STAIRS'),
    ),
  ).toBe(false);
  expect(findSelected(graph, 'COMFORT', { max_alternatives: 1 }).routes).toHaveLength(1);
});

test('keeps connected routes and alternatives when the profile has no supporting evidence', () => {
  const graph = fixture([{ y: 0 }, { y: 18 }, { y: -24 }]);
  const response = findSelected(graph, 'COMFORT', { max_alternatives: 4 });
  expect(response.no_route_reason).toBeNull();
  expect(response.fallback).toEqual([{ level: 'BASIC', reason: 'PROFILE_UNAVAILABLE' }]);
  expect(response.routes.map((route) => route.profiles)).toEqual([
    ['DEFAULT'],
    ['DEFAULT'],
    ['DEFAULT'],
  ]);
  expect(response.routes[0]?.distance_m).toBe(160);
  expect(response.conditions_relaxed).toBe(false);
  expect(find(graph, ['COMFORT']).routes[0]?.profiles).toEqual(['DEFAULT']);
});

test('puts supported routes first and fills spare slots with eligible alternatives', () => {
  const graph = fixture([{ y: 0 }, { y: 22, green: 70 }, { y: -26 }, { y: 13, stairs: true }]);
  const response = findSelected(graph, 'COMFORT', {
    max_alternatives: 4,
    constraints: ['AVOID_STAIRS'],
  });
  expect(response.routes.map((route) => route.profiles)).toEqual([
    ['COMFORT'],
    ['DEFAULT'],
    ['DEFAULT'],
  ]);
  expect(response.routes[0]?.environment?.green_cover_percent).toBe(70);
  expect(response.routes.every((route) => !route.caution_spans?.length)).toBe(true);
  expect(response.conditions_relaxed).toBe(false);
});

test('never falls back to stairs for the mobility profile', () => {
  const response = findSelected(fixture([{ y: 0, stairs: true }]), 'MOBILITY');
  expect(response).toMatchObject({
    no_route_reason: 'PROFILE_UNAVAILABLE',
    routes: [],
    conditions_relaxed: false,
  });
});

test('keeps a measured green or shaded route when whole-route coverage is incomplete', () => {
  const graph = fixture([
    { y: 0 },
    { y: 19, green: [80, noData] },
    { y: -25, shade: [noData, 90] },
  ]);
  const { routes } = findSelected(graph, 'COMFORT');
  expect(routes.map((route) => route.profiles)).toEqual([['COMFORT'], ['COMFORT'], ['DEFAULT']]);
  expect(routes.every((route) => route.environment === null)).toBe(true);
  expect(routes.flatMap((route) => route.environment_spans?.map((span) => span.kind))).toEqual(
    expect.arrayContaining(['GREEN', 'SHADE']),
  );
});

test('keeps personal constraints across every profiled route', () => {
  const { routes } = find(fixture(varied), profileNames, ['AVOID_STAIRS']);
  expect(routes.length).toBeGreaterThan(0);
  for (const route of routes) {
    expect(route.caution_spans?.some((span) => span.constraint === 'AVOID_STAIRS')).toBeFalsy();
    expect(route.status).toBe('PARTLY_UNVERIFIED');
  }
});

test('mobility avoids a recorded high kerb even with no other evidence on the alternative', () => {
  const graph = fixture([{ y: 0, kerb: 5 }, { y: 25 }]);
  const basic = findSelected(graph, 'DEFAULT').routes[0];
  const mobility = findSelected(graph, 'MOBILITY').routes;
  expect(basic?.caution_spans?.some((span) => span.constraint === 'AVOID_KERB')).toBe(true);
  expect(mobility).toHaveLength(1);
  expect(mobility[0]).toMatchObject({ profiles: ['MOBILITY'], status: 'PARTLY_UNVERIFIED' });
  expect(mobility[0]?.geometry.coordinates[1]?.[1]).toBeGreaterThan(origin.lat);
  expect(mobility[0]?.caution_spans?.some((span) => span.constraint === 'AVOID_KERB')).toBeFalsy();
});

test('uses recorded greenery, shade and walking obstacles in both route maps', () => {
  const result = findSelected(
    fixture([{ y: 0, green: 75, shade: 82, stairs: true, slope: 15, width: 0.7, kerb: 8 }]),
    'DEFAULT',
  );
  const route = result.routes[0]!;
  const scene = routeScene(result, route.rank, null, null);
  expect(scene.markers.map((marker) => marker.routeFeature)).toEqual(['GREEN', 'SHADE']);
  const verifiedCautions = routeCautionSpans(route);
  const narrow = verifiedCautions.find(({ constraint }) => constraint === 'AVOID_NARROW')!;
  expect(currentCautionKinds(verifiedCautions, narrow.start_m)).toContain('AVOID_NARROW');
  expect(currentCautionKinds(verifiedCautions, narrow.end_m)).not.toContain('AVOID_NARROW');
  expect(scene.markers[0]?.position).not.toEqual(scene.markers[1]?.position);
  expect(scene.blocked).toEqual(
    expect.arrayContaining(
      ['STAIRS', 'STEEP_SLOPE', 'NARROW', 'KERB'].map((kind) =>
        expect.objectContaining({ kind, onRoute: true }),
      ),
    ),
  );
  expect(navScene({ route, alongM: 0, nextSeq: null, showStart: false }).markers).toEqual(
    expect.arrayContaining(scene.markers),
  );
  const finished = navScene({ route, alongM: route.distance_m, nextSeq: null, showStart: false });
  expect(finished.markers.some(({ routeFeature }) => !!routeFeature)).toBe(false);
  expect(finished.blocked.some(({ kind }) => kind === 'STAIRS')).toBe(false);
});

test('gives routes with the same profile distinct colors and keeps them on selection', () => {
  const result = findSelected(fixture([{ y: 0 }, { y: 41 }, { y: -22 }, { y: 21 }]), 'DEFAULT', {
    max_alternatives: 4,
  });
  expect(result.routes).toHaveLength(4);
  const [chosen, other] = result.routes;
  const scene = routeScene(result, chosen!.rank, null, null);
  expect(scene.routes.map(({ candidateRank }) => candidateRank)).toEqual(
    result.routes.map(({ rank }) => rank),
  );
  for (const mode of ['standard', 'high'] as const) {
    const colors = mapStyle({ mode }).routeCandidateColors!;
    expect(new Set(scene.routes.map(({ candidateRank }) => colors[candidateRank! - 1])).size).toBe(
      scene.routes.length,
    );
  }
  expect(scene.routes[0]?.label).toMatch(/분/);
  expect(scene.routes[1]?.label).toBe('대안 1');
  expect(scene.routes[0]?.labelAt).not.toEqual(scene.routes[1]?.labelAt);
  const switched = routeScene(result, other!.rank, null, null);
  expect(switched.routes.map(({ candidateRank, labelAt }) => ({ candidateRank, labelAt }))).toEqual(
    scene.routes.map(({ candidateRank, labelAt }) => ({ candidateRank, labelAt })),
  );
  expect(switched.unverified?.every(({ candidateRank }) => candidateRank === other!.rank)).toBe(
    true,
  );
  expect(scene.markers).toEqual([]);
  const [lng, lat] = other!.geometry.coordinates[1]!;
  expect(routeAtMapPress(scene.routes, { lat, lng, metersPerPixel: 1 })).toBe(other!.route_id);
  expect(routeAtMapPress(scene.routes, { ...origin, metersPerPixel: 1 })).toBe(chosen!.route_id);
  expect(routeAtMapPress(scene.routes, { lat: 37.4, lng: 127, metersPerPixel: 1 })).toBeUndefined();
});

test('shows recorded crossings on the route map until the guide passes them', () => {
  const result = find(fixture(varied), profileNames);
  const route = result.routes[0]!;
  expect(route.crossing_spans).toEqual([
    { start_m: 0, end_m: route.distance_m, geometry: route.geometry },
  ]);
  const isCrossing = (condition: { kind: string }) => condition.kind === 'CROSSING';
  const scene = routeScene(result, route.rank, null, null);
  expect(scene.routeConditions?.filter(isCrossing)).toEqual([
    {
      id: expect.any(String),
      kind: 'CROSSING',
      path: route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
    },
  ]);
  expect(
    navScene({ route, alongM: 0, nextSeq: null, showStart: false }).routeConditions?.some(
      isCrossing,
    ),
  ).toBe(true);
  const passed = navScene({ route, alongM: route.distance_m, nextSeq: null, showStart: false });
  expect((passed.routeConditions ?? []).some(isCrossing)).toBe(false);
  expect(result.routes.slice(1).every((route) => route.crossing_spans === undefined)).toBe(true);
});

test('labels only the structures on each selected path and preserves routing and cautions', () => {
  const branches = [{ y: 0, stairs: true }, { y: 20 }];
  const structures = {
    graphSha256: graphHash,
    bridgeEdges: [0],
    overpassEdges: [2, 3],
    tunnelEdges: [1],
  };
  const before = fixture(branches);
  const after = fixture(branches, origin, structures);
  const offsetOrigin = localFrame(origin).toLatLng({ x: -10, y: 0 });
  const options = { max_alternatives: 2 };
  const baseline = findSelected({ ...before, origin: offsetOrigin }, 'DEFAULT', options);
  const result = findSelected({ ...after, origin: offsetOrigin }, 'DEFAULT', options);
  expect(result.routes.map((route) => route.geometry)).toEqual(
    baseline.routes.map((route) => route.geometry),
  );

  const [primary, alternative] = result.routes;
  expect(primary?.caution_spans).toEqual(baseline.routes[0]?.caution_spans);
  expect(primary?.caution_spans?.[0]?.constraint).toBe('AVOID_STAIRS');
  expect(primary?.structure_spans?.map((span) => span.kind)).toEqual([
    'FOOTBRIDGE',
    'PEDESTRIAN_TUNNEL',
  ]);
  const bridge = primary!.structure_spans![0]!;
  expect(bridge.start_m).toBeGreaterThan(0);
  expect(alternative?.structure_spans?.map((span) => span.kind)).toEqual(['ROAD_OVERPASS']);
  expect(routeScene(result, 1, null, null).markers.map((marker) => marker.label)).toEqual([
    '보행교',
    '보행 지하통로',
  ]);
  expect(routeScene(result, 2, null, null).markers.map((marker) => marker.label)).toEqual(['육교']);
  const navigation = navScene({
    route: primary!,
    alongM: bridge.end_m,
    nextSeq: null,
    showStart: false,
  });
  expect(navigation.markers.filter(({ id }) => id.startsWith('structure-'))).toMatchObject([
    { label: '보행 지하통로' },
  ]);
});

test('places a bridge label away from the route choice and next instruction on its own path', () => {
  const graph = fixture([{ y: 0 }], origin, {
    graphSha256: graphHash,
    bridgeEdges: [0, 1],
    overpassEdges: [],
    tunnelEdges: [],
  });
  const result = findSelected(graph, 'DEFAULT');
  const route = result.routes[0]!;
  const mid = localFrame(origin).toLatLng({ x: 80, y: 0 });
  const scene = routeScene(result, route.rank, origin, graph.destination);
  const bridge = scene.markers.find(({ label }) => label === '보행교')!;
  expect(bridge.position.lng).not.toBeCloseTo(scene.routes[0]!.labelAt!.lng, 5);
  const guiding = navScene({
    route: { ...route, maneuvers: [{ ...route.maneuvers[0]!, seq: 1, at: mid, type: 'STRAIGHT' }] },
    alongM: 0,
    nextSeq: 1,
    showStart: true,
  });
  expect(guiding.markers.find(({ id }) => id === 'next')?.position).toEqual(mid);
  const position = guiding.markers.find(({ label }) => label === '보행교')!.position;
  expect(position.lat).toBeCloseTo(origin.lat, 6);
  expect(position.lng).not.toBeCloseTo(mid.lng, 5);
  expect(position.lng).toBeGreaterThan(origin.lng);
  expect(position.lng).toBeLessThan(graph.destination.lng);
});

test.each([
  { graphSha256: 'FF'.repeat(32), bridgeEdges: [0], overpassEdges: [] },
  { graphSha256: graphHash, bridgeEdges: [0], overpassEdges: [0] },
  { graphSha256: graphHash, bridgeEdges: [2], overpassEdges: [] },
])('drops a mismatched structure overlay and still finds a walking path (%j)', (overlay) => {
  const graph = fixture([{ y: 0 }], origin, { ...overlay, tunnelEdges: [] });
  const result = findSelected(graph, 'DEFAULT');
  expect(result.routes).toHaveLength(1);
  expect(result.routes[0]?.structure_spans).toBeUndefined();
});

test('avoids a recorded narrow sidewalk even when it has tactile paving', () => {
  const { routes } = find(fixture([{ y: 0, width: 0.9, tactile: true }, { y: 20 }]), [
    'DEFAULT',
    'SAFETY',
  ]);
  expect(routes.map((route) => route.profiles)).toEqual([['DEFAULT'], ['SAFETY']]);
  expect(routes[1]?.geometry.coordinates[1]?.[1]).toBeGreaterThan(origin.lat);
});

test('shows unavailable profile when evidence is missing and merges identical geometry', () => {
  const unknown = find(fixture([{ y: 0 }]), ['COMFORT']);
  expect(unknown.routes.map((route) => route.profiles)).toEqual([['DEFAULT']]);
  const common = find(
    fixture([{ y: 0, width: 2, slope: 1, tactile: true, green: 20, shade: 40 }]),
    profileNames,
  );
  expect(common.routes).toHaveLength(1);
  expect(common.routes[0]?.profiles).toEqual(
    expect.arrayContaining(['DEFAULT', 'MOBILITY', 'SAFETY', 'COMFORT']),
  );
});

test('counts real mapped rest places without inventing verified facilities', () => {
  const mapped = suwonPlaces.places.find(
    (place) => 'facilityType' in place && place.facilityType === 'REST_AREA',
  )!;
  const { routes } = find(fixture([{ y: 0 }], { lat: mapped.lat, lng: mapped.lng }), ['REST']);
  expect(routes[0]).toMatchObject({
    profiles: ['REST'],
    rest_facilities: [],
    status: 'PARTLY_UNVERIFIED',
  });
  expect(routes[0]?.mapped_rest_place_count).toBeGreaterThan(0);
});

test('custom tactile and gentle preferences can change the first and only route', () => {
  const graph = fixture([
    { y: 0, slope: 8 },
    { y: 19, tactile: true },
    { y: -27, slope: 0 },
  ]);
  const baseline = findCustom(graph, []).routes[0]!;
  expect(baseline.distance_m).toBe(160);
  const tactile = findCustom(graph, ['PREFER_TACTILE']).routes[0]!;
  const gentle = findCustom(graph, ['PREFER_GENTLE']).routes[0]!;
  expect(tactile.geometry.coordinates[1]?.[1]).toBeGreaterThan(origin.lat);
  expect(gentle.geometry.coordinates[1]?.[1]).toBeLessThan(origin.lat);
  expect(gentle.status).toBe('PARTLY_UNVERIFIED');
  expect(findCustom(graph, ['PREFER_SMOOTH', 'HEAT_REFERENCE']).routes[0]?.geometry).toEqual(
    baseline.geometry,
  );
});

test('terrain grades inform the mobility and gentle rules without becoming measured obstacles', () => {
  const routes = fixture([
    { y: 0, terrainSlope: 18 },
    { y: 20, terrainSlope: 2 },
  ]);
  const baseline = findSelected(routes, 'DEFAULT', { constraints: ['AVOID_STEEP_SLOPE'] })
    .routes[0]!;
  expect(baseline.distance_m).toBe(160);
  expect(baseline.caution_spans).toBeUndefined();
  expect(baseline.constraint_checks).toEqual([
    expect.objectContaining({ constraint: 'AVOID_STEEP_SLOPE', result: 'PARTLY_UNKNOWN' }),
  ]);
  for (const preferred of [
    findSelected(routes, 'MOBILITY').routes[0],
    findCustom(routes, ['PREFER_GENTLE']).routes[0],
  ]) {
    expect(preferred?.geometry.coordinates[1]?.[1]).toBeGreaterThan(origin.lat);
    expect(preferred?.status).toBe('PARTLY_UNVERIFIED');
  }
});

test('a measured slope takes precedence over the terrain estimate', () => {
  const routes = fixture([
    { y: 0, slope: 1, terrainSlope: 20 },
    { y: 20, slope: 16, terrainSlope: 0 },
  ]);
  expect(findSelected(routes, 'MOBILITY').routes[0]?.distance_m).toBe(160);
  expect(findCustom(routes, ['PREFER_GENTLE']).routes[0]?.distance_m).toBe(160);
});

test('custom greenery, shade and crossing preferences also apply to single-route reroutes', () => {
  const graph = fixture([
    { y: 0, green: 10, shade: 10, crossing: true },
    { y: 26, green: 75, shade: 80, crossing: false },
  ]);
  for (const preference of ['PREFER_GREEN', 'PREFER_SHADE', 'PREFER_FEW_CROSSINGS'] as const) {
    const { routes } = findCustom(graph, [preference]);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.geometry.coordinates[1]?.[1]).toBeGreaterThan(origin.lat);
  }
  const { routes } = findCustom(graph, ['PREFER_GREEN'], { max_alternatives: 2 });
  expect(routes[0]?.environment?.ranking_applied).toBe(true);
  expect(routes[1]?.distance_m).toBe(160);
});

test('custom preference discovery respects mandatory constraints and the tired detour limit', () => {
  const graph = fixture([
    { y: 0, slope: 8 },
    { y: 19, slope: 0, stairs: true, tactile: true },
    { y: -55, slope: 0 },
  ]);
  const { routes } = findCustom(graph, ['PREFER_GENTLE', 'PREFER_TACTILE'], {
    pace: 'TIRED',
    constraints: ['AVOID_STAIRS'],
  });
  expect(routes).toHaveLength(1);
  expect(routes[0]?.distance_m).toBe(160);
  expect(routes[0]?.caution_spans?.some((span) => span.constraint === 'AVOID_STAIRS')).toBeFalsy();
});

test('custom rest preferences use mapped places and favor shorter gaps between them', () => {
  const places = suwonPlaces.places.filter(
    (place) =>
      'facilityType' in place &&
      (place.facilityType === 'REST_AREA' || place.facilityType === 'SHELTER'),
  );
  const isolated = places.find((place) => {
    const frame = localFrame(place);
    return places.every((other) => {
      if (place === other) return true;
      const { x, y } = frame.toXY(other);
      return Math.hypot(x, y) > 300;
    });
  })!;
  const frame = localFrame(isolated);
  const withPlace = fixture([{ y: 0 }, { y: 45 }], frame.toLatLng({ x: -80, y: -115 }));
  const resting = findCustom(withPlace, ['PREFER_REST']).routes[0]!;
  expect(resting.distance_m).toBeGreaterThan(160);
  expect(resting.mapped_rest_place_count).toBe(1);
  expect(resting.rest_facilities).toEqual([]);

  const spacing = fixture([{ y: 0 }, { y: 48 }], frame.toLatLng({ x: -15, y: -97 }));
  const onePlace = findCustom(spacing, ['PREFER_REST']).routes[0]!;
  const shorterGap = findCustom(spacing, ['PREFER_REST_SPACING']).routes[0]!;
  expect(onePlace.mapped_rest_place_count).toBe(1);
  expect(shorterGap.mapped_rest_place_count).toBe(1);
  expect(onePlace.distance_m).toBe(160);
  expect(shorterGap.distance_m).toBeGreaterThan(onePlace.distance_m);
});
