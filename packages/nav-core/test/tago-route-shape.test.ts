import { expect, it } from 'vitest';
import { createTagoTransitSource } from '../src/transit/tago.ts';

const routeId = 'JJB123';
const coordinates = [
  [128.1, 35.18],
  [128.11, 35.19],
];

function envelope(items: unknown[]) {
  return Response.json({
    response: { header: { resultCode: '00' }, body: { items: { item: items } } },
  });
}

function variant(suptNo: string, stptNm: string, edpntNm: string) {
  return { routeNo: '120', suptNo, stptNm, edpntNm };
}

function source(
  startnodenm: string,
  endnodenm: string,
  variants: ReturnType<typeof variant>[],
  options: { failStops?: boolean; now?: () => Date } = {},
) {
  const pathRequests: string[] = [];
  const stopRequests: string[] = [];
  const outbound = coordinates.map(([lgtd, lttd], sqno) => ({ drct: '1', sqno, lgtd, lttd }));
  const inbound = coordinates.map(([lgtd, lttd], sqno) => ({
    drct: '2',
    sqno,
    lgtd: Number((lgtd! + 0.02).toFixed(6)),
    lttd,
  }));
  const source = createTagoTransitSource({
    serviceKey: 'test-only',
    vehicleId: () => 'test-bus',
    now: options.now ?? (() => new Date('2026-11-26T00:00:02Z')),
    fetch: async (input) => {
      const url = new URL(String(input));
      switch (url.pathname.split('/').at(-1)) {
        case 'getRouteInfoIem':
          return envelope([{ routeid: routeId, routeno: '120', startnodenm, endnodenm }]);
        case 'getRouteAcctoThrghSttnList':
          return envelope(
            coordinates.map(([gpslong, gpslati], index) => ({
              routeid: routeId,
              nodeid: `JJB${index + 1}`,
              nodenm: `정류장 ${index + 1}`,
              nodeord: index + 1,
              gpslati,
              gpslong,
            })),
          );
        case 'getRouteList':
          return Response.json({ resultCode: '00', routeAll: variants });
        case 'getRoutePath': {
          const suptNo = url.searchParams.get('suptNo')!;
          pathRequests.push(suptNo);
          return Response.json({
            resultCode: '00',
            routePath: {
              routeNo: '120',
              suptNo,
              path: [...inbound, ...outbound].reverse(),
            },
          });
        }
        case 'getRouteBsta': {
          const suptNo = url.searchParams.get('suptNo')!;
          stopRequests.push(suptNo);
          if (options.failStops) return Response.json({ resultCode: '00' });
          return Response.json({
            resultCode: '00',
            routeBsta: {
              routeNo: '120',
              suptNo,
              bsta: [
                { ...inbound[1], bstaSrvcId: '123003', bstaNm: '정류장 3' },
                { ...outbound[1], bstaSrvcId: '000123001', bstaNm: '정류장 1' },
                { ...inbound[0], bstaSrvcId: '123002', bstaNm: '정류장 2' },
              ],
            },
          });
        }
        case 'getBusLoc': {
          const suptNo = url.searchParams.get('suptNo')!;
          if (suptNo !== '7') return Response.json({ resultCode: '100', resultMsg: '[101]' });
          return Response.json({
            resultCode: '00',
            busLoc: {
              routeNo: '120',
              suptNo,
              bus: [
                {
                  vhno: 'private-test-plate',
                  ...inbound[0],
                  drct: undefined,
                  altrDtm: '20261126090000',
                  pasgBstaSrvcId: '000123002',
                },
              ],
            },
          });
        }
        default:
          throw new Error(`Unexpected provider operation ${url.pathname}`);
      }
    },
  });
  return { source, pathRequests, stopRequests };
}

it('uses the sole matching Jinju route number when one provider omits a terminal name', async () => {
  const mock = source('진주 역', '', [variant('7', '진주역', '시청')]);
  await expect(mock.source.fetchRouteStops(routeId)).resolves.toMatchObject({
    route_id: routeId,
    shape: { coordinates },
  });
  expect(mock.pathRequests).toEqual(['7']);
});

it('prefers the exact terminals among municipal variants of the same number', async () => {
  const mock = source('진주역', '시청', [
    variant('7', '시청', '진주역'),
    variant('8', '진주역', '시청'),
  ]);
  await expect(mock.source.fetchRouteStops(routeId)).resolves.toMatchObject({
    shape: { coordinates },
  });
  expect(mock.pathRequests).toEqual(['8']);
});

