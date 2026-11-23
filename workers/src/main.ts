import { createPool } from '@modu/db';
import { PgBoss } from 'pg-boss';
import { createReferenceClient } from './gbis/reference-client.ts';
import { syncGbisReference } from './gbis/reference-sync.ts';
import {
  GBIS_SYNC_DLQ,
  GBIS_SYNC_QUEUE,
  ensureGbisQueues,
  scheduleGbisSync,
} from './gbis/queue.ts';

const log = (event: string, fields: Record<string, unknown> = {}) =>
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), event, ...fields })}\n`);

const env = process.env;
if (!env.DATABASE_URL) {
  log('workers_config_error', { missing: 'DATABASE_URL' });
  process.exit(78);
}
const regions = (env.GBIS_SYNC_REGIONS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const live = env.TRANSIT_PROVIDER === 'gbis';
if (live && !env.GBIS_SERVICE_KEY) {
  log('workers_config_error', { missing: 'GBIS_SERVICE_KEY' });
  process.exit(78);
}
const source = live
  ? createReferenceClient({
      baseUrl: env.GBIS_API_BASE_URL ?? 'https://apis.data.go.kr/6410000',
      serviceKey: env.GBIS_SERVICE_KEY,
    })
  : createReferenceClient({ baseUrl: env.GBIS_BASE_URL ?? 'http://127.0.0.1:8091' });
log('gbis_source', { mode: source.mode });

const pool = createPool({
  connectionString: env.DATABASE_URL,
  applicationName: 'modu-workers',
  max: 4,
});
pool.on('error', () => undefined);
const boss = new PgBoss({
  connectionString: env.DATABASE_URL,
  schema: env.PGBOSS_SCHEMA ?? 'pgboss',
});
boss.on('error', (err: Error) => log('pg_boss_error', { reason: err.name }));
await boss.start();
await ensureGbisQueues(boss);
if (regions.length > 0) await scheduleGbisSync(boss, regions);
else log('gbis_sync_unscheduled', { reason: 'GBIS_SYNC_REGIONS empty' });

await boss.work<{ regions?: string[] }>(GBIS_SYNC_QUEUE, { batchSize: 1 }, async ([job]) => {
  if (!job) return;
  for (const regionCode of job.data.regions ?? regions) {
    const r = await syncGbisReference(pool, source, { regionCode });
    log('gbis_sync_done', { region: regionCode, status: r.status, ingest_run: r.ingestRunId });
  }
});
await boss.work(GBIS_SYNC_DLQ, { batchSize: 1 }, async ([job]) => {
  if (!job) return;
  log('ops_alert', { job: GBIS_SYNC_QUEUE, reason: 'retries_exhausted' });
});

async function shutdown(): Promise<void> {
  await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
log('workers_ready', {
  queues: [GBIS_SYNC_QUEUE, GBIS_SYNC_DLQ],
  gbis_mode: source.mode,
  regions: regions.length,
});
