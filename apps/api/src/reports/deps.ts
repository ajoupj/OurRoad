import type { ObjectStore } from '../platform/object-store.ts';

export type ImageKind = 'jpeg' | 'png' | 'heic';

export interface PhotoTools {
  sniff(buf: Uint8Array): ImageKind | null;
  probe(buf: Buffer): Promise<{ width: number; height: number }>;
  sanitize(buf: Buffer): Promise<{ jpeg: Buffer; width: number; height: number }>;
}

export interface SqlExecutor {
  executeSql(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface ReportQueue {
  enqueue(reportPublicId: string, db: SqlExecutor): Promise<void>;
}

export interface ReportBuckets {
  quarantine: string;
  reports: string;
}

export interface ReportsDeps {
  store: ObjectStore;
  queue: ReportQueue;
  photo: PhotoTools;
  buckets: ReportBuckets;
  now?: () => Date;
  faults?: { afterEnqueue?: () => void };
}

export const REPORT_CLASSIFY_QUEUE = 'report_classify';
