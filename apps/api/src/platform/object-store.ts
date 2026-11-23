import { createHash, createHmac } from 'node:crypto';
import type { Pool } from '@modu/db';

export interface ObjectStore {
  put(bucket: string, key: string, body: Buffer, contentType: string): Promise<void>;
  get(bucket: string, key: string): Promise<Buffer | null>;
  delete(bucket: string, key: string): Promise<void>;
}

export class ObjectStoreError extends Error {
  constructor(op: string, status: number) {
    super(`object store ${op} failed: ${status}`);
    this.name = 'ObjectStoreError';
  }
}

export function createMemoryObjectStore() {
  const data = new Map<string, Buffer>();
  const k = (b: string, key: string) => `${b}/${key}`;
  return {
    data,
    keys: (bucket: string) =>
      [...data.keys()]
        .filter((x) => x.startsWith(`${bucket}/`))
        .map((x) => x.slice(bucket.length + 1)),
    async put(bucket: string, key: string, body: Buffer) {
      data.set(k(bucket, key), Buffer.from(body));
    },
    async get(bucket: string, key: string) {
      return data.get(k(bucket, key)) ?? null;
    },
    async delete(bucket: string, key: string) {
      data.delete(k(bucket, key));
    },
  } satisfies ObjectStore & Record<string, unknown>;
}

export interface S3Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  sseBuckets?: string[];
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const sha256hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hmac = (key: Buffer | string, data: string) =>
  createHmac('sha256', key).update(data).digest();
const uriEncode = (s: string, slash: boolean) =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, slash ? '%2F' : '/');

export function signS3(input: {
  method: string;
  host: string;
  path: string;
  headers: Record<string, string>;
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  date: Date;
}): { authorization: string; amzDate: string } {
  const amzDate = input.date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v.trim()]),
    ),
    host: input.host,
    'x-amz-content-sha256': input.payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonical = [
    input.method,
    input.path
      .split('/')
      .map((seg) => uriEncode(seg, true))
      .join('/'),
    '',
    ...names.map((n) => `${n}:${headers[n]}`),
    '',
    names.join(';'),
    input.payloadHash,
  ].join('\n');
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const kDate = hmac(`AWS4${input.secretAccessKey}`, day);
  const kSigning = hmac(hmac(hmac(kDate, input.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(toSign).digest('hex');
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    amzDate,
  };
}

export function createS3ObjectStore(
  cfg: S3Config,
): ObjectStore & { ensureBucket(bucket: string): Promise<void> } {
  const base = new URL(cfg.endpoint);
  const region = cfg.region ?? 'us-east-1';
  const doFetch = cfg.fetchImpl ?? fetch;
  const now = cfg.now ?? (() => new Date());

  async function call(
    method: string,
    path: string,
    body?: Buffer,
    extra: Record<string, string> = {},
  ) {
    const payloadHash = sha256hex(body ?? '');
    const { authorization, amzDate } = signS3({
      method,
      host: base.host,
      path,
      headers: extra,
      payloadHash,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      region,
      date: now(),
    });
    return doFetch(new URL(path, base), {
      method,
      headers: {
        ...extra,
        authorization,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': payloadHash,
      },
      ...(body ? { body } : {}),
    });
  }
  const objPath = (bucket: string, key: string) => `/${bucket}/${key}`;

  return {
    async put(bucket, key, body, contentType) {
      const sse: Record<string, string> = cfg.sseBuckets?.includes(bucket)
        ? { 'x-amz-server-side-encryption': 'AES256' }
        : {};
      const res = await call('PUT', objPath(bucket, key), body, {
        'content-type': contentType,
        ...sse,
      });
      if (!res.ok) throw new ObjectStoreError('put', res.status);
    },
    async get(bucket, key) {
      const res = await call('GET', objPath(bucket, key));
      if (res.status === 404) return null;
      if (!res.ok) throw new ObjectStoreError('get', res.status);
      return Buffer.from(await res.arrayBuffer());
    },
    async delete(bucket, key) {
      const res = await call('DELETE', objPath(bucket, key));
      if (!res.ok && res.status !== 404) throw new ObjectStoreError('delete', res.status);
    },
    async ensureBucket(bucket) {
      const head = await call('HEAD', `/${bucket}`);
      if (head.ok) return;
      const res = await call('PUT', `/${bucket}`);
      if (!res.ok && res.status !== 409) throw new ObjectStoreError('create-bucket', res.status);
    },
  };
}

export function createPgObjectStore(pool: Pool): ObjectStore {
  return {
    async put(bucket, key, body, contentType) {
      await pool.query(
        `insert into ops.blob_object (bucket, key, body, content_type) values ($1, $2, $3, $4)
         on conflict (bucket, key) do update set body = excluded.body, content_type = excluded.content_type`,
        [bucket, key, body, contentType],
      );
    },
    async get(bucket, key) {
      const r = await pool.query<{ body: Buffer }>(
        'select body from ops.blob_object where bucket = $1 and key = $2',
        [bucket, key],
      );
      return r.rows[0]?.body ?? null;
    },
    async delete(bucket, key) {
      await pool.query('delete from ops.blob_object where bucket = $1 and key = $2', [bucket, key]);
    },
  };
}
