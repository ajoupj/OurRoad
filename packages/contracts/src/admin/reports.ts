import { z } from 'zod';
import { DeviceAiHint } from '../device-ai.ts';
import { BlurStatus, IssueStatus, ReportAiStatus, ReportCategory, ReportStatus } from '../enums.ts';
import { ReportLocationSource, ReportPublicCode, ReportPublicId } from '../reports.ts';

export const ADMIN_REPORTS_MAX_LIMIT = 100;
export const ADMIN_NOTE_PREVIEW = 40;

const EdgeGroupPublicId = z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/);
export const IssuePublicId = z.string().regex(/^is_[0-9A-HJKMNP-TV-Z]{26}$/);
export const PhotoPublicId = z.string().regex(/^ph_[0-9A-HJKMNP-TV-Z]{26}$/);
export const RegionCode = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);

export const AdminRegionParams = z.strictObject({ regionCode: RegionCode });
export const AdminReportParams = z.strictObject({ reportId: ReportPublicId });
export const AdminReportPhotoParams = z.strictObject({
  reportId: ReportPublicId,
  photoId: PhotoPublicId,
});

const Bool = z.enum(['true', 'false']).transform((v) => v === 'true');

export const AdminReportsQuery = z
  .strictObject({
    status: ReportStatus.optional(),
    ai_status: ReportAiStatus.optional(),
    category: ReportCategory.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    segment_id: EdgeGroupPublicId.optional(),
    confidence_lt: z.coerce.number().min(0).max(1).optional(),
    has_note: Bool.optional(),
    q: ReportPublicCode.optional(),
    sort: z.enum(['review_first', 'created_at_desc']).default('review_first'),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(ADMIN_REPORTS_MAX_LIMIT).default(50),
  })
  .meta({ id: 'AdminReportsQuery' });
export type AdminReportsQuery = z.infer<typeof AdminReportsQuery>;

export const AdminReportItem = z.strictObject({
  report_id: ReportPublicId,
  public_code: ReportPublicCode,
  created_at: z.iso.datetime(),
  ai_status: ReportAiStatus,
  ai_type: ReportCategory.nullable(),
  ai_confidence: z.number().min(0).max(1).nullable(),
  final_type: ReportCategory.nullable(),
  status: ReportStatus,
  segment_id: EdgeGroupPublicId.nullable(),
  segment_name: z.string().nullable(),
  issue_id: IssuePublicId.nullable(),
  location_source: ReportLocationSource,
  accuracy_m: z.number().nullable(),
  has_note: z.boolean(),
  note_preview: z.string().nullable(),
  blur_failed: z.boolean(),
  duplicate_candidate_count: z.number().int().nonnegative(),
  deleted: z.boolean(),
  is_demo: z.boolean(),
});
export type AdminReportItem = z.infer<typeof AdminReportItem>;

export const AdminReportsResponse = z
  .strictObject({
    items: z.array(AdminReportItem),
    next_cursor: z.string().nullable(),
    total_estimate: z.number().int().nonnegative(),
  })
  .meta({ id: 'AdminReportsResponse' });
export type AdminReportsResponse = z.infer<typeof AdminReportsResponse>;

export const AdminReportDetail = z
  .strictObject({
    report_id: ReportPublicId,
    public_code: ReportPublicCode,
    region_code: RegionCode,
    created_at: z.iso.datetime(),
    observed_at: z.iso.datetime(),
    status: ReportStatus,
    final_type: ReportCategory.nullable(),
    location: z.strictObject({
      lat: z.number(),
      lng: z.number(),
      accuracy_m: z.number().nullable(),
      source: ReportLocationSource,
    }),
    segment: z
      .strictObject({ segment_id: EdgeGroupPublicId, name: z.string().nullable() })
      .nullable(),
    issue: z
      .strictObject({
        issue_id: IssuePublicId,
        status: IssueStatus,
        report_count: z.number().int(),
      })
      .nullable(),
    note: z.string().nullable(),
    has_note: z.boolean(),
    photo: z
      .strictObject({
        photo_id: PhotoPublicId,
        blur_status: BlurStatus,
        viewable: z.boolean(),
      })
      .nullable(),
    ai: z.strictObject({
      status: ReportAiStatus,
      category: ReportCategory.nullable(),
      confidence: z.number().min(0).max(1).nullable(),
      rationale_ko: z.string().nullable(),
      model: z.string().nullable(),
      classified_at: z.iso.datetime().nullable(),
    }),
    device_ai_hint: DeviceAiHint.nullable(),
    transitions: z.array(
      z.strictObject({
        from: ReportStatus.nullable(),
        to: ReportStatus,
        actor_type: z.enum(['DEVICE', 'ADMIN', 'SYSTEM']),
        reason: z.string().nullable(),
        at: z.iso.datetime(),
      }),
    ),
    duplicate_of: ReportPublicId.nullable(),
    duplicate_candidates: z.array(
      z.strictObject({
        report_id: ReportPublicId,
        public_code: ReportPublicCode,
        created_at: z.iso.datetime(),
        status: ReportStatus,
        category: ReportCategory.nullable(),
      }),
    ),
    device_report_count_30d: z.number().int().nonnegative(),
    restricted: z.boolean(),
    deleted: z.boolean(),
    is_demo: z.boolean(),
    row_version: z.number().int().positive(),
  })
  .meta({ id: 'AdminReportDetail' });
export type AdminReportDetail = z.infer<typeof AdminReportDetail>;

export const AdminReportTransitionRequest = z
  .strictObject({
    to: z.enum(['IN_REVIEW', 'LINKED', 'REJECTED']),
    final_type: ReportCategory.optional(),
    issue_id: IssuePublicId.nullable().optional(),
    reason: z.string().trim().min(5).max(200).optional(),
  })
  .meta({ id: 'AdminReportTransitionRequest' });
export type AdminReportTransitionRequest = z.infer<typeof AdminReportTransitionRequest>;

export const AdminReportMergeRequest = z
  .strictObject({ into_report_id: ReportPublicId })
  .meta({ id: 'AdminReportMergeRequest' });
export type AdminReportMergeRequest = z.infer<typeof AdminReportMergeRequest>;
