import { EnvMetric, EnvTileParams } from '@modu/contracts';
import type { ServerContext } from '../context.ts';
import type { ObjectStore } from '../platform/object-store.ts';
import { ProblemError } from '../platform/problem.ts';
import { ENV_ZOOM } from './routes.ts';

export interface EnvTilesDeps {
  store: ObjectStore;
  bucket: string;
  activeTtlMs?: number;
}

const COLLECTION: Record<EnvMetric, string> = { LST: 'LANDSAT_C2_L2_ST', NDVI: 'SENTINEL2_L2A' };
const ACTIVE_TTL_MS = 60_000;

interface Active {
  version: string;
  bboxes: [number, number, number, number][];
}

function tileBbox(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}

const overlaps = (a: number[], b: number[]) =>
  a[0]! <= b[2]! && a[2]! >= b[0]! && a[1]! <= b[3]! && a[3]! >= b[1]!;

export function registerEnvTileRoute(ctx: ServerContext, deps?: EnvTilesDeps): void {
  const { app, pool } = ctx;
  const cache = new Map<EnvMetric, { at: number; active: Active | null }>();

  async function active(metric: EnvMetric): Promise<Active | null> {
    const hit = cache.get(metric);
    if (hit && Date.now() - hit.at < (deps?.activeTtlMs ?? ACTIVE_TTL_MS)) return hit.active;
    const { rows } = await pool.query<{
      processing_version: string;
      xmin: number | null;
      ymin: number | null;
      xmax: number | null;
      ymax: number | null;
    }>(
      `select s.processing_version, ST_XMin(b.e) xmin, ST_YMin(b.e) ymin, ST_XMax(b.e) xmax, ST_YMax(b.e) ymax
         from (select distinct processing_version, aoi_region_id from core.satellite_scene
                where tiles_active and collection = $1) s
         left join lateral (select ST_Extent(geom)::geometry e from core.ped_edge where region_id = s.aoi_region_id) b on true`,
      [COLLECTION[metric]],
    );
    const version = rows[0]?.processing_version;
    const result: Active | null = version
      ? {
          version,
          bboxes: rows
            .filter((r) => r.xmin !== null)
            .map((r) => [r.xmin!, r.ymin!, r.xmax!, r.ymax!] as [number, number, number, number]),
        }
      : null;
    cache.set(metric, { at: Date.now(), active: result });
    return result;
  }

  app.get('/v1/env-tiles/:metric/:z/:x/:y', async (req, reply) => {
    const parsed = EnvTileParams.safeParse(req.params);
    const metric = EnvMetric.safeParse(parsed.success ? parsed.data.metric : undefined);
    if (!parsed.success || !metric.success) throw new ProblemError('not-found');
    const { z, x } = parsed.data;
    const y = Number(parsed.data.y.slice(0, -'.png'.length));
    if (z < ENV_ZOOM.min || z > ENV_ZOOM.max || x >= 2 ** z || y >= 2 ** z) {
      throw new ProblemError('not-found');
    }
    const act = await active(metric.data);
    if (!act || !act.bboxes.some((b) => overlaps(b, tileBbox(z, x, y)))) {
      return reply.code(204).header('cache-control', 'public, max-age=86400').send();
    }
    const etag = `"${metric.data}-${act.version}-${z}-${x}-${y}"`;
    if (req.headers['if-none-match'] === etag) {
      return reply
        .code(304)
        .header('etag', etag)
        .header('cache-control', 'public, max-age=86400')
        .send();
    }
    if (!deps) throw new ProblemError('not-ready');
    const body = await deps.store
      .get(deps.bucket, `env/${metric.data}/${act.version}/${z}/${x}/${y}.png`)
      .catch(() => {
        throw new ProblemError('not-ready');
      });
    reply.header('cache-control', 'public, max-age=86400').header('etag', etag);
    if (!body) return reply.code(204).send();
    return reply.type('image/png').send(body);
  });
}