it.each([
  ['conflicting known endpoints', '진주역', '시청', [variant('7', '진주역', '터미널')]],
  ['reverse direction', '진주역', '시청', [variant('7', '시청', '진주역')]],
  [
    'multiple variants with an unknown endpoint',
    '진주역',
    '',
    [variant('7', '진주역', '시청'), variant('8', '진주역', '터미널')],
  ],
] as const)(
  'does not attach a potentially unrelated outline for %s',
  async (_case, start, end, variants) => {
    const mock = source(start, end, [...variants]);
    await expect(mock.source.fetchRouteStops(routeId)).resolves.toMatchObject({ shape: null });
    expect(mock.pathRequests).toEqual([]);
  },
);

it('loads only live variants and keeps the two authoritative directions separate', async () => {
  const mock = source('진주역', '시청', [
    variant('7', '진주역', '시청'),
    variant('8', '시청', '터미널'),
  ]);
  const { vehicles } = await mock.source.fetchRouteVehiclePositions(routeId, '120');
  expect(vehicles).toHaveLength(1);
  expect(vehicles[0]).toEqual({
    id: 'test-bus',
    lat: 35.18,
    lng: 128.12,
    observed_at: '2026-11-26T00:00:00.000Z',
    low_floor: null,
    direction: null,
  });
  expect(mock.source.routeVehicleHint(vehicles[0]!)).toEqual({
    variantId: 'JJB-local-120-7',
    passedStopId: '123002',
  });
  expect(mock.source.routeVehicleHint({ ...vehicles[0]! })).toBeUndefined();

  const [shapes, repeated] = await Promise.all([
    mock.source.fetchVehicleRouteShapes(routeId, '120', vehicles),
    mock.source.fetchVehicleRouteShapes(routeId, '120', vehicles),
  ]);
  expect(shapes).toEqual(repeated);
  expect(shapes).toEqual([
    {
      variantId: 'JJB-local-120-7',
      dir: '1',
      coordinates,
      stops: [expect.objectContaining({ id: '123001' })],
    },
    {
      variantId: 'JJB-local-120-7',
      dir: '2',
      coordinates: [
        [128.12, 35.18],
        [128.13, 35.19],
      ],
      stops: [expect.objectContaining({ id: '123002' }), expect.objectContaining({ id: '123003' })],
    },
  ]);
  expect(mock.pathRequests).toEqual(['7']);
  expect(mock.stopRequests).toEqual(['7']);
  await expect(mock.source.fetchRouteStops(routeId)).resolves.toMatchObject({
    shape: { coordinates },
  });
  expect(mock.pathRequests).toEqual(['7']);
  await expect(
    mock.source.fetchVehicleRouteShapes('JJB-local-120-8', '120', vehicles),
  ).resolves.toEqual([]);
});

it('retains the published path when direction-specific stops are unavailable', async () => {
  const mock = source('진주역', '시청', [variant('7', '진주역', '시청')], { failStops: true });
  const { vehicles } = await mock.source.fetchRouteVehiclePositions(routeId, '120');
  const shapes = await mock.source.fetchVehicleRouteShapes(routeId, '120', vehicles);
  expect(shapes).toHaveLength(2);
  expect(shapes[0]).toEqual({ variantId: 'JJB-local-120-7', dir: '1', coordinates });
  expect(shapes[1]?.stops).toBeUndefined();
});

it('keeps the last successful fetch time for cached route geometry and stops', async () => {
  let now = new Date('2026-11-26T00:00:02Z');
  const mock = source('진주역', '시청', [variant('7', '진주역', '시청')], { now: () => now });
  const localId = 'JJB-local-120-7';
  const firstSync = now.toISOString();
  await expect(mock.source.fetchRouteStops(localId)).resolves.toMatchObject({
    reference_synced_at: firstSync,
    shape: { coordinates, synced_at: firstSync },
  });

  now = new Date('2026-11-26T00:02:02Z');
  await expect(mock.source.fetchRouteStops(localId)).resolves.toMatchObject({
    reference_synced_at: firstSync,
    shape: { coordinates, synced_at: firstSync },
  });
  await expect(mock.source.fetchRouteStops(routeId)).resolves.toMatchObject({
    shape: { coordinates, synced_at: firstSync },
  });
  expect(mock.pathRequests).toEqual(['7']);
  expect(mock.stopRequests).toEqual(['7']);

  now = new Date('2026-11-26T00:30:02Z');
  const refreshedSync = now.toISOString();
  await expect(mock.source.fetchRouteStops(localId)).resolves.toMatchObject({
    reference_synced_at: refreshedSync,
    shape: { coordinates, synced_at: refreshedSync },
  });
  expect(mock.pathRequests).toEqual(['7', '7']);
  expect(mock.stopRequests).toEqual(['7', '7']);
});
