import { createHash } from 'node:crypto';
import { REPORT_PHOTO_MAX_BYTES, REPORT_PHOTO_MIN_LONG_EDGE, ReportMeta } from '@modu/contracts';
import type { FastifyRequest } from 'fastify';
import { ProblemError, toValidationIssues } from '../platform/problem.ts';
import type { ImageKind, PhotoTools } from './deps.ts';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface IntakeResult {
  idempotencyKey: string;
  meta: ReportMeta;
  photo: Buffer;
  kind: ImageKind;
  requestHash: Buffer;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

const fileTooLarge = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE' ||
    (err as { code?: string }).code === 'FST_FILES_LIMIT' ||
    (err as { statusCode?: number }).statusCode === 413);

export async function readReportRequest(
  req: FastifyRequest,
  tools: PhotoTools,
): Promise<IntakeResult> {
  if (!req.isMultipart())
    throw new ProblemError('bad-request', { status: 415, detail: 'multipart/form-data required' });
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !UUID_V4.test(key)) {
    throw new ProblemError('bad-request', { detail: 'Idempotency-Key (UUID v4) required' });
  }

  const photos: Buffer[] = [];
  let metaRaw: string | null = null;
  const unknown: string[] = [];
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'photo') {
          unknown.push(part.fieldname);
          await part.toBuffer().catch(() => undefined);
          continue;
        }
        const buf = await part.toBuffer();
        if (part.file.truncated) throw new ProblemError('photo-too-large');
        photos.push(buf);
      } else if (part.fieldname === 'meta' && metaRaw === null) {
        metaRaw = String(part.value);
      } else {
        unknown.push(part.fieldname);
      }
    }
  } catch (err) {
    if (err instanceof ProblemError) throw err;
    if (fileTooLarge(err)) {
      if ((err as { code?: string }).code === 'FST_FILES_LIMIT')
        throw new ProblemError('photo-required');
      throw new ProblemError('photo-too-large');
    }
    throw new ProblemError('bad-request', { detail: 'malformed multipart body' });
  }

  if (unknown.length) {
    throw new ProblemError('validation-failed', {
      errors: unknown.map((p) => ({ path: p, code: 'unrecognized_keys', message: 'unknown part' })),
    });
  }
  if (photos.length !== 1) throw new ProblemError('photo-required');
  if (metaRaw === null) {
    throw new ProblemError('validation-failed', {
      errors: [{ path: 'meta', code: 'invalid_type', message: 'meta part required' }],
    });
  }
  let metaJson: unknown;
  try {
    metaJson = JSON.parse(metaRaw);
  } catch {
    throw new ProblemError('validation-failed', {
      errors: [{ path: 'meta', code: 'invalid_format', message: 'meta must be JSON' }],
    });
  }
  const parsed = ReportMeta.safeParse(metaJson);
  if (!parsed.success) {
    throw new ProblemError('validation-failed', {
      errors: toValidationIssues(parsed.error).map((i) => ({ ...i, path: `meta.${i.path}` })),
    });
  }
  const meta = parsed.data;
  if (meta.client_report_id.toLowerCase() !== key.toLowerCase()) {
    throw new ProblemError('bad-request', {
      detail: 'Idempotency-Key must equal meta.client_report_id',
    });
  }

  const photo = photos[0]!;
  if (photo.length > REPORT_PHOTO_MAX_BYTES) throw new ProblemError('photo-too-large');
  const kind = tools.sniff(photo);
  if (!kind) throw new ProblemError('photo-type-unsupported');
  let size: { width: number; height: number };
  try {
    size = await tools.probe(photo);
  } catch {
    throw new ProblemError('photo-type-unsupported');
  }
  if (Math.max(size.width, size.height) < REPORT_PHOTO_MIN_LONG_EDGE) {
    throw new ProblemError('validation-failed', {
      errors: [
        {
          path: 'photo',
          code: 'too_small',
          message: `long edge must be >= ${REPORT_PHOTO_MIN_LONG_EDGE}px`,
        },
      ],
    });
  }

  const photoHash = createHash('sha256').update(photo).digest('hex');
  const requestHash = createHash('sha256')
    .update(`${canonical(meta)}\n${photoHash}`)
    .digest();
  return { idempotencyKey: key.toLowerCase(), meta, photo, kind, requestHash };
}
