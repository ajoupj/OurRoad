import { createAnthropicClassifier, rulesClassifier, type ReportClassifier } from '@modu/ai';
import type { Pool } from '@modu/db';
import type { AppConfig } from '../platform/config.ts';

export function withDailyCap(inner: ReportClassifier, pool: Pool, limit: number): ReportClassifier {
  return {
    name: inner.name,
    async classify(photo) {
      const { rows } = await pool.query<{ n: number }>(
        `select count(*)::int as n from core.report
         where ai_classified_at >= current_date and ai_model is not null and ai_model <> 'rules'`,
      );
      if ((rows[0]?.n ?? 0) >= limit)
        return { kind: 'HUMAN_REVIEW', model: 'rules', reason: 'daily_cap' };
      return inner.classify(photo);
    },
  };
}

export function classifierFrom(config: AppConfig, pool: Pool): ReportClassifier {
  if (config.REPORT_CLASSIFIER !== 'anthropic' || !config.ANTHROPIC_API_KEY) return rulesClassifier;
  return withDailyCap(
    createAnthropicClassifier({
      apiKey: config.ANTHROPIC_API_KEY,
      model: config.AI_CLASSIFIER_MODEL,
      timeoutMs: config.AI_CLASSIFIER_TIMEOUT_MS,
    }),
    pool,
    config.AI_DAILY_CALL_LIMIT,
  );
}
