import { createGbisArrivalSource, createGbisRouteSource } from '@modu/nav-core/transit';
import { describe, expect, it } from 'vitest';

const stationId = '202000018';
const routeId = '223000100';
const staOrder = 51;

function routeArrival(predictions: Record<string, unknown>) {
  const source = createGbisArrivalSource({
    serviceKey: 'fixture-only',
    fetch: async () =>
      Response.json({
        response: {
          msgHeader: { resultCode: 0 },
          msgBody: {
            busArrivalItem: { stationId, routeId, staOrder, ...predictions },
          },
        },
      }),
  });
  return source.fetch({ stationId, routeId, staOrder }, async () => undefined);
}

describe('GBIS selected-route arrivals', () => {
  it('discards invalid countdown fields instead of treating them as arrival estimates', async () => {
    const response = await routeArrival({
      predictTime1: false,
      locationNo1: [],
      predictTime2: -1,
      locationNo2: 1.5,
    });

    expect(response.arrivals).toEqual([]);
  });

  it('keeps valid numeric strings and preserves missing companion values', async () => {
    const response = await routeArrival({
      predictTime1: '0',
      locationNo1: null,
      predictTime2: ' ',
      locationNo2: '3',
    });

    expect(response.noService).toBe(false);
    expect(response.arrivals).toMatchObject([
      { order: 1, predict_min: 0, remaining_stops: null },
      { order: 2, predict_min: null, remaining_stops: 3 },
    ]);
  });
});

it('uses the configured GBIS base URL for route search and stop details', async () => {
  const requested: URL[] = [];
  const source = createGbisRouteSource({
    serviceKey: 'fixture-only',
    baseUrl: 'https://gbis.example.test/custom/',
    fetch: async (input) => {
      requested.push(new URL(String(input)));
      return Response.json({ response: { msgHeader: { resultCode: 4 } } });
    },
  });

  await expect(
    source.searchRoutes({ query: '13', lat: 37.27, lng: 127.01, radius_m: 500 }),
  ).resolves.toEqual([]);
  await expect(source.fetchRouteStops(routeId)).resolves.toBeNull();
  expect(requested).toHaveLength(4);
  expect(requested.every((url) => url.origin === 'https://gbis.example.test')).toBe(true);
  expect(requested.map((url) => url.pathname)).toEqual([
    '/custom/busrouteservice/v2/getBusRouteListv2',
    '/custom/busrouteservice/v2/getBusRouteInfoItemv2',
    '/custom/busrouteservice/v2/getBusRouteStationListv2',
    '/custom/busrouteservice/v2/getBusRouteLineListv2',
  ]);
});
