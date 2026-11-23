import { headerSize, sniffImage } from '@modu/ai/sniff';
import type { ObjectStore } from '../platform/object-store.ts';
import type { ReportsDeps } from './deps.ts';

const discardStore: ObjectStore = {
  async put() {},
  async get() {
    return null;
  },
  async delete() {},
};

export class HeaderSizeError extends Error {
  constructor() {
    super('image header unreadable');
    this.name = 'HeaderSizeError';
  }
}

function size(buf: Buffer): { width: number; height: number } {
  const s = headerSize(buf);
  if (!s) throw new HeaderSizeError();
  return s;
}

export function demoDiscardReportsDeps(now?: () => Date): ReportsDeps {
  return {
    store: discardStore,
    buckets: { quarantine: 'demo-discard', reports: 'demo-discard' },
    photo: {
      sniff: sniffImage,
      probe: async (buf) => size(buf),
      sanitize: async (buf) => ({ jpeg: buf, ...size(buf) }),
    },
    queue: {
      async enqueue(reportPublicId, db) {
        await db.executeSql(
          `update core.report_photo p set blur_status = 'FAILED', quarantine_key = null, object_key = null,
             processed_at = now(), updated_at = now()
           from core.report r where r.id = p.report_id and r.public_id = $1`,
          [reportPublicId],
        );
        await db.executeSql(
          `update core.report set ai_status = 'FAILED', updated_at = now()
            where public_id = $1 and ai_status = 'PENDING'`,
          [reportPublicId],
        );
      },
    },
    ...(now ? { now } : {}),
  };
}
