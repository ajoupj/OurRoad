import { z } from 'zod';
import { ReportCategory } from './enums.ts';

export const AI_RATIONALE_MAX = 80;

export const ReportClassification = z
  .strictObject({
    category: ReportCategory,
    confidence: z.number().min(0).max(1),
    rationale_ko: z.string().max(AI_RATIONALE_MAX),
    is_relevant: z.boolean(),
  })
  .meta({ id: 'ReportClassification' });
export type ReportClassification = z.infer<typeof ReportClassification>;
