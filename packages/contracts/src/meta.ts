import { z } from 'zod';

export const PolicyVersionId = z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/);

const ms = z.number().int().positive();
const LeadDistances = z.strictObject({
  TURN: z.array(ms),
  SLIGHT: z.array(ms),
  CROSSING: z.array(ms),
  ELEVATOR: z.array(ms),
  ARRIVE: z.array(ms),
});

const ClientPolicyFields = {
  flags: z.strictObject({
    require_verified_base: z.boolean(),
    env_ranking_enabled: z.boolean(),
  }),
  thresholds: z.strictObject({
    steep_slope_violation_abs_pct: z.number().positive(),
    kerb_violation_cm: z.number().nonnegative(),
    width_violation_m: z.number().positive(),
  }),
  location: z.strictObject({
    uncertain_accuracy_m: z.number().positive(),
    jump_m: z.number().positive(),
    jump_window_s: z.number().positive(),
    recover_good_fixes: z.number().int().positive(),
    offroute_distance_m: z.number().positive(),
    offroute_accuracy_m: z.number().positive(),
    offroute_fixes: z.number().int().positive(),
    map_low_accuracy_m: z.number().positive(),
  }),
  lead_distances: z.strictObject({ voice: LeadDistances, default: LeadDistances }),
  walking_speed_mps: z.number().positive(),
  text_scale: z.strictObject({
    multipliers: z.strictObject({ DEFAULT: z.number(), LARGE: z.number(), XLARGE: z.number() }),
    effective_max: z.strictObject({ body: z.number(), heading: z.number(), compact: z.number() }),
  }),
  report: z.strictObject({
    location_confirm_accuracy_m: z.number().positive(),
    result_poll_interval_s: z.number().positive(),
    result_poll_max_s: z.number().positive(),
    note_max_chars: z.number().int().positive(),
  }),
  facilities: z.strictObject({ radius_m: z.number().positive() }),
  transit: z.strictObject({
    poll_after_s: z.number().positive(),
    approach_remaining_stops: z.number().int().nonnegative(),
    approach_predict_min: z.number().nonnegative(),
  }),
  disclaimer_keys: z.array(z.string().regex(/^[a-z][a-z0-9_.]*$/)),
  min_app_version: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}$/),
};

export const PriorityPolicy = z.strictObject({
  weights: z.strictObject({
    defect_confirmed: z.number().nonnegative(),
    traffic_impact: z.number().nonnegative(),
    report_frequency: z.number().nonnegative(),
    usage_demand: z.number().nonnegative(),
    env_burden: z.number().nonnegative(),
  }),
  weights_status: z.enum(['PROPOSED', 'CONFIRMED']),
  grade_cuts: z.strictObject({
    very_high: z.number(),
    high: z.number(),
    caution: z.number(),
  }),
  report_window_days: z.number().int().positive(),
  report_saturation: z.number().int().positive(),
  usage_window_days: z.number().int().positive(),
  usage_k_min: z.number().int().positive(),
  shelter_radius_m: z.number().positive(),
  shelter_bonus: z.number().min(0).max(1),
});
export type PriorityPolicy = z.infer<typeof PriorityPolicy>;

const ServerPolicy = z.strictObject({
  ai_confidence_min: z.number().min(0).max(1),
  priority: PriorityPolicy.optional(),
});

export const PolicyValues = z.strictObject({ ...ClientPolicyFields, server: ServerPolicy });
export type PolicyValues = z.infer<typeof PolicyValues>;

export const ClientPolicyResponse = z
  .object({ policy_version: PolicyVersionId, ...ClientPolicyFields })
  .meta({ id: 'ClientPolicyResponse' });
export type ClientPolicyResponse = z.infer<typeof ClientPolicyResponse>;

export function toClientPolicy(version: string, values: PolicyValues): ClientPolicyResponse {
  const { server: _server, ...client } = values;
  return { policy_version: version, ...client };
}

export const MetaDataSource = z.strictObject({
  key: z.string(),
  name: z.string(),
  provider: z.string(),
  license: z.string(),
  fetched_at: z.string().nullable(),
  record_count: z.number().int().nullable(),
  used_for: z.array(z.string()),
  stale: z.boolean(),
});
export type MetaDataSource = z.infer<typeof MetaDataSource>;

export const MetaDataSourcesResponse = z
  .strictObject({
    sources: z.array(MetaDataSource),
    satellite: z.array(
      z.strictObject({
        collection: z.string(),
        observed_date: z.string(),
        composite_period: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/)
          .nullable(),
      }),
    ),
    processors: z.array(
      z.strictObject({
        key: z.string(),
        provider: z.string(),
        used_for: z.array(z.string()),
        input: z.string(),
      }),
    ),
  })
  .meta({ id: 'MetaDataSourcesResponse' });
export type MetaDataSourcesResponse = z.infer<typeof MetaDataSourcesResponse>;
