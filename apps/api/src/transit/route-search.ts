import type { BusRouteHit, BusRoutesSearchRequest } from '@modu/contracts';
import type { Pool } from '@modu/db';
import { degreeMargin } from '../platform/geo-box.ts';

export async function searchBusRoutes(
  pool: Pool,
  { lat, lng, radius_m, query }: BusRoutesSearchRequest,
): Promise<BusRouteHit[]> {
  const box = degreeMargin(radius_m, lat);
  const { rows } = await pool.query<BusRouteHit>(
    `with point as (select st_setsrid(st_makepoint($1, $2), 4326) as geom, $6::text as query),
     stops_near_point as (
       select s.station_id, s.name, st_y(s.geom) as lat, st_x(s.geom) as lng,
              st_distance(s.geom::geography, point.geom::geography) as distance
         from core.bus_station s, point
        where s.geom && st_expand(point.geom, $4, $5)
          and st_dwithin(s.geom::geography, point.geom::geography, $3)
     ), nearest as (
       select distinct on (rs.route_id) rs.route_id, nearby.*
         from stops_near_point nearby
         join core.bus_route_station rs on rs.station_id = nearby.station_id
        order by rs.route_id, nearby.distance, nearby.station_id
     )
     select r.route_id as id, r.route_no as number, nullif(btrim(r.route_type), '') as type,
            start_station.name as "start", end_station.name as "end",
            case when n.station_id is not null then json_build_object(
              'station_id', n.station_id, 'name', n.name, 'lat', n.lat, 'lng', n.lng,
              'distance_m', round(n.distance)::int
            ) end as "nearestStop"
       from core.bus_route r
       left join nearest n on n.route_id = r.route_id
       left join core.bus_station start_station on start_station.station_id = r.start_station_id
       left join core.bus_station end_station on end_station.station_id = r.end_station_id
       cross join point
      where r.route_no <> '' and (
        (point.query = '' and n.route_id is not null) or
        (point.query <> '' and (
          lower(left(r.route_no, char_length(point.query))) = lower(point.query) or
          exists (
            select 1 from core.bus_route_station rs
            join core.bus_station s on s.station_id = rs.station_id
            where rs.route_id = r.route_id and strpos(s.name, point.query) > 0
          )
        ))
      )
      order by (lower(r.route_no) = lower(point.query)) desc, n.distance nulls last,
               char_length(r.route_no), r.route_no, r.route_id
      limit 20`,
    [lng, lat, radius_m, box.dLng, box.dLat, query],
  );
  return rows;
}
