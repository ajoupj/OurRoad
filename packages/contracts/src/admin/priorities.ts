import { z } from 'zod';
import { IssueStatus, PriorityCategory, ReportCategory, VulnerabilityLevel } from '../enums.ts';
import { IssuePublicId } from './reports.ts';

export const ADMIN_PRIORITIES_MAX_LIMIT = 100;
const EdgeGroupPublicId = z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/);

export const AdminPrioritiesQuery = z
  .strictObject({
    category: PriorityCategory.optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_PRIORITIES_MAX_LIMIT).default(50),
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,32}$/)
      .optional(),
  })
  .meta({ id: 'AdminPrioritiesQuery' });
export type AdminPrioritiesQuery = z.infer<typeof AdminPrioritiesQuery>;

export const PriorityFactorKey = z.enum([
  'defect_confirmed',
  'traffic_impact',
  'report_frequency',
  'usage_demand',
  'env_burden',
]);
export type PriorityFactorKey = z.infer<typeof PriorityFactorKey>;

const Points = z.strictObject({
  defect_confirmed: z.number(),
  traffic_impact: z.number(),
  report_frequency: z.number(),
  usage_demand: z.number(),
  env_burden: z.number(),
});

export const UsageDisplay = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('NONE') }),
  z.strictObject({ kind: z.literal('LOW') }),
  z.strictObject({ kind: z.literal('VALUE'), avg_daily: z.number().int().nonnegative() }),
]);

export const AdminPriorityItem = z
  .strictObject({
    rank: z.number().int().positive(),
    segment_id: EdgeGroupPublicId,
    name: z.string().nullable(),
    priority_category: PriorityCategory.nullable(),
    vulnerability_level: VulnerabilityLevel,
    score: z.number().min(0).max(100),
    breakdown: Points,
    values: Points,
    missing: z.array(PriorityFactorKey),
    report_count: z.number().int().nonnegative(),
    usage: UsageDisplay,
    open_issues: z.array(
      z.strictObject({ issue_id: IssuePublicId, category: ReportCategory, status: IssueStatus }),
    ),
    last_inspected_on: z.string().nullable(),
    is_demo: z.boolean(),
  })
  .meta({ id: 'AdminPriorityItem' });
export type AdminPriorityItem = z.infer<typeof AdminPriorityItem>;

export const AdminPrioritiesResponse = z
  .strictObject({
    policy_version: z.string().nullable(),
    computed_at: z.string().nullable(),
    weights_status: z.enum(['PROPOSED', 'CONFIRMED']).nullable(),
    weights: Points.nullable(),
    category: PriorityCategory.nullable(),
    items: z.array(AdminPriorityItem),
    no_data_count: z.number().int().nonnegative(),
    next_cursor: z.string().nullable(),
  })
  .meta({ id: 'AdminPrioritiesResponse' });
export type AdminPrioritiesResponse = z.infer<typeof AdminPrioritiesResponse>;
