import { z } from 'zod';
import { EvidenceAttribute, EvidenceSourceType, EvidenceStatus } from './enums.ts';

export const EdgeGroupId = z
  .string()
  .regex(/^eg_[0-9A-HJKMNP-TV-Z]{26}$/)
  .describe('구간 ID(eg_ + ULID)');

export const EdgeGroupEvidenceParams = z
  .strictObject({ edgeGroupId: EdgeGroupId })
  .meta({ id: 'EdgeGroupEvidenceParams' });

export const EvidenceConfidence = z.enum(['HIGH', 'MEDIUM', 'LOW']);

export const EdgeGroupEvidenceItem = z.strictObject({
  attribute: EvidenceAttribute,
  value: z.union([z.string(), z.number()]).nullable(),
  status: EvidenceStatus,
  reason: z.literal('EXPIRED').nullable(),
  source_type: EvidenceSourceType,
  observed_at: z.iso.date(),
  verified_at: z.iso.date().nullable(),
  valid_until: z.iso.date().nullable(),
  confidence: EvidenceConfidence,
});

export const EDGE_GROUP_EVIDENCE_MAX = 100;

export const EdgeGroupEvidenceResponse = z
  .strictObject({
    edge_group_id: EdgeGroupId,
    name: z.string().nullable(),
    attributes: z.array(EdgeGroupEvidenceItem).max(EDGE_GROUP_EVIDENCE_MAX),
    open_issue_count: z.number().int().nonnegative(),
    unverified_report_nearby: z.boolean(),
  })
  .meta({ id: 'EdgeGroupEvidenceResponse' });
export type EdgeGroupEvidenceResponse = z.infer<typeof EdgeGroupEvidenceResponse>;
