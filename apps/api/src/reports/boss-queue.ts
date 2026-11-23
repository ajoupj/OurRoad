import type { PgBoss } from 'pg-boss';
import { REPORT_CLASSIFY_QUEUE, type ReportQueue } from './deps.ts';

export const REPORT_CLASSIFY_RETRY_LIMIT = 3;

export async function ensureReportQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(REPORT_CLASSIFY_QUEUE))) await boss.createQueue(REPORT_CLASSIFY_QUEUE);
}

export function createBossReportQueue(boss: PgBoss): ReportQueue {
  return {
    async enqueue(reportPublicId, db) {
      await boss.send(
        REPORT_CLASSIFY_QUEUE,
        { report_id: reportPublicId },
        {
          db,
          retryLimit: REPORT_CLASSIFY_RETRY_LIMIT,
          retryDelay: 10,
          retryBackoff: true,
          expireInSeconds: 600,
        },
      );
    },
  };
}
