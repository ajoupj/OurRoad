import { z } from 'zod';
import { PolicyValues, PolicyVersionId } from '../meta.ts';

export const OPS_STALE_MONTHS = 12;

export const JobName = z.enum([
  'osm_import',
  'crossings_import',
  'facilities_import',
  'field_survey_import',
  'gbis_reference_sync',
  'satellite_lst_ndvi',
  'dem_reference',
  'report_classify',
  'priority_recompute',
  'usage_aggregate',
  'evidence_freshness_sweep',
  'retention_cleanup',
]);
export type JobName = z.infer<typeof JobName>;

export const JobRunMode = z.enum(['inline', 'queue', 'manual', 'none']);
export type JobRunMode = z.infer<typeof JobRunMode>;

const iso = z.string();

export const OpsDataSource = z.strictObject({
  key: z.string(),
  name: z.string(),
  provider: z.string(),
  license: z.string(),
  refresh_policy: z.string().nullable(),
  accepted_for_ok: z.boolean(),
  last_success_at: iso.nullable(),
  last_run: z
    .strictObject({
      job_name: z.string(),
      status: z.string(),
      started_at: iso,
      finished_at: iso.nullable(),
      record_count: z.number().int().nullable(),
      error: z.string().nullable(),
    })
    .nullable(),
  stale: z.boolean(),
});
export type OpsDataSource = z.infer<typeof OpsDataSource>;

export const OpsDataSourcesResponse = z
  .strictObject({ sources: z.array(OpsDataSource) })
  .meta({ id: 'OpsDataSourcesResponse' });
export type OpsDataSourcesResponse = z.infer<typeof OpsDataSourcesResponse>;

export const OpsJob = z.strictObject({
  job_id: z.string().regex(/^JOB-\d{2}$/),
  name: JobName,
  run_mode: JobRunMode,
  last_run_at: iso.nullable(),
  last_status: z.string().nullable(),
  last_error: z.string().nullable(),
  queue_depth: z.number().int().nullable(),
  dead_letter: z.number().int().nullable(),
});
export type OpsJob = z.infer<typeof OpsJob>;

export const OpsJobsResponse = z
  .strictObject({
    jobs: z.array(OpsJob),
    report_classify: z.strictObject({
      blur_failed_24h: z.number().int(),
      uncertain_ratio_7d: z.number().min(0).max(1).nullable(),
      quarantine_pending: z.number().int(),
    }),
  })
  .meta({ id: 'OpsJobsResponse' });
export type OpsJobsResponse = z.infer<typeof OpsJobsResponse>;

export const OpsJobParams = z.strictObject({ jobName: JobName });
export type OpsJobParams = z.infer<typeof OpsJobParams>;

export const OpsJobRunResponse = z
  .strictObject({
    job: JobName,
    run_mode: z.enum(['inline', 'queue']),
    finished_at: iso.nullable(),
    summary: z.string(),
  })
  .meta({ id: 'OpsJobRunResponse' });
export type OpsJobRunResponse = z.infer<typeof OpsJobRunResponse>;

export const PolicyVersionItem = z.strictObject({
  version: PolicyVersionId,
  based_on: PolicyVersionId.nullable(),
  reason: z.string(),
  created_by: z.string().nullable(),
  created_at: iso,
  is_active: z.boolean(),
});
export type PolicyVersionItem = z.infer<typeof PolicyVersionItem>;

export const OpsPoliciesResponse = z
  .strictObject({
    versions: z.array(PolicyVersionItem),
    active: z.strictObject({ version: PolicyVersionId, values: PolicyValues }).nullable(),
  })
  .meta({ id: 'OpsPoliciesResponse' });
export type OpsPoliciesResponse = z.infer<typeof OpsPoliciesResponse>;

export const OpsPolicyCreateRequest = z
  .strictObject({
    based_on: PolicyVersionId,
    reason: z.string().trim().min(5).max(300),
    values: PolicyValues,
  })
  .meta({ id: 'OpsPolicyCreateRequest' });
export type OpsPolicyCreateRequest = z.infer<typeof OpsPolicyCreateRequest>;

export const OpsPolicyCreatedResponse = z
  .strictObject({ version: PolicyVersionId, based_on: PolicyVersionId })
  .meta({ id: 'OpsPolicyCreatedResponse' });
export type OpsPolicyCreatedResponse = z.infer<typeof OpsPolicyCreatedResponse>;

export function policyRuleViolations(v: PolicyValues): string[] {
  const out: string[] = [];
  if (v.flags.require_verified_base !== true) {
    out.push('flags.require_verified_base: must stay true');
  }
  const slope = v.thresholds.steep_slope_violation_abs_pct;
  if (slope < 0 || slope > 20) out.push('thresholds.steep_slope_violation_abs_pct: 0~20');
  const acc = v.report.location_confirm_accuracy_m;
  if (acc < 5 || acc > 100) out.push('report.location_confirm_accuracy_m: 5~100');
  const ai = v.server.ai_confidence_min;
  if (ai < 0.5 || ai > 0.95) out.push('server.ai_confidence_min: 0.5~0.95');
  const p = v.server.priority;
  if (p) {
    const sum = Object.values(p.weights).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 1e-9)
      out.push(`server.priority.weights: sum must be 100 (got ${sum})`);
    const c = p.grade_cuts;
    if (!(c.very_high > c.high && c.high > c.caution)) {
      out.push('server.priority.grade_cuts: very_high > high > caution');
    }
  }
  return out;
}
