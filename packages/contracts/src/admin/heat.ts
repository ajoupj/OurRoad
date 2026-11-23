import { z } from 'zod';
import { ReferenceAreaKind } from '../enums.ts';

export const HEAT_CANDIDATES_MAX = 50;
export const HEAT_MIN_PERCENTILE = 0.8;
export const HEAT_MAX_SHADE_PCT = 30;

const Position = z.tuple([z.number(), z.number()]);

export const AdminHeatCandidate = z.strictObject({
  segment_id: z.string(),
  name: z.string().nullable(),
  length_m: z.number(),
  lst_c: z.number(),
  heat_percentile: z.number().min(0).max(1),
  shade_pct: z.number().int().min(0).max(100).nullable(),
  canopy_pct: z.number().int().min(0).max(100).nullable(),
  shelter_m: z.number().int().nonnegative().nullable(),
  zone_kinds: z.array(ReferenceAreaKind),
  geometry: z.strictObject({
    type: z.literal('MultiLineString'),
    coordinates: z.array(z.array(Position)),
  }),
});
export type AdminHeatCandidate = z.infer<typeof AdminHeatCandidate>;

export const AdminHeatResponse = z
  .strictObject({
    region_code: z.string(),
    candidates: z.array(AdminHeatCandidate).max(HEAT_CANDIDATES_MAX),
    candidates_total: z.number().int().nonnegative(),
    min_percentile: z.number(),
    max_shade_pct: z.number(),
    lst_observed_from: z.iso.date().nullable(),
    lst_observed_to: z.iso.date().nullable(),
    note_key: z.literal('heat.note'),
  })
  .meta({ id: 'AdminHeatResponse' });
export type AdminHeatResponse = z.infer<typeof AdminHeatResponse>;
