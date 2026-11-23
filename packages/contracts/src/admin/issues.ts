import { z } from 'zod';
import {
  ActionType,
  EvidenceAttribute,
  EvidenceStatus,
  InspectionResult,
  IssueStatus,
  RecheckResult,
  ReportCategory,
  ReportStatus,
} from '../enums.ts';
import { ReportPublicCode, ReportPublicId } from '../reports.ts';
import { IssuePublicId, RegionCode } from './reports.ts';

export const ADMIN_ISSUES_MAX_LIMIT = 100;
const EdgeGroupPublicId = z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/);
export const ActionPublicId = z.string().regex(/^ac_[0-9A-HJKMNP-TV-Z]{26}$/);

export const AdminIssueParams = z.strictObject({ issueId: IssuePublicId });
export const AdminActionParams = z.strictObject({ actionId: ActionPublicId });

export const InspectionMeasurements = z.strictObject({
  kerb_height_cm: z.number().min(0).max(100).optional(),
  slope_pct: z.number().min(-100).max(100).optional(),
  effective_width_m: z.number().min(0).max(20).optional(),
  stairs_present: z.boolean().optional(),
  passable: z.boolean().optional(),
});
export type InspectionMeasurements = z.infer<typeof InspectionMeasurements>;

export const AdminInspectionRequest = z
  .strictObject({
    result: InspectionResult,
    defect_category: ReportCategory.optional(),
    severity: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    inspected_at: z.iso.datetime({ offset: true }),
    measurements: InspectionMeasurements.default({}),
    attribute: EvidenceAttribute.optional(),
    construction_until: z.iso.date().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .meta({ id: 'AdminInspectionRequest' });
export type AdminInspectionRequest = z.infer<typeof AdminInspectionRequest>;

export const AdminActionCreateRequest = z
  .strictObject({
    action_type: ActionType,
    description: z.string().trim().min(1).max(500),
    planned_at: z.iso.date(),
    recheck_due_at: z.iso.date().optional(),
  })
  .meta({ id: 'AdminActionCreateRequest' });
export type AdminActionCreateRequest = z.infer<typeof AdminActionCreateRequest>;

export const AdminActionPatchRequest = z
  .strictObject({
    done_at: z.iso.date().optional(),
    recheck_result: RecheckResult.optional(),
    recheck_at: z.iso.date().optional(),
    measurements: InspectionMeasurements.optional(),
  })
  .refine((v) => v.done_at !== undefined || v.recheck_result !== undefined, {
    message: 'done_at or recheck_result required',
  })
  .meta({ id: 'AdminActionPatchRequest' });
export type AdminActionPatchRequest = z.infer<typeof AdminActionPatchRequest>;

export const AdminAction = z
  .strictObject({
    action_id: ActionPublicId,
    issue_id: IssuePublicId,
    action_type: ActionType,
    description: z.string(),
    planned_at: z.iso.date(),
    done_at: z.iso.date().nullable(),
    recheck_due_at: z.iso.date(),
    recheck_at: z.iso.date().nullable(),
    recheck_result: RecheckResult.nullable(),
    overdue: z.boolean(),
    segment_name: z.string().nullable(),
    category: ReportCategory,
    issue_status: IssueStatus,
    row_version: z.number().int().positive(),
  })
  .meta({ id: 'AdminAction' });
export type AdminAction = z.infer<typeof AdminAction>;

export const AdminActionsQuery = z
  .strictObject({
    open_only: z.enum(['true', 'false']).default('true'),
    limit: z.coerce.number().int().min(1).max(ADMIN_ISSUES_MAX_LIMIT).default(50),
  })
  .meta({ id: 'AdminActionsQuery' });

export const AdminActionsResponse = z
  .strictObject({ items: z.array(AdminAction) })
  .meta({ id: 'AdminActionsResponse' });
export type AdminActionsResponse = z.infer<typeof AdminActionsResponse>;

export const AdminIssueItem = z.strictObject({
  issue_id: IssuePublicId,
  segment_id: EdgeGroupPublicId,
  segment_name: z.string().nullable(),
  category: ReportCategory,
  status: IssueStatus,
  report_count: z.number().int().nonnegative(),
  opened_at: z.iso.datetime(),
  is_demo: z.boolean(),
});

export const AdminIssuesQuery = z
  .strictObject({
    status: IssueStatus.optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_ISSUES_MAX_LIMIT).default(50),
  })
  .meta({ id: 'AdminIssuesQuery' });

export const AdminIssuesResponse = z
  .strictObject({ items: z.array(AdminIssueItem) })
  .meta({ id: 'AdminIssuesResponse' });
export type AdminIssuesResponse = z.infer<typeof AdminIssuesResponse>;

export const AdminIssueDetail = z
  .strictObject({
    ...AdminIssueItem.shape,
    region_code: RegionCode,
    resolved_at: z.iso.datetime().nullable(),
    row_version: z.number().int().positive(),
    inspections: z.array(
      z.strictObject({
        inspected_at: z.iso.datetime(),
        result: InspectionResult,
        defect_category: ReportCategory.nullable(),
        severity: z.number().int().min(1).max(3).nullable(),
        measurements: InspectionMeasurements,
        note: z.string().nullable(),
      }),
    ),
    actions: z.array(AdminAction),
    evidence: z.array(
      z.strictObject({
        attribute: EvidenceAttribute,
        status: EvidenceStatus,
        value_num: z.number().nullable(),
        value_text: z.string().nullable(),
        observed_at: z.iso.date(),
        valid_until: z.iso.date().nullable(),
        active: z.boolean(),
      }),
    ),
    reports: z.array(
      z.strictObject({
        report_id: ReportPublicId,
        public_code: ReportPublicCode,
        status: ReportStatus,
      }),
    ),
  })
  .meta({ id: 'AdminIssueDetail' });
export type AdminIssueDetail = z.infer<typeof AdminIssueDetail>;
