import { z } from 'zod';

export const EnvMetric = z.enum(['LST', 'NDVI']);
export type EnvMetric = z.infer<typeof EnvMetric>;

export const EnvLayerMeta = z.strictObject({
  metric: EnvMetric,
  available: z.boolean(),
  observed_date: z.iso.date().nullable(),
  composite_period: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  collection: z.enum(['LANDSAT_C2_L2_ST', 'SENTINEL2_L2A']),
  scene_id: z.string().nullable(),
  tile_version: z.string().nullable(),
  tile_url_template: z.string().nullable(),
  min_zoom: z.number().int(),
  max_zoom: z.number().int(),
  legend: z.strictObject({
    classes: z.number().int().min(2).max(9),
    encoding: z.enum(['COLOR_FILL', 'DOT_PATTERN']),
    labels_key: z.string(),
  }),
  realtime: z.literal(false),
  note_key: z.string(),
});
export type EnvLayerMeta = z.infer<typeof EnvLayerMeta>;

export const EnvTilesMetaResponse = z
  .strictObject({ layers: z.array(EnvLayerMeta).length(2) })
  .meta({ id: 'EnvTilesMetaResponse' });
export type EnvTilesMetaResponse = z.infer<typeof EnvTilesMetaResponse>;

export const EnvTileParams = z.strictObject({
  metric: z.string(),
  z: z.coerce.number().int(),
  x: z.coerce.number().int().nonnegative(),
  y: z.string().regex(/^\d+\.png$/),
});
