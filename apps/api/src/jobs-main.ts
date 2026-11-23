import { createPool } from '@modu/db';
import { PgBoss } from 'pg-boss';
import { ConfigError, parseConfig, type AppConfig } from './platform/config.ts';
import {
  ensureReportQueue,
  REPORT_CLASSIFY_RETRY_LIMIT,
  createBossReportQueue,
} from './reports/boss-queue.ts';
import { handleReportClassify } from './reports/classify-job.ts';
import { REPORT_CLASSIFY_QUEUE } from './reports/deps.ts';
import { classifyDepsFrom } from './reports/wiring.ts';

function loadConfigOrExit(): AppConfig {
  try {
    return parseConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[modu-jobs] 기동 거부: 설정 오류 — ${err.issues.join('; ')}`);
      process.exit(78);
    }
    throw err;
  }
}

const config = loadConfigOrExit();
const pool = createPool({
  connectionString: config.DATABASE_URL,
  applicationName: 'modu-jobs',
  max: 4,
  sslCa: config.DATABASE_SSL_CA,
});
pool.on('error', () => undefined);

const deps = classifyDepsFrom(config, pool);
if (!deps) {
  console.error('[modu-jobs] 기동 거부: 객체 저장소 설정(OBJECT_STORE_*)이 없습니다');
  process.exit(78);
}
const log = (event: string, fields: Record<string, unknown> = {}) =>
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), event, ...fields })}\n`);
deps.log = log;

const boss = new PgBoss({
  connectionString: config.DATABASE_URL,
  schema: config.PGBOSS_SCHEMA,
  application_name: 'modu-jobs-boss',
});
boss.on('error', (err: Error) => log('pg_boss_error', { reason: err.name }));
await boss.start();
await ensureReportQueue(boss);

await boss.work<{ report_id: string }>(
  REPORT_CLASSIFY_QUEUE,
  { batchSize: 1, includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const result = await handleReportClassify(deps, job.data, {
      retryCount: job.retryCount,
      retryLimit: (job as { retryLimit?: number }).retryLimit ?? REPORT_CLASSIFY_RETRY_LIMIT,
    });
    log('report_classify_done', { result });
  },
);

const queue = createBossReportQueue(boss);
const sweep = setInterval(() => {
  void (async () => {
    const { rows } = await pool.query<{ public_id: string }>(
      `select r.public_id from core.report r join core.report_photo p on p.report_id = r.id
       where r.ai_status = 'PENDING' and r.deleted_at is null and p.blur_status = 'PENDING'
         and r.created_at < now() - interval '10 minutes'
         and not exists (select 1 from ${config.PGBOSS_SCHEMA}.job j
                         where j.name = $1 and j.data->>'report_id' = r.public_id and j.state in ('created','retry','active'))
       limit 50`,
      [REPORT_CLASSIFY_QUEUE],
    );
    for (const r of rows)
      await queue.enqueue(r.public_id, { executeSql: (t, v) => pool.query(t, v as unknown[]) });
    if (rows.length) log('report_sweep_requeued', { count: rows.length });
  })().catch((err: Error) => log('report_sweep_failed', { reason: err.name }));
}, 10 * 60_000);

async function shutdown(): Promise<void> {
  clearInterval(sweep);
  await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
log('jobs_ready', {
  queue: REPORT_CLASSIFY_QUEUE,
  detector: deps.detector.name,
  classifier: deps.classifier.name,
});
