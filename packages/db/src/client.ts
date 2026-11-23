import { readFileSync } from 'node:fs';
import pg from 'pg';

export interface PoolOptions {
  connectionString: string;
  connectionTimeoutMillis?: number;
  statementTimeoutMillis?: number;
  max?: number;
  applicationName?: string;
  sslCa?: string;
}

export interface TlsOptions {
  ca: string;
  rejectUnauthorized: true;
}

export function tlsOptions(caOrPath: string | undefined): TlsOptions | undefined {
  if (!caOrPath) return undefined;
  const value = caOrPath.trim();
  const pem = value.includes('-----BEGIN CERTIFICATE-----')
    ? value.replace(/\\n/g, '\n')
    : readFileSync(value, 'utf8');
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error('DATABASE_SSL_CA: PEM 인증서가 아닙니다');
  }
  return { ca: pem, rejectUnauthorized: true };
}

export function createPool(opts: PoolOptions): pg.Pool {
  const ssl = tlsOptions(opts.sslCa);
  return new pg.Pool({
    connectionString: opts.connectionString,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 3000,
    statement_timeout: opts.statementTimeoutMillis ?? 5000,
    max: opts.max ?? 10,
    application_name: opts.applicationName ?? 'modu',
    ...(ssl ? { ssl } : {}),
  });
}

export type { Pool } from 'pg';
