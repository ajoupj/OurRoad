import {
  STATION_NEARBY_MAX,
  StationsNearbyRequest,
  StationsNearbyResponse,
  SubwayArrivalsRequest,
  SubwayArrivalsResponse,
  type StationGuide,
} from '@modu/contracts';
import { createSubwayArrivalsSource } from '@modu/nav-core/transit';
import type { ServerContext } from '../context.ts';
import { LIMITS } from '../platform/rate-limit.ts';

const SQL = `
with c as (select st_transform(st_setsrid(st_makepoint($1, $2), 4326), 5179) as g)
select s.public_id as station_id, s.name, s.lines, st_y(s.geom) as lat, st_x(s.geom) as lng,
       round(st_distance(st_transform(s.geom, 5179), c.g))::int as distance_m,
       s.elevators, s.transfers, to_char(s.observed_at, 'YYYY-MM-DD') as observed_at
  from core.station_guide s, c
 where s.is_active and st_dwithin(st_transform(s.geom, 5179), c.g, $3)
 order by distance_m, s.name
 limit ${STATION_NEARBY_MAX}`;

export function registerStationRoutes(ctx: ServerContext): void {
  const { app, pool, requireDevice, rateLimit } = ctx;
  const subwayArrivals = createSubwayArrivalsSource({ apiKey: ctx.config.SEOUL_SUBWAY_API_KEY });

  app.post(
    '/v1/stations/arrivals',
    {
      schema: { body: SubwayArrivalsRequest, response: { 200: SubwayArrivalsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-028'])],
    },
    async (req) => subwayArrivals(req.body as SubwayArrivalsRequest),
  );

  app.post(
    '/v1/stations/nearby',
    {
      schema: { body: StationsNearbyRequest, response: { 200: StationsNearbyResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-024'])],
    },
    async (req) => {
      const body = req.body as StationsNearbyRequest;
      const [lng, lat] = body.center.coordinates;
      const started = Date.now();
      const { rows } = await pool.query<Omit<StationGuide, 'source_label_key'>>(SQL, [
        lng,
        lat,
        body.radius_m,
      ]);
      const items: StationGuide[] = rows.map((r) => ({ ...r, source_label_key: 'station.source' }));
      req.log.info(
        {
          event: 'stations_nearby',
          radius_m: body.radius_m,
          items: items.length,
          ms: Date.now() - started,
        },
        'stations nearby',
      );
      return { items };
    },
  );
}
