import type { EvidenceAttribute, EvidenceSourceType, EvidenceStatus } from '@modu/contracts';
import type { EvidenceRow } from '@modu/core';
import type pg from 'pg';
import { degreeMargin } from '../platform/geo-box.ts';

export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export const SNAP_RADIUS_M = 50;
export const CONNECT_RADIUS_M = 300;
export const DEMO_CONNECT_RADIUS_M = CONNECT_RADIUS_M;
const NEAR_MAX = 200;
export const AREA_MARGIN_M = 1000;
export const CROSSING_COST_M = 20;

export interface AreaEdge {
  id: number;
  source: number;
  target: number;
  lengthM: number;
  forward: boolean;
  backward: boolean;
  isCrossing: boolean;
  groupKey: string;
  groupName: string | null;
  groupPublicId: string | null;
  highway: string;
  isDemo: boolean;
}

export interface SnapCandidate {
  edgeId: number;
  distanceM: number;
  fraction: number;
}

export interface RoutingArea {
  regionId: number;
  edges: Map<number, AreaEdge>;
  evidence: Map<number, EvidenceRow[]>;
  originSnaps: SnapCandidate[];
  destinationSnaps: SnapCandidate[];
  originNear?: SnapCandidate[];
  destinationNear?: SnapCandidate[];
  nodeKinds?: Map<number, string>;
  networkBuiltAt?: string | null;
}

export type AreaResult =
  { kind: 'OUT_OF_SERVICE_AREA' } | { kind: 'NO_NETWORK' } | { kind: 'AREA'; area: RoutingArea };

export function inRegionSql(lng: string, lat: string, alias = 'r'): string {
  const pt = `st_setsrid(st_makepoint(${lng}, ${lat}), 4326)`;
  return `(st_intersects(${alias}.boundary, ${pt}) or st_dwithin(${alias}.boundary::geography, ${pt}::geography, ${alias}.service_buffer_m))`;
}

const REGION_SQL = `
select r.id::int as id
from core.region r
where r.is_active and r.boundary is not null
  and ${inRegionSql('$1', '$2')}
  and ${inRegionSql('$3', '$4')}
order by r.id
limit 1`;

const NEAR_SQL = `
with p as (select st_setsrid(st_makepoint($2, $3), 4326) as g)
select pe.id::int as edge_id, st_distance(pe.geom::geography, p.g::geography) as d,
  st_linelocatepoint(pe.geom, p.g) as f
from core.ped_edge pe, p
where pe.region_id = $1 and pe.geom && st_expand(p.g, $5, $6)
  and st_dwithin(pe.geom::geography, p.g::geography, $4)
order by d, pe.id
limit ${NEAR_MAX}`;

async function nearSnaps(db: Queryable, regionId: number, at: LatLng): Promise<SnapCandidate[]> {
  const box = degreeMargin(CONNECT_RADIUS_M, at.lat);
  const { rows } = await db.query<{ edge_id: number; d: number; f: number }>(NEAR_SQL, [
    regionId,
    at.lng,
    at.lat,
    CONNECT_RADIUS_M,
    box.dLng,
    box.dLat,
  ]);
  return rows.map((r) => ({ edgeId: r.edge_id, distanceM: r.d, fraction: r.f }));
}

const EDGES_SQL = `
with box as (
  select st_transform(st_expand(st_transform(st_makeenvelope($2, $3, $4, $5, 4326), 5179), $6), 4326) as g
)
select pe.id::int as id, pe.source::int as source, pe.target::int as target, pe.length_m,
  pe.cost >= 0 as forward, pe.reverse_cost >= 0 as backward, pe.is_crossing,
  pe.edge_group_id::int as group_id, eg.name as group_name, eg.public_id as group_public_id, pe.highway, pe.is_demo,
  to_char(pe.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as built_on
from core.ped_edge pe
left join core.edge_group eg on eg.id = pe.edge_group_id
cross join box
where pe.region_id = $1 and pe.geom && box.g`;

const EVIDENCE_SQL = `
select e.edge_id::int as edge_id, e.attribute, e.status, e.source_type, e.source_ref, e.value_num, e.value_text,
  to_char(e.observed_at, 'YYYY-MM-DD') as observed_at,
  to_char(e.verified_at, 'YYYY-MM-DD') as verified_at,
  to_char(e.valid_until, 'YYYY-MM-DD') as valid_until
from core.edge_attribute_evidence e
where e.edge_id = any($1::bigint[]) and e.superseded_by is null`;

