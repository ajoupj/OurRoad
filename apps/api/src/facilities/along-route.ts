import {
  FACILITY_RADIUS_M,
  FACILITY_ROUTE_MAX_LENGTH_M,
  FACILITY_TYPES_BY_INTEREST,
  listsUnverifiedFacilities,
  type FacilitiesAlongRouteRequest,
  type FacilitiesAlongRouteResponse,
  type FacilityInterest,
  type RouteFacilityItem,
} from '@modu/contracts';
import { ACCESS_ENTRY_RADIUS_M, decideAccess, type AccessEdge } from '@modu/core';
import {
  findUnverifiedFacilitiesAlongRoute,
  isJinjuPoint,
  jinjuPublicFacilities,
} from '@modu/nav-core';
import { degreeMargin, maxAbsLat } from '../platform/geo-box.ts';
import { decideArea } from '../routing/allowed-edges.ts';
import { inRegionSql, loadRoutingArea, type Queryable } from '../routing/area.sql.ts';
import type { RoutingPolicy } from '../routing/policy.ts';
import { ProblemError } from '../platform/problem.ts';

const ROUTE_NODE_RADIUS_M = 10;

interface Candidate {
  key: string;
  facility_id: string;
  interest: FacilityInterest;
  type: RouteFacilityItem['type'];
  name: string;
  lat: number;
  lng: number;
  entry_lng: number;
  entry_lat: number;
  along_m: number;
  offset_m: number;
  side: 'LEFT' | 'RIGHT' | 'ON_ROUTE';
  accessibility: Record<string, unknown>;
  source_type: string;
  verified_at: string | null;
  is_demo: boolean;
}

const CANDIDATES_SQL = `
with r as (select st_setsrid(st_geomfromgeojson($1), 4326) as g),
     r5 as (select st_transform(g, 5179) as g, st_length(g::geography) as len from r),
     f as (
       select 'fac:' || f.public_id as key, f.public_id as facility_id, f.type, f.name, st_y(f.geom) as lat, st_x(f.geom) as lng,
              st_transform(f.geom, 5179) as p, f.accessibility, f.source_type,
              st_x(coalesce(f.entrance_geom, f.geom)) as entry_lng, st_y(coalesce(f.entrance_geom, f.geom)) as entry_lat,
              to_char(f.verified_at, 'YYYY-MM-DD') as verified_at, f.is_demo
         from core.facility f, r, r5
        where f.region_id = $2 and f.status = 'ACTIVE' and f.type = any($3::text[])
          and f.geom && st_expand(r.g, $6, $7)
          and st_dwithin(st_transform(f.geom, 5179), r5.g, $4)
       union all
       select 'bus:' || s.station_id, s.station_id, 'BUS_STOP', s.name, st_y(s.geom), st_x(s.geom),
              st_transform(s.geom, 5179), '{}'::jsonb, 'GBIS', st_x(s.geom), st_y(s.geom), null, false
         from core.bus_station s, r, r5
        where $5 and s.geom && st_expand(r.g, $6, $7)
          and st_dwithin(st_transform(s.geom, 5179), r5.g, $4)
     )
select f.key, f.facility_id, f.type, f.name, f.lat, f.lng, f.accessibility, f.source_type, f.verified_at, f.is_demo,
       f.entry_lng, f.entry_lat,
       st_linelocatepoint(r5.g, f.p) * st_length(r5.g) as along_m,
       st_distance(f.p, r5.g) as offset_m,
       -- 진행 방향(접점 → 조금 앞) 기준 좌우: 외적 부호
       (st_x(b) - st_x(a)) * (st_y(f.p) - st_y(a)) - (st_y(b) - st_y(a)) * (st_x(f.p) - st_x(a)) as cross
  from f, r5,
       lateral (select st_lineinterpolatepoint(r5.g, least(st_linelocatepoint(r5.g, f.p), 0.999)) as a,
                       st_lineinterpolatepoint(r5.g, least(st_linelocatepoint(r5.g, f.p) + 0.001, 1)) as b) ab`;

const ENTRY_EDGES_SQL = `
select c.key, pe.id::int as edge_id,
       st_distance(pe.geom::geography, st_setsrid(st_makepoint(c.lng, c.lat), 4326)::geography) as d
  from unnest($1::text[], $2::float8[], $3::float8[]) as c(key, lng, lat)
  join core.ped_edge pe
    on pe.region_id = $4
   and pe.geom && st_expand(st_setsrid(st_makepoint(c.lng, c.lat), 4326), $6, $7)
   and st_dwithin(pe.geom::geography, st_setsrid(st_makepoint(c.lng, c.lat), 4326)::geography, $5)`;

