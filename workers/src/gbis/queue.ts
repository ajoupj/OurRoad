import type { PgBoss } from 'pg-boss';

export const GBIS_SYNC_QUEUE = 'gbis_reference_sync';
export const GBIS_SYNC_DLQ = 'gbis_reference_sync_dead';
export const GBIS_SYNC_CRON = '0 4 * * *';
export const GBIS_SYNC_TZ = 'Asia/Seoul';

export const GBIS_SYNC_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 15 * 60,
  deadLetter: GBIS_SYNC_DLQ,
} as const;

export async function ensureGbisQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(GBIS_SYNC_DLQ))) await boss.createQueue(GBIS_SYNC_DLQ);
  if (!(await boss.getQueue(GBIS_SYNC_QUEUE))) {
    await boss.createQueue(GBIS_SYNC_QUEUE, GBIS_SYNC_QUEUE_OPTIONS);
  }
}

export async function scheduleGbisSync(boss: PgBoss, regions: string[]): Promise<void> {
  await boss.schedule(GBIS_SYNC_QUEUE, GBIS_SYNC_CRON, { regions }, { tz: GBIS_SYNC_TZ });
}
