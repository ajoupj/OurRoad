import { z } from 'zod';

const Count = z.number().int().nonnegative();

export const AdminRegionSummary = z
  .strictObject({
    region_code: z.string(),
    segments_by_level: z.strictObject({
      VERY_HIGH: Count,
      HIGH: Count,
      CAUTION: Count,
      GOOD: Count,
      NO_DATA: Count,
    }),
    reports: z.strictObject({
      received_7d: Count,
      in_review: Count,
      needs_human_review: Count,
    }),
    issues: z.strictObject({
      inspection_pending: Count,
      recheck_due_14d: Count,
    }),
    coverage: z.strictObject({
      verified_passable_ratio: z.number().min(0).max(1).nullable(),
    }),
    data_freshness: z.strictObject({
      priority_computed_at: z.string().nullable(),
      bus_reference_synced_at: z.string().nullable(),
    }),
    has_demo_data: z.boolean(),
  })
  .meta({ id: 'AdminRegionSummary' });
export type AdminRegionSummary = z.infer<typeof AdminRegionSummary>;
