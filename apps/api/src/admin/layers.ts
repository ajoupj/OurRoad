import {
  ADMIN_LAYER_LINES_MAX,
  ADMIN_LAYER_POINTS_MAX,
  SEGMENTS_BBOX_MAX_KM2,
  type AdminEnvLayerQuery,
  type AdminEnvLayerResponse,
  type AdminPlacesQuery,
  type AdminPlacesResponse,
  type AdminReportPointsQuery,
  type AdminReportPointsResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { FastifyRequest } from 'fastify';
import { ProblemError } from '../platform/problem.ts';
import { notInScope, type GuardDeps } from './guard.ts';

const METRIC_COLUMN = { LST: 'LST_C', NDVI: 'NDVI', DEM_SLOPE: 'DEM_SLOPE_PCT' } as const;

async function boxFor(pool: Pool, regionId: number, bbox: string | undefined) {
  const b = bbox ? bbox.split(',').map(Number) : null;
  if (b && (b[0]! >= b[2]! || b[1]! >= b[3]!)) {
    throw new ProblemError('validation-failed', { detail: 'bbox-invalid' });
  }
  const { rows } = await pool.query<{
    km2: number | null;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }>(
    `with box as (
       select case when $2::float8 is null
                   then (select st_envelope(boundary) from core.region where id = $1)
                   else st_makeenvelope($2, $3, $4, $5, 4326) end as g)
     select st_area(g::geography) / 1e6 as km2, st_xmin(g) as x1, st_ymin(g) as y1, st_xmax(g) as x2, st_ymax(g) as y2
       from box`,
    [regionId, b?.[0] ?? null, b?.[1] ?? null, b?.[2] ?? null, b?.[3] ?? null],
  );
  const r = rows[0];
  if (!r || r.km2 === null) {
    throw new ProblemError('validation-failed', { detail: 'region-without-boundary' });
  }
  if (r.km2 > SEGMENTS_BBOX_MAX_KM2) {
    throw new ProblemError('validation-failed', { detail: 'bbox-too-large' });
  }
  return [r.x1, r.y1, r.x2, r.y2] as const;
}

export function createAdminLayerHandlers({ pool, guard }: { pool: Pool; guard: GuardDeps }) {
  async function regionInScope(req: FastifyRequest): Promise<number> {
    const { regionCode } = req.params as { regionCode: string };
    const { rows } = await pool.query<{ id: string }>(
      'select id from core.region where code = $1',
      [regionCode],
    );
    const id = rows[0] ? Number(rows[0].id) : null;
    const scope = req.admin!.regionIds;
    if (id === null || (scope !== null && !scope.includes(id))) {
      return notInScope(guard, req, { type: 'region', id: regionCode });
    }
    return id;
  }

  async function envLayer(req: FastifyRequest): Promise<AdminEnvLayerResponse> {
    const q = req.query as AdminEnvLayerQuery;
    const regionId = await regionInScope(req);
    const box = await boxFor(pool, regionId, q.bbox);
    const metric = METRIC_COLUMN[q.metric];
    const { rows } = await pool.query<{
      edge_id: string;
      value: number;
      percentile: number | null;
      is_demo: boolean;
      coords: [number, number][];
      method_version: string;
      d_from: string | null;
      d_to: string | null;
    }>(
      `with latest as (
         select m.method_version from core.edge_env_metric m
           join core.ped_edge pe on pe.id = m.edge_id
          where m.metric = $2 and pe.region_id = $1
          order by m.created_at desc limit 1)
       select pe.id::text as edge_id, m.value, m.percentile, m.is_demo,
              (st_asgeojson(pe.geom, 6)::json -> 'coordinates') as coords, m.method_version,
              to_char(m.observed_date_from, 'YYYY-MM-DD') as d_from, to_char(m.observed_date_to, 'YYYY-MM-DD') as d_to
         from core.edge_env_metric m
         join core.ped_edge pe on pe.id = m.edge_id
        where m.metric = $2 and pe.region_id = $1
          and m.method_version = (select method_version from latest)
          and st_intersects(pe.geom, st_makeenvelope($3, $4, $5, $6, 4326))
        order by pe.id
        limit ${ADMIN_LAYER_LINES_MAX + 1}`,
      [regionId, metric, ...box],
    );
    if (rows.length > ADMIN_LAYER_LINES_MAX) {
      throw new ProblemError('validation-failed', { detail: 'bbox-too-large' });
    }
    const froms = rows.map((r) => r.d_from).filter((d): d is string => !!d);
    const tos = rows.map((r) => r.d_to ?? r.d_from).filter((d): d is string => !!d);
    return {
      type: 'FeatureCollection',
      metric: q.metric,
      available: rows.length > 0,
      observed_from: froms.length ? froms.sort()[0]! : null,
      observed_to: tos.length ? tos.sort().at(-1)! : null,
      method_version: rows[0]?.method_version ?? null,
      note_key: q.metric === 'DEM_SLOPE' ? 'env.dem_reference_only' : 'env.reference_only',
      features: rows.map((r) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: r.coords },
        properties: {
          edge_id: r.edge_id,
          value: Math.round(Number(r.value) * 100) / 100,
          percentile: r.percentile === null ? null : Math.round(Number(r.percentile) * 1000) / 1000,
          is_demo: r.is_demo,
        },
      })),
    };
  }

  async function reportPoints(req: FastifyRequest): Promise<AdminReportPointsResponse> {
    const q = req.query as AdminReportPointsQuery;
    const regionId = await regionInScope(req);
    const box = await boxFor(pool, regionId, q.bbox);
    const { rows } = await pool.query<{
      report_id: string;
      public_code: string;
      status: AdminReportPointsResponse['features'][number]['properties']['status'];
      ai_status: AdminReportPointsResponse['features'][number]['properties']['ai_status'];
      category: AdminReportPointsResponse['features'][number]['properties']['category'];
      created_on: string;
      is_demo: boolean;
      lng: number;
      lat: number;
    }>(
      `select r.public_id as report_id, r.public_code, r.status, r.ai_status,
              coalesce(r.final_type, r.ai_category) as category,
              to_char(r.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as created_on, r.is_demo,
              st_x(r.geom) as lng, st_y(r.geom) as lat
         from core.report r
        where r.region_id = $1 and r.deleted_at is null and r.status not in ('REJECTED', 'DUPLICATE')
          and st_intersects(r.geom, st_makeenvelope($2, $3, $4, $5, 4326))
        order by r.created_at desc, r.id desc
        limit ${ADMIN_LAYER_POINTS_MAX}`,
      [regionId, ...box],
    );
    return {
      type: 'FeatureCollection',
      features: rows.map((r) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [r.lng, r.lat] as [number, number] },
        properties: {
          report_id: r.report_id,
          public_code: r.public_code,
          status: r.status,
          ai_status: r.ai_status,
          category: r.category,
          created_on: r.created_on,
          is_demo: r.is_demo,
        },
      })),
    };
  }

  async function places(req: FastifyRequest): Promise<AdminPlacesResponse> {
    const q = req.query as AdminPlacesQuery;
    const regionId = await regionInScope(req);
    const box = await boxFor(pool, regionId, q.bbox);
    const sql =
      q.kind === 'FACILITY'
        ? `select f.public_id as place_id, f.name, f.type, to_char(f.verified_at, 'YYYY-MM-DD') as verified_on,
                  f.is_demo, st_x(f.geom) as lng, st_y(f.geom) as lat
             from core.facility f
            where f.region_id = $1 and f.status <> 'INACTIVE'
              and st_intersects(f.geom, st_makeenvelope($2, $3, $4, $5, 4326))
            order by f.public_id limit ${ADMIN_LAYER_POINTS_MAX}`
        : `select s.station_id as place_id, s.name, 'BUS_STOP' as type, null::text as verified_on,
                  false as is_demo, st_x(s.geom) as lng, st_y(s.geom) as lat
             from core.bus_station s
            where s.region_id = $1 and st_intersects(s.geom, st_makeenvelope($2, $3, $4, $5, 4326))
            order by s.station_id limit ${ADMIN_LAYER_POINTS_MAX}`;
    const { rows } = await pool.query<{
      place_id: string;
      name: string;
      type: AdminPlacesResponse['features'][number]['properties']['type'];
      verified_on: string | null;
      is_demo: boolean;
      lng: number;
      lat: number;
    }>(sql, [regionId, ...box]);
    return {
      type: 'FeatureCollection',
      kind: q.kind,
      features: rows.map((r) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [r.lng, r.lat] as [number, number] },
        properties: {
          place_id: r.place_id,
          name: r.name,
          type: r.type,
          verified_on: r.verified_on,
          is_demo: r.is_demo,
        },
      })),
    };
  }

  return { envLayer, reportPoints, places };
}
