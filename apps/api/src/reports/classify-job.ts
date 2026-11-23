import {
  processReportPhoto,
  type ClassifierOutcome,
  type PrivacyDetector,
  type ReportClassifier,
} from '@modu/ai';
import { AI_CONFIDENCE_MIN_DEFAULT, decideAiStatus } from '@modu/core';
import type { Pool } from '@modu/db';
import type { ObjectStore } from '../platform/object-store.ts';
import type { ReportBuckets } from './deps.ts';
import { recordDuplicateCandidates } from './map-match.ts';

export interface ClassifyDeps {
  pool: Pool;
  store: ObjectStore;
  buckets: ReportBuckets;
  detector: PrivacyDetector;
  classifier: ReportClassifier;
  aiConfidenceMin?: number;
  log?: (event: string, fields?: Record<string, string | number | boolean | null>) => void;
}

export interface JobAttempt {
  retryCount: number;
  retryLimit: number;
}

export type ClassifyResult =
  'SKIPPED' | 'DELETED' | 'BLUR_FAILED' | 'BLUR_RETRY' | 'CLASSIFIED' | 'UNCERTAIN' | 'FAILED';

export class BlurRetryError extends Error {
  constructor() {
    super('blur failed, will retry');
    this.name = 'BlurRetryError';
  }
}

interface PhotoRow {
  report_id: string;
  report_public_id: string;
  deleted: boolean;
  photo_id: string;
  photo_public_id: string;
  quarantine_key: string | null;
  blur_status: string;
}

async function loadPhoto(pool: Pool, reportPublicId: string): Promise<PhotoRow | null> {
  const { rows } = await pool.query<PhotoRow>(
    `select r.id as report_id, r.public_id as report_public_id, r.deleted_at is not null as deleted,
            p.id as photo_id, p.public_id as photo_public_id, p.quarantine_key, p.blur_status
     from core.report r left join core.report_photo p on p.report_id = r.id
     where r.public_id = $1`,
    [reportPublicId],
  );
  return rows[0] ?? null;
}

async function markFailed(pool: Pool, row: PhotoRow): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `update core.report_photo set blur_status = 'FAILED', object_key = null, quarantine_key = null,
         processed_at = now(), updated_at = now() where id = $1`,
      [row.photo_id],
    );
    await client.query(
      `update core.report set ai_status = 'FAILED', updated_at = now() where id = $1 and ai_status = 'PENDING'`,
      [row.report_id],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function handleReportClassify(
  deps: ClassifyDeps,
  data: { report_id: string },
  attempt: JobAttempt,
): Promise<ClassifyResult> {
  const { pool, store, buckets } = deps;
  const log = deps.log ?? (() => undefined);
  const row = await loadPhoto(pool, data.report_id);
  if (!row) return 'SKIPPED';
  if (row.deleted || !row.photo_id) {
    if (row.quarantine_key) await store.delete(buckets.quarantine, row.quarantine_key);
    return 'DELETED';
  }
  if (row.blur_status !== 'PENDING') return 'SKIPPED';

  const original = row.quarantine_key
    ? await store.get(buckets.quarantine, row.quarantine_key)
    : null;
  if (!original) {
    await markFailed(pool, row);
    log('report_blur_failed', { reason: 'missing_original' });
    return 'BLUR_FAILED';
  }

  let processed: Awaited<ReturnType<typeof processReportPhoto>>;
  try {
    processed = await processReportPhoto(original, deps.detector);
  } catch (err) {
    const last = attempt.retryCount >= attempt.retryLimit;
    log('report_blur_error', { reason: (err as Error).name, last });
    if (!last) throw new BlurRetryError();
    await store.delete(buckets.quarantine, row.quarantine_key!);
    await markFailed(pool, row);
    return 'BLUR_FAILED';
  }

  const objectKey = `reports/${row.report_public_id}/${row.photo_public_id}.jpg`;
  await store.put(buckets.reports, objectKey, processed.jpeg, 'image/jpeg');
  const saved = await pool.query(
    `update core.report_photo p set blur_status = 'BLURRED', object_key = $2, exif_stripped = true,
       faces_blurred = $3, plates_blurred = $4, bytes = $5, width = $6, height = $7, quarantine_key = null,
       processed_at = now(), updated_at = now()
     from core.report r
     where p.id = $1 and r.id = p.report_id and r.deleted_at is null and p.blur_status = 'PENDING'`,
    [
      row.photo_id,
      objectKey,
      processed.faces,
      processed.plates,
      processed.jpeg.length,
      processed.width,
      processed.height,
    ],
  );
  await store.delete(buckets.quarantine, row.quarantine_key!);
  if (saved.rowCount === 0) {
    await store.delete(buckets.reports, objectKey);
    return 'DELETED';
  }

  let outcome: ClassifierOutcome;
  try {
    outcome = await deps.classifier.classify(processed.jpeg);
  } catch {
    outcome = { kind: 'FAILED', model: deps.classifier.name, reason: 'exception' };
  }
  const status =
    outcome.kind === 'FAILED'
      ? 'FAILED'
      : outcome.kind === 'HUMAN_REVIEW'
        ? 'UNCERTAIN'
        : decideAiStatus(outcome.result, deps.aiConfidenceMin ?? AI_CONFIDENCE_MIN_DEFAULT);
  const result = outcome.kind === 'RESULT' ? outcome.result : null;
  const updated = await pool.query(
    `update core.report set ai_status = $2, ai_category = $3, ai_confidence = $4, ai_rationale_ko = $5,
       ai_model = $6, ai_classified_at = now(), updated_at = now()
     where id = $1 and ai_status = 'PENDING' and deleted_at is null`,
    [
      row.report_id,
      status,
      status === 'CLASSIFIED' ? result!.category : null,
      status === 'CLASSIFIED' ? result!.confidence : null,
      status === 'CLASSIFIED' ? result!.rationale_ko : null,
      outcome.model,
    ],
  );
  if (status === 'CLASSIFIED' && updated.rowCount) {
    await recordDuplicateCandidates(pool, Number(row.report_id), result!.category);
  }
  const usage = outcome.kind === 'HUMAN_REVIEW' ? undefined : outcome.usage;
  log('report_classified', {
    ai_status: status,
    category: status === 'CLASSIFIED' ? result!.category : null,
    confidence: status === 'CLASSIFIED' ? result!.confidence : null,
    model: outcome.model,
    reason: outcome.kind === 'RESULT' ? null : outcome.reason,
    latency_ms: usage?.latency_ms ?? null,
    input_tokens: usage?.input_tokens ?? null,
    output_tokens: usage?.output_tokens ?? null,
    faces: processed.faces,
    plates: processed.plates,
  });
  return status;
}
