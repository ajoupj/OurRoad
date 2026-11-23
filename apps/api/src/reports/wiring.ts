import { probeImage, sanitizeImage, sniffImage, unavailableDetector } from '@modu/ai';
import { classifierFrom } from './classifier.ts';
import type { PgBoss } from 'pg-boss';
import type { AppConfig } from '../platform/config.ts';
import { createS3ObjectStore } from '../platform/object-store.ts';
import { createBossReportQueue } from './boss-queue.ts';
import type { ClassifyDeps } from './classify-job.ts';
import type { ReportBuckets, ReportsDeps } from './deps.ts';
import type { Pool } from '@modu/db';
import { ProblemError } from '../platform/problem.ts';

export function reportBuckets(config: AppConfig): ReportBuckets {
  return {
    quarantine: config.OBJECT_STORE_BUCKET_QUARANTINE,
    reports: config.OBJECT_STORE_BUCKET_REPORTS,
  };
}

export function objectStoreFrom(config: AppConfig) {
  if (
    !config.OBJECT_STORE_ENDPOINT ||
    !config.OBJECT_STORE_ACCESS_KEY ||
    !config.OBJECT_STORE_SECRET_KEY
  ) {
    return null;
  }
  return createS3ObjectStore({
    endpoint: config.OBJECT_STORE_ENDPOINT,
    accessKeyId: config.OBJECT_STORE_ACCESS_KEY,
    secretAccessKey: config.OBJECT_STORE_SECRET_KEY,
    sseBuckets: config.OBJECT_STORE_SSE === 'on' ? [config.OBJECT_STORE_BUCKET_QUARANTINE] : [],
  });
}

export function reportsDepsFrom(
  config: AppConfig,
  boss: PgBoss,
  bossReady: () => boolean,
): ReportsDeps | null {
  const store = objectStoreFrom(config);
  if (!store) return null;
  const queue = createBossReportQueue(boss);
  return {
    store,
    buckets: reportBuckets(config),
    photo: { sniff: sniffImage, probe: probeImage, sanitize: sanitizeImage },
    queue: {
      enqueue(id, db) {
        if (!bossReady()) throw new ProblemError('not-ready');
        return queue.enqueue(id, db);
      },
    },
  };
}

export function classifyDepsFrom(config: AppConfig, pool: Pool): ClassifyDeps | null {
  const store = objectStoreFrom(config);
  if (!store) return null;
  return {
    pool,
    store,
    buckets: reportBuckets(config),
    detector: unavailableDetector,
    classifier: classifierFrom(config, pool),
  };
}
