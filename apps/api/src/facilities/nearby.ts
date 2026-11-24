import {
  FACILITY_TYPES_BY_INTEREST,
  listsUnverifiedFacilities,
  type FacilitiesNearbyRequest,
  type FacilitiesNearbyResponse,
  type FacilityInterest,
  type NearbyFacilityItem,
} from '@modu/contracts';
import { decideAccess } from '@modu/core';
import {
  findUnverifiedFacilitiesNearby,
  isJinjuPoint,
  jinjuPublicFacilities,
} from '@modu/nav-core';
import { ProblemError } from '../platform/problem.ts';
import { loadRoutingArea, type Queryable } from '../routing/area.sql.ts';
import type { RoutingPolicy } from '../routing/policy.ts';
import { accessGraph, accessInfo, boxArgs, entryEdgesFor, regionOf } from './along-route.ts';

export const NEARBY_ANCHOR_M = 50;
export const NEARBY_LINK_FACTOR = 1.5;

const CANDIDATES_SQL = `
with c as (select st_setsrid(st_makepoint($1, $2), 4326) as g),
     f as (
       select 'fac:' || f.public_id as key, f.public_id as facility_id, f.type, f.name, st_y(f.geom) as lat, st_x(f.geom) as lng,
              f.geom, f.accessibility, f.source_type,
              st_x(coalesce(f.entrance_geom, f.geom)) as entry_lng, st_y(coalesce(f.entrance_geom, f.geom)) as entry_lat,
              to_char(f.verified_at, 'YYYY-MM-DD') as verified_at, f.is_demo
         from core.facility f
        where f.region_id = $3 and f.status = 'ACTIVE' and f.type = any($4::text[])
          and f.geom && st_expand(st_setsrid(st_makepoint($1, $2), 4326), $7, $8)
       union all
       select 'bus:' || s.station_id, s.station_id, 'BUS_STOP', s.name, st_y(s.geom), st_x(s.geom),
              s.geom, '{}'::jsonb, 'GBIS', st_x(s.geom), st_y(s.geom), null, false
         from core.bus_station s
        where $6 and s.geom && st_expand(st_setsrid(st_makepoint($1, $2), 4326), $7, $8)
     )
select f.key, f.facility_id, f.type, f.name, f.lat, f.lng, f.accessibility, f.source_type, f.verified_at, f.is_demo,
       f.entry_lng, f.entry_lat, st_distance(st_transform(f.geom, 5179), st_transform(c.g, 5179)) as distance_m
  from f, c
 where st_dwithin(st_transform(f.geom, 5179), st_transform(c.g, 5179), $5)`;

const ANCHOR_NODES_SQL = `
select n.id::int as id from core.ped_node n
 where n.region_id = $3
   and n.geom && st_expand(st_setsrid(st_makepoint($1, $2), 4326), $5, $6)
   and st_dwithin(n.geom::geography, st_setsrid(st_makepoint($1, $2), 4326)::geography, $4)`;

export async function facilitiesNearby(
  db: Queryable,
  req: FacilitiesNearbyRequest,
  policy: RoutingPolicy,
  today: string,
): Promise<FacilitiesNearbyResponse> {
  const [lng, lat] = req.center.coordinates;
  const area = await loadRoutingArea(db, { lat, lng }, { lat, lng });
  if (area.kind !== 'AREA' && isJinjuPoint({ lng, lat })) {
    return findUnverifiedFacilitiesNearby(req, jinjuPublicFacilities, policy.version);
  }
  if (area.kind === 'OUT_OF_SERVICE_AREA') {
    throw new ProblemError('validation-failed', { detail: 'center-outside-service-area' });
  }
  const regionId = area.kind === 'AREA' ? area.area.regionId : await regionOf(db, lng, lat);
  const types = req.interests
    .flatMap((i) => FACILITY_TYPES_BY_INTEREST[i])
    .filter((t) => t !== 'BUS_STOP');
  const interestOf = (type: string): FacilityInterest =>
    req.interests.find((i) => (FACILITY_TYPES_BY_INTEREST[i] as string[]).includes(type))!;
  const rows = (
    await db.query<{
      key: string;
      facility_id: string;
      type: string;
      name: string;
      lat: number;
      lng: number;
      accessibility: Record<string, unknown> | null;
      source_type: string;
      verified_at: string | null;
      is_demo: boolean;
      entry_lng: number;
      entry_lat: number;
      distance_m: number;
    }>(CANDIDATES_SQL, [
      lng,
      lat,
      regionId,
      types,
      req.radius_m,
      req.interests.includes('BUS_STOP'),
      ...boxArgs(req.radius_m, lat),
    ])
  ).rows;

  const edges = accessGraph(
    area.kind === 'AREA' ? area.area : null,
    req.constraints,
    today,
    policy,
  );
  const entry = await entryEdgesFor(db, rows, regionId, edges);
  const anchors = new Set(
    edges.size > 0
      ? (
          await db.query<{ id: number }>(ANCHOR_NODES_SQL, [
            lng,
            lat,
            regionId,
            NEARBY_ANCHOR_M,
            ...boxArgs(NEARBY_ANCHOR_M, lat),
          ])
        ).rows.map((r) => r.id)
      : [],
  );
  const limitM = Math.round(req.radius_m * NEARBY_LINK_FACTOR);

  const items: NearbyFacilityItem[] = [];
  const counts: Partial<Record<FacilityInterest, number>> = {};
  const unverifiedBy: Partial<Record<FacilityInterest, number>> = {};
  let unverified = 0;
  const listUnverified = listsUnverifiedFacilities(req.level);
  for (const r of rows) {
    const interest = interestOf(r.type);
    const a = decideAccess(edges, {
      entryEdges: entry.get(r.key) ?? [],
      routeNodes: anchors,
      limitM,
    });
    if (a.status === 'BLOCKED') continue;
    if (a.status === 'UNVERIFIED' && !listUnverified) {
      unverified += 1;
      unverifiedBy[interest] = (unverifiedBy[interest] ?? 0) + 1;
      continue;
    }
    counts[interest] = (counts[interest] ?? 0) + 1;
    items.push({
      facility_id: r.facility_id,
      interest,
      type: r.type as NearbyFacilityItem['type'],
      name: r.name,
      lat: r.lat,
      lng: r.lng,
      distance_m: Math.round(r.distance_m),
      access_status: a.status,
      access_walk_m: a.status === 'VERIFIED' ? (a.walkM ?? 0) : null,
      access_info: accessInfo(r.accessibility ?? {}, r.verified_at),
      source_label_key: `fac.source.${r.source_type.toLowerCase()}`,
      verified_at: r.verified_at,
      is_demo: r.is_demo,
    });
  }
  const rank = (x: NearbyFacilityItem) => (x.access_status === 'VERIFIED' ? 0 : 1);
  items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      a.distance_m - b.distance_m ||
      a.facility_id.localeCompare(b.facility_id),
  );
  return {
    radius_m: req.radius_m,
    policy_version: policy.version,
    items,
    unverified_count: unverified,
    unverified_count_by_interest: unverifiedBy,
    counts_by_interest: counts,
  };
}
