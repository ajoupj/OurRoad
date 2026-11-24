import { isUsableModel } from '../ai/registry.ts';
import { randomBytes } from 'node:crypto';
import {
  REPORT_DAILY_LIMIT,
  REPORT_OBSERVED_MAX_AGE_DAYS,
  ReportCreatedResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import type { PoolClient } from 'pg';
import { ulid } from '../platform/ids.ts';
import { ProblemError } from '../platform/problem.ts';
import type { ReportsDeps } from './deps.ts';
import { mapMatch } from './map-match.ts';
import type { IntakeResult } from './photo-intake.ts';

const CODE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function publicCode(): string {
  const b = randomBytes(6);
  const c = (i: number) => CODE_ALPHABET[b[i]! % CODE_ALPHABET.length];
  return `R-${c(0)}${c(1)}${c(2)}${c(3)}-${c(4)}${c(5)}`;
}

export function cleanNote(note: string | null | undefined): string | null {
  if (!note) return null;
  // eslint-disable-next-line no-control-regex
  const v = note.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return v ? v : null;
}

interface Stored {
  status: number;
  body: unknown;
}

async function findIdempotent(pool: Pool, scope: string, key: string) {
  const { rows } = await pool.query<{
    request_hash: Buffer;
    response_status: number;
    response_body: unknown;
  }>(
    `select request_hash, response_status, response_body from ops.idempotency_key
     where scope = $1 and key = $2 and created_at > now() - interval '24 hours'`,
    [scope, key],
  );
  return rows[0] ?? null;
}

function replay(
  row: { request_hash: Buffer; response_status: number; response_body: unknown },
  hash: Buffer,
): Stored {
  if (!row.request_hash.equals(hash)) throw new ProblemError('idempotency-mismatch');
  return { status: row.response_status, body: row.response_body };
}

export async function createReport(
  pool: Pool,
  deps: ReportsDeps,
  deviceId: number,
  input: IntakeResult,
): Promise<Stored> {
  const scope = `device:${deviceId}`;
  const now = deps.now?.() ?? new Date();

  const first = await findIdempotent(pool, scope, input.idempotencyKey);
  if (first) return replay(first, input.requestHash);

  if (input.meta.observed_at) {
    const t = Date.parse(input.meta.observed_at);
    if (
      t > now.getTime() + 5 * 60_000 ||
      t < now.getTime() - REPORT_OBSERVED_MAX_AGE_DAYS * 86_400_000
    ) {
      throw new ProblemError('validation-failed', {
        errors: [
          {
            path: 'meta.observed_at',
            code: 'out_of_range',
            message: 'future or older than 30 days',
          },
        ],
      });
    }
  }

  let clean: { jpeg: Buffer; width: number; height: number };
  try {
    clean = await deps.photo.sanitize(input.photo);
  } catch {
    throw new ProblemError('photo-type-unsupported');
  }

  const reportPublicId = `rp_${ulid(now.getTime())}`;
  const photoPublicId = `ph_${ulid(now.getTime())}`;
  const stagingKey = `staging/${reportPublicId}.jpg`;
  await deps.store.put(deps.buckets.quarantine, stagingKey, clean.jpeg, 'image/jpeg');

  let transactionClient: PoolClient | undefined;
  let committed = false;
  try {
    const client = await pool.connect();
    transactionClient = client;
    await client.query('begin');
    await client.query(`select pg_advisory_xact_lock(hashtext('report-device'), $1::int)`, [
      deviceId,
    ]);
    const again = await client.query<{
      request_hash: Buffer;
      response_status: number;
      response_body: unknown;
    }>(
      `select request_hash, response_status, response_body from ops.idempotency_key
       where scope = $1 and key = $2 and created_at > now() - interval '24 hours'`,
      [scope, input.idempotencyKey],
    );
    if (again.rows[0]) {
      await client.query('rollback');
      await deps.store.delete(deps.buckets.quarantine, stagingKey).catch(() => undefined);
      return replay(again.rows[0], input.requestHash);
    }
    const count = await client.query<{ n: number }>(
      `select count(*)::int as n from ops.idempotency_key
       where scope = $1 and response_status = 201 and created_at > now() - interval '24 hours'`,
      [scope],
    );
    if (count.rows[0]!.n >= REPORT_DAILY_LIMIT) throw new ProblemError('report-daily-limit');

    const { lat, lng, accuracy_m: accuracy, source } = input.meta.location;
    const region = await client.query<{ id: string }>(
      `select r.id from core.region r
       where r.is_active and r.boundary is not null
         and st_dwithin(r.boundary::geography, st_setsrid(st_makepoint($1, $2), 4326)::geography, r.service_buffer_m)
       order by r.id limit 1`,
      [lng, lat],
    );
    if (!region.rows[0]) throw new ProblemError('out-of-service-area');
    const regionId = Number(region.rows[0].id);
    const edgeGroupId = await mapMatch(client, regionId, input.meta.location);
    const hint = input.meta.device_ai_hint ?? null;
    if (hint && !(await isUsableModel(client, hint.model_id))) {
      throw new ProblemError('validation-failed', {
        errors: [
          {
            path: 'meta.device_ai_hint.model_id',
            code: 'invalid_value',
            message: 'unknown or disabled model',
          },
        ],
      });
    }

    const report = await client.query<{ id: string }>(
      `insert into core.report (public_id, public_code, region_id, device_id, client_report_id, geom, accuracy_m,
                                location_source, edge_group_id, note, observed_at, device_ai_hint)
       values ($1, $2, $3, $4, $5, st_setsrid(st_makepoint($6, $7), 4326), $8, $9, $10, $11, coalesce($12::timestamptz, now()), $13::jsonb)
       returning id`,
      [
        reportPublicId,
        publicCode(),
        regionId,
        deviceId,
        input.idempotencyKey,
        lng,
        lat,
        accuracy,
        source,
        edgeGroupId,
        cleanNote(input.meta.note),
        input.meta.observed_at ?? null,
        hint ? JSON.stringify(hint) : null,
      ],
    );
    const reportId = report.rows[0]!.id;
    await client.query(
      `insert into core.report_photo (public_id, report_id, quarantine_key, bytes, width, height)
       values ($1, $2, $3, $4, $5, $6)`,
      [photoPublicId, reportId, stagingKey, clean.jpeg.length, clean.width, clean.height],
    );
    await client.query(
      `insert into core.report_transition (report_id, from_status, to_status, actor_type, actor_id)
       values ($1, null, 'RECEIVED', 'DEVICE', $2)`,
      [reportId, deviceId],
    );
    await deps.queue.enqueue(reportPublicId, {
      executeSql: (text, values) => client.query(text, values as unknown[]),
    });
    deps.faults?.afterEnqueue?.();

    const code = await client.query<{ public_code: string }>(
      'select public_code from core.report where id = $1',
      [reportId],
    );
    const body = ReportCreatedResponse.parse({
      report_id: reportPublicId,
      public_code: code.rows[0]!.public_code,
      status: 'RECEIVED',
      ai_status: 'PENDING',
    });
    await client.query(
      `insert into ops.idempotency_key (scope, key, request_hash, response_status, response_body)
       values ($1, $2, $3, 201, $4)`,
      [scope, input.idempotencyKey, input.requestHash, JSON.stringify(body)],
    );
    await client.query('commit');
    committed = true;
    return { status: 201, body };
  } catch (err) {
    if (transactionClient && !committed)
      await transactionClient.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    transactionClient?.release();
    if (!committed)
      await deps.store.delete(deps.buckets.quarantine, stagingKey).catch(() => undefined);
  }
}
