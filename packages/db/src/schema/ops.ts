import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { DB_ONLY_VALUES as L, REGISTRY_VALUES as R } from '../enums.ts';
import { bytea, ck, createdAt, id, oneOf, ref, updatedAt } from './columns.ts';
import { adminUser, edgeGroup } from './core.ts';

export const ops = pgSchema('ops');

export const dataSource = ops.table(
  'data_source',
  {
    id: id(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    provider: text('provider').notNull(),
    license: text('license').notNull(),
    url: text('url'),
    refreshPolicy: text('refresh_policy'),
    acceptedForOk: boolean('accepted_for_ok').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('data_source_key_uq').on(t.key),
    ck('data_source_key_ck', `"key" ~ '^[a-z][a-z0-9_]{1,40}$'`),
  ],
);

export const ingestRun = ops.table(
  'ingest_run',
  {
    id: id(),
    dataSourceId: ref('data_source_id')
      .notNull()
      .references(() => dataSource.id, { onDelete: 'restrict' }),
    jobName: text('job_name').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    status: text('status').notNull().default('RUNNING'),
    inputChecksum: text('input_checksum'),
    recordCount: integer('record_count'),
    stats: jsonb('stats').notNull().default({}),
    error: text('error'),
  },
  (t) => [
    oneOf('ingest_run_status_ck', 'status', L.ingest_status),
    ck('ingest_run_record_count_ck', `"record_count" IS NULL OR "record_count" >= 0`),
    uniqueIndex('ingest_run_success_checksum_uq')
      .on(t.dataSourceId, t.inputChecksum)
      .where(sql`status = 'SUCCEEDED'`),
    index('ingest_run_source_started_ix').on(t.dataSourceId, t.startedAt),
  ],
);

export const policyVersion = ops.table(
  'policy_version',
  {
    version: text('version').primaryKey(),
    basedOn: text('based_on').references((): AnyPgColumn => policyVersion.version, {
      onDelete: 'restrict',
    }),
    values: jsonb('values').notNull(),
    reason: text('reason').notNull(),
    createdBy: ref('created_by').references(() => adminUser.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    isActive: boolean('is_active').notNull().default(false),
  },
  (t) => [
    ck('policy_version_version_ck', `"version" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[.][0-9]+$'`),
    ck('policy_version_values_ck', `jsonb_typeof("values") = 'object'`),
    uniqueIndex('policy_version_active_uq')
      .on(t.isActive)
      .where(sql`is_active`),
  ],
);

export const auditLog = ops.table(
  'audit_log',
  {
    id: id(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorId: ref('actor_id').references(() => adminUser.id, { onDelete: 'restrict' }),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    summary: jsonb('summary').notNull().default({}),
    ipHash: bytea('ip_hash'),
    requestId: text('request_id'),
  },
  (t) => [
    oneOf('audit_log_actor_role_ck', 'actor_role', R.admin_role, { nullable: true }),
    index('audit_log_at_brin').using('brin', t.at),
    index('audit_log_target_ix').on(t.targetType, t.targetId),
  ],
);

export const idempotencyKey = ops.table(
  'idempotency_key',
  {
    scope: text('scope').notNull(),
    key: uuid('key').notNull(),
    requestHash: bytea('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'idempotency_key_pk', columns: [t.scope, t.key] }),
    index('idempotency_key_created_at_ix').on(t.createdAt),
  ],
);

export const rateLimitCounter = ops.table(
  'rate_limit_counter',
  {
    bucket: text('bucket').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'rate_limit_counter_pk', columns: [t.bucket, t.windowStart] }),
    ck('rate_limit_counter_count_ck', `"count" >= 0`),
  ],
);

export const blobObject = ops.table(
  'blob_object',
  {
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    body: bytea('body').notNull(),
    contentType: text('content_type').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'blob_object_pk', columns: [t.bucket, t.key] }),
    ck(
      'blob_object_key_ck',
      `"key" ~ '^env/[A-Z]{2,8}/[A-Za-z0-9._-]{1,64}/[0-9]{1,2}/[0-9]{1,7}/[0-9]{1,7}[.]png$'`,
    ),
    ck('blob_object_size_ck', `octet_length("body") <= 1048576`),
  ],
);

export const segmentPassedDaily = ops.table(
  'segment_passed_daily',
  {
    edgeGroupId: ref('edge_group_id')
      .notNull()
      .references(() => edgeGroup.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [
    primaryKey({ name: 'segment_passed_daily_pk', columns: [t.edgeGroupId, t.day] }),
    ck('segment_passed_daily_count_ck', `"count" > 0`),
  ],
);

export const transitArrivalCache = ops.table(
  'transit_arrival_cache',
  {
    stationId: text('station_id').notNull(),
    routeId: text('route_id').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    payload: jsonb('payload'),
    history: jsonb('history').notNull().default([]),
    failCount: integer('fail_count').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'transit_arrival_cache_pk', columns: [t.stationId, t.routeId] }),
    ck('transit_arrival_cache_fail_count_ck', `"fail_count" >= 0`),
  ],
);

export const aiModel = ops.table(
  'ai_model',
  {
    modelId: text('model_id').primaryKey(),
    task: text('task').notNull(),
    version: text('version').notNull(),
    catalogStatus: text('catalog_status').notNull(),
    operatorPaused: boolean('operator_paused').notNull().default(false),
    sha256: text('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    minConfidence: real('min_confidence'),
    license: text('license').notNull(),
    scope: text('scope').notNull(),
    inactiveReason: text('inactive_reason'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  () => [
    ck('ai_model_status_ck', `"catalog_status" IN ('ACTIVE','DISABLED')`),
    ck('ai_model_task_ck', `"task" IN ('detection','recognition','segmentation')`),
    ck('ai_model_sha256_ck', `"sha256" ~ '^[0-9a-f]{64}$'`),
    ck('ai_model_bytes_ck', `"bytes" > 0`),
    ck(
      'ai_model_min_conf_ck',
      `"min_confidence" IS NULL OR ("min_confidence" >= 0 AND "min_confidence" <= 1)`,
    ),
  ],
);

export const transitCallDaily = ops.table(
  'transit_call_daily',
  {
    day: date('day').primaryKey(),
    calls: integer('calls').notNull().default(0),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
  },
  () => [ck('transit_call_daily_calls_ck', `"calls" >= 0`)],
);
