import type * as DirectTransit from '../src/api/direct-transit.ts';

jest.mock('expo-constants', () => ({
  expoConfig: {
    extra: {
      directTransit: {
        gbisServiceKey: 'gbis-fixture',
        tagoServiceKey: 'tago-fixture',
        seoulSubwayApiKey: 'subway-fixture',
      },
    },
  },
}));
jest.mock('../src/api/runtime.ts', () => ({ usesDirectNativeApi: true }));
jest.mock('../src/platform/storage.ts', () => ({ secureStore: {} }));

test('native arrivals use the corresponding provider and key without calling the web API', async () => {
  const gbisStation = '200000001';
  const tagoNode = 'JJB381235018';
  const calls: URL[] = [];
  const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.startsWith('/6410000/')) {
      return Response.json({
        response: {
          msgHeader: { resultCode: 0 },
          msgBody: {
            busArrivalList: {
              stationId: gbisStation,
              routeId: '200000002',
              routeName: '13',
              predictTimeSec1: 135,
            },
          },
        },
      });
    }
    if (url.pathname.startsWith('/1613000/')) {
      const bus = { nodeid: tagoNode, routeid: 'JJB123', routeno: '120' };
      return Response.json({
        response: {
          header: { resultCode: '00' },
          body: {
            items: {
              item: [
                { ...bus, arrtime: 110, vehicletp: '일반버스' },
                { ...bus, arrtime: 301, vehicletp: '저상버스' },
              ],
            },
          },
        },
      });
    }
    if (url.hostname === 'swopenapi.seoul.go.kr') {
      return Response.json({ errorMessage: { code: 'INFO-200' } });
    }
    throw new Error('Unexpected transit provider');
  });

  try {
    const { fetchDirectStationArrivals, fetchDirectRouteArrivals, fetchDirectSubwayArrivals } =
      jest.requireActual<typeof DirectTransit>('../src/api/direct-transit.ts');
    await expect(fetchDirectStationArrivals(gbisStation)).resolves.toMatchObject({
      status: 'live',
      items: [{ route_no: '13', eta_seconds: 135 }],
    });
    await expect(
      fetchDirectRouteArrivals(`TAGO-38030-${tagoNode}`, 'JJB123'),
    ).resolves.toMatchObject({
      status: 'OK',
      arrivals: [
        { predict_min: 2, low_floor: false },
        { predict_min: 6, low_floor: true },
      ],
    });
    await expect(
      fetchDirectSubwayArrivals(
        { station: '수원', lines: ['1호선'] },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ status: 'none' });

    expect(calls.map((url) => url.hostname)).toEqual([
      'apis.data.go.kr',
      'apis.data.go.kr',
      'swopenapi.seoul.go.kr',
    ]);
    expect(calls[0]?.searchParams.get('serviceKey')).toBe('gbis-fixture');
    expect(calls[1]?.searchParams.get('serviceKey')).toBe('tago-fixture');
    expect(calls[2]?.pathname).toContain('/api/subway/subway-fixture/');
  } finally {
    fetcher.mockRestore();
  }
});