const NODE_KINDS_SQL = `
select n.id::int as id, n.node_kind
from core.ped_node n
where n.id = any($1::bigint[]) and n.node_kind <> 'PLAIN'`;

const bySnapOrder = (a: SnapCandidate, b: SnapCandidate) =>
  a.distanceM - b.distanceM || a.edgeId - b.edgeId;

export async function loadRoutingArea(
  db: Queryable,
  origin: LatLng,
  destination: LatLng,
): Promise<AreaResult> {
  const region = await db.query<{ id: number }>(REGION_SQL, [
    origin.lng,
    origin.lat,
    destination.lng,
    destination.lat,
  ]);
  const regionId = region.rows[0]?.id;
  if (regionId === undefined) return { kind: 'OUT_OF_SERVICE_AREA' };

  const originNear = (await nearSnaps(db, regionId, origin)).sort(bySnapOrder);
  const destinationNear = (await nearSnaps(db, regionId, destination)).sort(bySnapOrder);
  if (originNear.length === 0 || destinationNear.length === 0) return { kind: 'NO_NETWORK' };
  const within = (s: SnapCandidate) => s.distanceM <= SNAP_RADIUS_M;
  const originSnaps = originNear.filter(within);
  const destinationSnaps = destinationNear.filter(within);

  const edgesRes = await db.query<{
    id: number;
    source: number;
    target: number;
    length_m: number;
    forward: boolean;
    backward: boolean;
    is_crossing: boolean;
    group_id: number | null;
    group_name: string | null;
    group_public_id: string | null;
    highway: string;
    is_demo: boolean;
    built_on: string;
  }>(EDGES_SQL, [
    regionId,
    Math.min(origin.lng, destination.lng),
    Math.min(origin.lat, destination.lat),
    Math.max(origin.lng, destination.lng),
    Math.max(origin.lat, destination.lat),
    AREA_MARGIN_M,
  ]);
  const edges = new Map<number, AreaEdge>();
  let networkBuiltAt: string | null = null;
  for (const r of edgesRes.rows) {
    if (networkBuiltAt === null || r.built_on > networkBuiltAt) networkBuiltAt = r.built_on;
    edges.set(r.id, {
      id: r.id,
      source: r.source,
      target: r.target,
      lengthM: r.length_m,
      forward: r.forward,
      backward: r.backward,
      isCrossing: r.is_crossing,
      groupKey: r.group_id === null ? `edge:${r.id}` : `group:${r.group_id}`,
      groupName: r.group_name,
      groupPublicId: r.group_public_id,
      highway: r.highway,
      isDemo: r.is_demo,
    });
  }

  const evidence = new Map<number, EvidenceRow[]>();
  if (edges.size > 0) {
    const ev = await db.query<{
      edge_id: number;
      attribute: string;
      status: string;
      source_type: string;
      source_ref: string;
      value_num: number | null;
      value_text: string | null;
      observed_at: string;
      verified_at: string | null;
      valid_until: string | null;
    }>(EVIDENCE_SQL, [[...edges.keys()]]);
    for (const r of ev.rows) {
      const list = evidence.get(r.edge_id) ?? [];
      list.push({
        attribute: r.attribute as EvidenceAttribute,
        status: r.status as EvidenceStatus,
        sourceType: r.source_type as EvidenceSourceType,
        sourceRef: r.source_ref,
        valueNum: r.value_num,
        valueText: r.value_text,
        observedAt: r.observed_at,
        verifiedAt: r.verified_at,
        validUntil: r.valid_until,
        supersededBy: null,
      });
      evidence.set(r.edge_id, list);
    }
  }

  const nodeKinds = new Map<number, string>();
  if (edges.size > 0) {
    const nodeIds = new Set<number>();
    for (const e of edges.values()) nodeIds.add(e.source).add(e.target);
    const kinds = await db.query<{ id: number; node_kind: string }>(NODE_KINDS_SQL, [[...nodeIds]]);
    for (const r of kinds.rows) nodeKinds.set(r.id, r.node_kind);
  }

  return {
    kind: 'AREA',
    area: {
      regionId,
      edges,
      evidence,
      originSnaps,
      destinationSnaps,
      originNear,
      destinationNear,
      nodeKinds,
      networkBuiltAt,
    },
  };
}