const ROUTE_NODES_SQL = `
with r as (select st_setsrid(st_geomfromgeojson($1), 4326) as g)
select distinct n.id::int as id from core.ped_node n, r
 where n.region_id = $2 and n.geom && st_expand(r.g, $4, $5)
   and st_dwithin(n.geom::geography, r.g::geography, $3)`;

const LENGTH_SQL = `select st_length(st_setsrid(st_geomfromgeojson($1), 4326)::geography) as len`;

export const boxArgs = (radiusM: number, lat: number): [number, number] => {
  const b = degreeMargin(radiusM, lat);
  return [b.dLng, b.dLat];
};

export const presence = (v: unknown) => (v === 'PRESENT' || v === 'ABSENT' ? v : 'UNKNOWN');

export function accessInfo(accessibility: Record<string, unknown>, verifiedAt: string | null) {
  return {
    ramp: presence(accessibility.ramp),
    elevator: presence(accessibility.elevator),
    accessible_toilet: presence(accessibility.accessible_toilet),
    entrance_kerb_cm:
      typeof accessibility.entrance_kerb_cm === 'number' ? accessibility.entrance_kerb_cm : null,
    verified_at: verifiedAt,
  } as const;
}

export function accessGraph(
  area: Extract<Awaited<ReturnType<typeof loadRoutingArea>>, { kind: 'AREA' }>['area'] | null,
  constraints: FacilitiesAlongRouteRequest['constraints'],
  today: string,
  policy: RoutingPolicy,
): Map<number, AccessEdge> {
  const edges = new Map<number, AccessEdge>();
  if (!area) return edges;
  const decisions = decideArea(area, constraints, today, policy);
  for (const e of area.edges.values()) {
    const d = decisions.get(e.id);
    edges.set(e.id, {
      id: e.id,
      source: e.source,
      target: e.target,
      lengthM: e.lengthM,
      cls: d.allowed ? 'ALLOWED' : d.violation ? 'VIOLATION' : 'UNKNOWN',
    });
  }
  return edges;
}

export async function entryEdgesFor(
  db: Queryable,
  candidates: { key: string; entry_lng: number; entry_lat: number }[],
  regionId: number,
  edges: Map<number, AccessEdge>,
): Promise<Map<string, { id: number; distanceM: number }[]>> {
  const entry = new Map<string, { id: number; distanceM: number }[]>();
  if (candidates.length === 0 || edges.size === 0) return entry;
  const box = degreeMargin(
    ACCESS_ENTRY_RADIUS_M,
    maxAbsLat(candidates.map((c) => ({ lat: c.entry_lat }))),
  );
  const er = await db.query<{ key: string; edge_id: number; d: number }>(ENTRY_EDGES_SQL, [
    candidates.map((c) => c.key),
    candidates.map((c) => c.entry_lng),
    candidates.map((c) => c.entry_lat),
    regionId,
    ACCESS_ENTRY_RADIUS_M,
    box.dLng,
    box.dLat,
  ]);
  for (const r of er.rows) {
    if (!edges.has(r.edge_id)) continue;
    (entry.get(r.key) ?? entry.set(r.key, []).get(r.key)!).push({ id: r.edge_id, distanceM: r.d });
  }
  return entry;
}

