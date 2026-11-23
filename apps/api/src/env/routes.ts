import { EnvTilesMetaResponse, type EnvLayerMeta, type EnvMetric } from '@modu/contracts';
import type { ServerContext } from '../context.ts';

const LAYERS: {
  metric: EnvMetric;
  collection: EnvLayerMeta['collection'];
  encoding: EnvLayerMeta['legend']['encoding'];
}[] = [
  { metric: 'LST', collection: 'LANDSAT_C2_L2_ST', encoding: 'COLOR_FILL' },
  { metric: 'NDVI', collection: 'SENTINEL2_L2A', encoding: 'DOT_PATTERN' },
];
export const ENV_ZOOM = { min: 12, max: 17 } as const;

export function registerEnvRoutes(ctx: ServerContext): void {
  const { app, pool } = ctx;
  app.get(
    '/v1/env-tiles/meta',
    { schema: { response: { 200: EnvTilesMetaResponse } } },
    async (_req, reply) => {
      const { rows } = await pool.query<{
        collection: string;
        scene_id: string;
        observed: string;
        first: string;
        processing_version: string;
        active: boolean;
      }>(
        `select distinct on (collection) collection, scene_id, observed, first, processing_version, tiles_active as active
           from (select collection, scene_id, acquired_at, processing_version, tiles_active,
                        to_char(acquired_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as observed,
                        to_char(min(acquired_at) over (partition by collection, processing_version, tiles_active) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as first
                   from core.satellite_scene where collection = any($1::text[])) s
          order by collection, tiles_active desc, acquired_at desc`,
        [LAYERS.map((l) => l.collection)],
      );
      const byCollection = new Map(rows.map((r) => [r.collection, r]));
      reply.header('cache-control', 'public, max-age=300');
      return {
        layers: LAYERS.map((l): EnvLayerMeta => {
          const s = byCollection.get(l.collection);
          const version = s?.active
            ? `${l.metric.toLowerCase()}-${s.observed}-${s.processing_version}`
            : null;
          return {
            metric: l.metric,
            available: !!s?.active,
            observed_date: s?.observed ?? null,
            composite_period: s && s.first !== s.observed ? `${s.first}/${s.observed}` : null,
            collection: l.collection,
            scene_id: s?.scene_id ?? null,
            tile_version: version,
            tile_url_template: version
              ? `/v1/env-tiles/${l.metric}/{z}/{x}/{y}.png?v=${version}`
              : null,
            min_zoom: ENV_ZOOM.min,
            max_zoom: ENV_ZOOM.max,
            legend: {
              classes: 5,
              encoding: l.encoding,
              labels_key: `env.legend.${l.metric.toLowerCase()}`,
            },
            realtime: false,
            note_key: 'env.reference_only',
          };
        }),
      };
    },
  );
}
