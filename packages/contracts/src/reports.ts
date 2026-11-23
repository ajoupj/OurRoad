import { z } from 'zod';
import { DeviceAiHint } from './device-ai.ts';
import { IssueStatus, ReportAiStatus, ReportCategory, ReportStatus } from './enums.ts';
import { Latitude, Longitude } from './places.ts';

export const REPORT_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const REPORT_PHOTO_MIN_LONG_EDGE = 640;
export const REPORT_NOTE_MAX = 300;
export const REPORT_DAILY_LIMIT = 10;
export const REPORT_OBSERVED_MAX_AGE_DAYS = 30;

export const ReportPublicId = z
  .string()
  .regex(/^rp_[0-9A-HJKMNP-TV-Z]{26}$/)
  .describe('신고 ID(rp_ + ULID)');
export const ReportPublicCode = z
  .string()
  .regex(/^R-[0-9A-Z]{4}-[0-9A-Z]{2}$/)
  .describe('접수 코드(이용자에게 보이는 값)');

export const ReportLocationSource = z.enum(['GNSS', 'MAP_PICK']);

export const ReportMeta = z
  .strictObject({
    client_report_id: z.uuid({ version: 'v4' }).describe('= Idempotency-Key 헤더'),
    location: z.strictObject({
      lat: Latitude,
      lng: Longitude,
      accuracy_m: z.number().min(0).max(500),
      source: ReportLocationSource,
    }),
    note: z
      .string()
      .max(REPORT_NOTE_MAX)
      .nullable()
      .optional()
      .describe('메모(받아쓰기 가능). AI로 보내지 않는다'),
    observed_at: z.iso.datetime({ offset: true }).optional().describe('셔터 시각'),
    device_ai_hint: DeviceAiHint.optional().describe(
      '기기 AI 참고 요약 — 사용자가 고를 때만. 판정·확정에 쓰지 않는다',
    ),
  })
  .meta({ id: 'ReportMeta' });
export type ReportMeta = z.infer<typeof ReportMeta>;

export const ReportCreatedResponse = z
  .strictObject({
    report_id: ReportPublicId,
    public_code: ReportPublicCode,
    status: z.literal('RECEIVED'),
    ai_status: z.literal('PENDING'),
  })
  .meta({ id: 'ReportCreatedResponse' });
export type ReportCreatedResponse = z.infer<typeof ReportCreatedResponse>;

export const ReportParams = z
  .strictObject({ reportId: ReportPublicId })
  .meta({ id: 'ReportParams' });

export const ReportStatusResponse = z
  .strictObject({
    report_id: ReportPublicId,
    public_code: ReportPublicCode,
    status: ReportStatus,
    ai_status: ReportAiStatus,
    ai_category: ReportCategory.nullable(),
    ai_confidence: z.number().min(0).max(1).nullable(),
    final_type: ReportCategory.nullable(),
    issue_status: IssueStatus.nullable(),
    deleted: z.boolean(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .refine(
    (r) => r.ai_status === 'CLASSIFIED' || (r.ai_category === null && r.ai_confidence === null),
    {
      message: 'ai_category/ai_confidence only when CLASSIFIED',
      path: ['ai_category'],
    },
  )
  .meta({ id: 'ReportStatusResponse' });
export type ReportStatusResponse = z.infer<typeof ReportStatusResponse>;

export const MY_REPORTS_MAX_LIMIT = 50;

export const MyReportsQuery = z
  .strictObject({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(MY_REPORTS_MAX_LIMIT).default(25),
  })
  .meta({ id: 'MyReportsQuery' });

export const MyReportItem = z.strictObject({
  report_id: ReportPublicId,
  public_code: ReportPublicCode,
  category: ReportCategory.nullable(),
  ai_status: ReportAiStatus,
  status: ReportStatus,
  issue_status: IssueStatus.nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
});

export const MyReportsResponse = z
  .strictObject({ items: z.array(MyReportItem), next_cursor: z.string().nullable() })
  .meta({ id: 'MyReportsResponse' });
export type MyReportsResponse = z.infer<typeof MyReportsResponse>;
