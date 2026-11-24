import { describe, expect, it } from 'vitest';
import { createGbisArrivalSource } from '../src/transit/gbis-client.ts';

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
