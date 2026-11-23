import { z } from 'zod';
import {
  EvidenceAttribute,
  EvidenceSourceType,
  InspectionResult,
  IssueStatus,
  PriorityCategory,
  RecheckResult,
  ReportCategory,
  VulnerabilityLevel,
} from '../enums.ts';
import { PriorityFactorKey, UsageDisplay } from './priorities.ts';
import { IssuePublicId, RegionCode } from './reports.ts';

export const SEGMENTS_MAX = 5000;
export const SEGMENTS_BBOX_MAX_KM2 = 25;

export const AdminSegmentsQuery = z.strictObject({
  bbox: z
    .string()
    .regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/)
    .optional(),
  level: VulnerabilityLevel.optional(),
});
export type AdminSegmentsQuery = z.infer<typeof AdminSegmentsQuery>;

const Position = z.tuple([z.number(), z.number()]);

export const PASSED_MIN_DISPLAY = 3;
export const Passed30d = z.number().int().min(PASSED_MIN_DISPLAY).nullable();

export const AdminSegmentFeature = z.strictObject({
  type: z.literal('Feature'),
  geometry: z.strictObject({
    type: z.literal('MultiLineString'),
    coordinates: z.array(z.array(Position)),
  }),
  properties: z.strictObject({
    segment_id: z.string(),
    name: z.string().nullable(),
    vulnerability_level: VulnerabilityLevel,
    priority_score: z.number().nullable(),
    priority_category: PriorityCategory.nullable(),
    open_issue_count: z.number().int().nonnegative(),
    report_count_30d: z.number().int().nonnegative(),
    last_inspected_at: z.iso.date().nullable(),
    verified_passable: z.boolean(),
    length_m: z.number().nonnegative(),
    is_demo: z.boolean(),
    passed_30d: Passed30d,
  }),
});
export type AdminSegmentFeature = z.infer<typeof AdminSegmentFeature>;

export const AdminSegmentsResponse = z
  .strictObject({
    type: z.literal('FeatureCollection'),
    policy_version: z.string().nullable(),
    computed_at: z.string().nullable(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    features: z.array(AdminSegmentFeature).max(SEGMENTS_MAX),
  })
  .meta({ id: 'AdminSegmentsResponse' });
export type AdminSegmentsResponse = z.infer<typeof AdminSegmentsResponse>;

export const EdgeGroupPublicId = z.string().regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/);
export const AdminSegmentParams = z.strictObject({ segmentId: EdgeGroupPublicId });

export const AdminSegmentAttribute = z.strictObject({
  attribute: EvidenceAttribute,
  total: z.number().int().nonnegative(),
  ok: z.number().int().nonnegative(),
  violation: z.number().int().nonnegative(),
  unknown: z.number().int().nonnegative(),
  value_min: z.number().nullable(),
  value_max: z.number().nullable(),
  sources: z.array(EvidenceSourceType),
  verified_from: z.iso.date().nullable(),
  verified_to: z.iso.date().nullable(),
  valid_until: z.iso.date().nullable(),
});
export type AdminSegmentAttribute = z.infer<typeof AdminSegmentAttribute>;

export const AdminSegmentTimelineKind = z.enum([
  'INSPECTION',
  'ACTION_PLANNED',
  'ACTION_DONE',
  'RECHECK',
]);

const Points = z.strictObject({
  defect_confirmed: z.number(),
  traffic_impact: z.number(),
  report_frequency: z.number(),
  usage_demand: z.number(),
  env_burden: z.number(),
});

export const AdminSegmentDetail = z
  .strictObject({
    segment_id: EdgeGroupPublicId,
    name: z.string().nullable(),
    region_code: RegionCode,
    length_m: z.number().nonnegative(),
    is_demo: z.boolean(),
    vulnerability_level: VulnerabilityLevel,
    score: z.number().min(0).max(100).nullable(),
    priority_category: PriorityCategory.nullable(),
    policy_version: z.string().nullable(),
    computed_at: z.string().nullable(),
    breakdown: Points.nullable(),
    missing: z.array(PriorityFactorKey),
    usage: UsageDisplay.nullable(),
    verified_passable: z.boolean(),
    passed_30d: Passed30d,
    attributes: z.array(AdminSegmentAttribute),
    issues: z.array(
      z.strictObject({
        issue_id: IssuePublicId,
        category: ReportCategory,
        status: IssueStatus,
        report_count: z.number().int().nonnegative(),
        opened_on: z.iso.date(),
      }),
    ),
    timeline: z.array(
      z.strictObject({
        at: z.string(),
        kind: AdminSegmentTimelineKind,
        issue_id: IssuePublicId,
        result: z.union([InspectionResult, RecheckResult]).nullable(),
      }),
    ),
    environment: z
      .strictObject({
        lst_percentile: z.number().min(0).max(1).nullable(),
        ndvi_percentile: z.number().min(0).max(1).nullable(),
        lst_observed: z.iso.date().nullable(),
        ndvi_observed: z.iso.date().nullable(),
        note_key: z.literal('env.reference_only'),
      })
      .nullable(),
  })
  .meta({ id: 'AdminSegmentDetail' });
export type AdminSegmentDetail = z.infer<typeof AdminSegmentDetail>;