export async function facilitiesAlongRoute(
  db: Queryable,
  req: FacilitiesAlongRouteRequest,
  policy: RoutingPolicy,
  today: string,
): Promise<FacilitiesAlongRouteResponse> {
  const geo = JSON.stringify(req.route.geometry);
  const len = (await db.query<{ len: number }>(LENGTH_SQL, [geo])).rows[0]!.len;
  if (!(len > 0) || len > FACILITY_ROUTE_MAX_LENGTH_M) {
    throw new ProblemError('route-geometry-invalid', { detail: 'length' });
  }
  const coords = req.route.geometry.coordinates;
  const lineLat = maxAbsLat(coords);
  const [sLng, sLat] = coords[0]!;
  const [eLng, eLat] = coords[coords.length - 1]!;
  const area = await loadRoutingArea(db, { lat: sLat, lng: sLng }, { lat: eLat, lng: eLng });
  if (
    area.kind !== 'AREA' &&
    isJinjuPoint({ lat: sLat, lng: sLng }) &&
    isJinjuPoint({ lat: eLat, lng: eLng })
  ) {
    return findUnverifiedFacilitiesAlongRoute(req, jinjuPublicFacilities, policy.version);
  }
  if (area.kind === 'OUT_OF_SERVICE_AREA') {
    throw new ProblemError('route-geometry-invalid', { detail: 'out-of-service-area' });
  }
  const regionId = area.kind === 'AREA' ? area.area.regionId : await regionOf(db, sLng, sLat);

  const types = req.interests
    .flatMap((i) => FACILITY_TYPES_BY_INTEREST[i])
    .filter((t) => t !== 'BUS_STOP');
  const wantBus = req.interests.includes('BUS_STOP');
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
      accessibility: Record<string, unknown>;
      source_type: string;
      verified_at: string | null;
      is_demo: boolean;
      entry_lng: number;
      entry_lat: number;
      along_m: number;
      offset_m: number;
      cross: number;
    }>(CANDIDATES_SQL, [
      geo,
      regionId,
      types,
      FACILITY_RADIUS_M,
      wantBus,
      ...boxArgs(FACILITY_RADIUS_M, lineLat),
    ])
  ).rows;
  const candidates: Candidate[] = rows.map((r) => ({
    key: r.key,
    facility_id: r.facility_id,
    interest: interestOf(r.type),
    type: r.type as RouteFacilityItem['type'],
    name: r.name,
    lat: r.lat,
    lng: r.lng,
    entry_lng: r.entry_lng,
    entry_lat: r.entry_lat,
    along_m: r.along_m,
    offset_m: r.offset_m,
    side: r.offset_m < 2 ? 'ON_ROUTE' : r.cross > 0 ? 'LEFT' : 'RIGHT',
    accessibility: r.accessibility ?? {},
    source_type: r.source_type,
    verified_at: r.verified_at,
    is_demo: r.is_demo,
  }));

  const edges = accessGraph(
    area.kind === 'AREA' ? area.area : null,
    req.constraints,
    today,
    policy,
  );
  const entry = await entryEdgesFor(db, candidates, regionId, edges);
  const routeNodes = new Set(
    edges.size > 0
      ? (
          await db.query<{ id: number }>(ROUTE_NODES_SQL, [
            geo,
            regionId,
            ROUTE_NODE_RADIUS_M,
            ...boxArgs(ROUTE_NODE_RADIUS_M, lineLat),
          ])
        ).rows.map((r) => r.id)
      : [],
  );

  const items: RouteFacilityItem[] = [];
  const counts: Partial<Record<FacilityInterest, number>> = {};
  const unverifiedBy: Partial<Record<FacilityInterest, number>> = {};
  let unverified = 0;
  const listUnverified = listsUnverifiedFacilities(req.level);
  for (const c of candidates) {
    const a = decideAccess(edges, { entryEdges: entry.get(c.key) ?? [], routeNodes });
    if (a.status === 'BLOCKED') continue;
    if (a.status === 'UNVERIFIED' && !listUnverified) {
      unverified += 1;
      unverifiedBy[c.interest] = (unverifiedBy[c.interest] ?? 0) + 1;
      continue;
    }
    counts[c.interest] = (counts[c.interest] ?? 0) + 1;
    items.push({
      facility_id: c.facility_id,
      interest: c.interest,
      type: c.type,
      name: c.name,
      lat: c.lat,
      lng: c.lng,
      distance_from_start_m: Math.round(c.along_m),
      side: c.side,
      offset_m: Math.round(c.offset_m),
      access_status: a.status,
      access_walk_m: a.status === 'VERIFIED' ? (a.walkM ?? 0) : null,
      access_info: accessInfo(c.accessibility, c.verified_at),
      source_label_key: `fac.source.${c.source_type.toLowerCase()}`,
      verified_at: c.verified_at,
      is_demo: c.is_demo,
    });
  }
  items.sort(
    (a, b) =>
      a.distance_from_start_m - b.distance_from_start_m ||
      a.offset_m - b.offset_m ||
      a.facility_id.localeCompare(b.facility_id),
  );
  return {
    radius_m: FACILITY_RADIUS_M,
    policy_version: policy.version,
    items,
    unverified_count: unverified,
    unverified_count_by_interest: unverifiedBy,
    counts_by_interest: counts,
  };
}

export async function regionOf(db: Queryable, lng: number, lat: number): Promise<number> {
  const r = await db.query<{ id: number }>(
    `select r.id::int as id from core.region r where r.is_active and r.boundary is not null
      and ${inRegionSql('$1', '$2')}
      order by r.id limit 1`,
    [lng, lat],
  );
  return r.rows[0]!.id;
}
