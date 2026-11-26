import type { BusRouteHit, RouteStopsResponse, TransitStationArrival } from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { TagoTransitSource } from '@modu/nav-core/transit';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { useZodSchemas } from '../src/platform/validation.ts';
import { registerTransitRoutes } from '../src/transit/routes.ts';

const routeId = '200000001';
const hit: BusRouteHit = {
  id: routeId,
  number: '13',
  type: null,
  start: null,
  end: null,
  nearestStop: null,
};
const route: RouteStopsResponse = {
  route_id: routeId,
  route_no: hit.number,
  reference_synced_at: '2026-11-25T00:00:00.000Z',
  stops: [
    {
      seq: 1,
      station_id: '200000002',
      name: '테스트 정류장',
      lat: 37.27,
      lng: 127.01,
      turn_point: false,
    },
  ],
  shape: null,
};

it('opens a live GBIS route when stored route or stop data is missing or unavailable', async () => {
  const app = Fastify();
  useZodSchemas(app);
  const query = vi.fn<() => Promise<{ rows: BusRouteHit[] }>>().mockResolvedValue({ rows: [] });
  const searchRoutes = vi.fn().mockResolvedValue([hit]);
  const fetchRouteStops = vi.fn().mockResolvedValue(route);
  registerTransitRoutes(
    {
      app,
      pool: { query } as unknown as Pool,
      requireDevice: async () => undefined,
      rateLimit: () => async () => undefined,
    },
    { gbisRoutes: { searchRoutes, fetchRouteStops } },
  );

  try {
    const request = {
      method: 'POST' as const,
      url: '/v1/transit/routes/search',
      payload: { query: '13', lat: 37.27, lng: 127.01, radius_m: 500 },
    };
    query.mockResolvedValueOnce({ rows: [hit] });
    expect((await app.inject(request)).json()).toEqual({ items: [hit] });
    expect(searchRoutes).not.toHaveBeenCalled();

    const found = await app.inject(request);
    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual({ items: [hit] });
    expect(searchRoutes).toHaveBeenCalledWith(request.payload);

    const stops = await app.inject(`/v1/transit/routes/${routeId}/stops`);
    expect(stops.statusCode).toBe(200);
    expect(stops.json()).toEqual(route);
    expect(fetchRouteStops).toHaveBeenCalledWith(routeId);

    query.mockRejectedValue(new Error('stored transit lookup unavailable'));
    const liveSearch = await app.inject(request);
    expect(liveSearch.statusCode).toBe(200);
    expect(liveSearch.json()).toEqual({ items: [hit] });
    expect(searchRoutes).toHaveBeenCalledTimes(2);

    const liveStops = await app.inject(`/v1/transit/routes/${routeId}/stops`);
    expect(liveStops.statusCode).toBe(200);
    expect(liveStops.json()).toEqual(route);
    expect(fetchRouteStops).toHaveBeenCalledTimes(2);
  } finally {
    await app.close();
  }
});

const jinju = { lat: 35.18019, lng: 128.10761, radius_m: 300 };
const tagoStation = 'TAGO-38030-JJB381235018';

it('keeps Jinju stop lookups on the Jinju path even without TAGO configured', async () => {
  const app = Fastify();
  useZodSchemas(app);
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const nearbyStopSource = vi.fn();
  registerTransitRoutes(
    {
      app,
      pool: { query } as unknown as Pool,
      requireDevice: async () => undefined,
      rateLimit: () => async () => undefined,
    },
    { nearbyStopSource },
  );
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/transit/stops/nearby',
      payload: jinju,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [] });
    expect(query).toHaveBeenCalledTimes(1);
    expect(nearbyStopSource).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

it('uses the Jinju arrival board for a route watch, including the next low-floor bus', async () => {
  const app = Fastify();
  useZodSchemas(app);
  const query = vi.fn(() => Promise.reject(new Error('Jinju arrivals must bypass the GBIS cache')));
  const fetchStation = vi.fn<() => Promise<TransitStationArrival[]>>().mockResolvedValue([
    {
      route_id: 'JJB123',
      route_no: '120',
      direction: null,
      eta_seconds: 108,
      low_floor: false,
      low_floor_eta_seconds: 310,
    },
  ]);
  registerTransitRoutes(
    {
      app,
      pool: { query } as unknown as Pool,
      requireDevice: async () => undefined,
      rateLimit: () => async () => undefined,
    },
    {
      tago: {
        fetchStation,
        nearbyStops: vi.fn(),
        searchRoutes: vi.fn(),
        fetchRouteStops: vi.fn(),
        fetchRouteVehiclePositions: vi.fn(),
        routeVehicleHint: vi.fn<TagoTransitSource['routeVehicleHint']>(() => undefined),
        fetchVehicleRouteShapes: vi
          .fn<TagoTransitSource['fetchVehicleRouteShapes']>()
          .mockResolvedValue([]),
      },
    },
  );
  const url = `/v1/transit/arrivals?station_id=${tagoStation}&route_id=`;
  try {
    const arrival = await app.inject(`${url}JJB123`);
    expect(arrival.statusCode).toBe(200);
    expect(arrival.json()).toMatchObject({
      status: 'OK',
      source_mode: 'live',
      arrivals: [
        { order: 1, predict_min: 2, low_floor: false, stable: false },
        { order: 2, predict_min: 6, low_floor: true, stable: false },
      ],
    });
    expect((await app.inject(`${url}JJB456`)).json()).toMatchObject({
      status: 'NO_SERVICE',
      arrivals: [],
    });
    expect((await app.inject(`${url}JJB-local-120-1`)).json()).toMatchObject({
      status: 'SOURCE_ERROR',
      fetched_at: null,
      arrivals: [],
    });
    expect(fetchStation).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
