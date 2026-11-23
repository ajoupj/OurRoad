import { createPool } from '@modu/db';
import { PgBoss } from 'pg-boss';
import { ConfigError, parseConfig, type AppConfig } from './platform/config.ts';
import { createDbReadiness } from './platform/readiness.ts';
import { createPlaceProvider } from './places/providers/index.ts';
import { ensureReportQueue } from './reports/boss-queue.ts';
import { reportsDepsFrom } from './reports/wiring.ts';
import { buildServer } from './server.ts';
import { transitDepsFrom } from './transit/routes.ts';
import { envTilesDepsFrom } from './env/wiring.ts';

function loadConfigOrExit(): AppConfig {
  try {
    return parseConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[modu-api] 기동 거부: 설정 오류 — ${err.issues.join('; ')}`);
      process.exit(78);
    }
    throw err;
  }
}

const config = loadConfigOrExit();

const pool = createPool({
  connectionString: config.DATABASE_URL,
  applicationName: 'modu-api',
  max: config.DB_POOL_MAX,
  sslCa: config.DATABASE_SSL_CA,
});
pool.on('error', () => {});

const boss = new PgBoss({
  connectionString: config.DATABASE_URL,
  schema: config.PGBOSS_SCHEMA,
  supervise: false,
  schedule: false,
  application_name: 'modu-api-boss',
});
let bossStarted = false;

const app = buildServer({
  config,
  pool,
  readiness: createDbReadiness(pool, { pgbossSchema: config.PGBOSS_SCHEMA }),
  places: { provider: createPlaceProvider(config.POI_PROVIDER, config) },
  reports: reportsDepsFrom(config, boss, () => bossStarted) ?? undefined,
  transit: transitDepsFrom(config),
  envTiles: envTilesDepsFrom(config, pool),
});
boss.on('error', (err: Error) => app.log.warn({ reason: err.name }, 'pg-boss error'));

let retryTimer: NodeJS.Timeout | undefined;
async function startBoss(): Promise<void> {
  try {
    await boss.start();
    await ensureReportQueue(boss);
    bossStarted = true;
    app.log.info('pg-boss ready');
  } catch {
    app.log.warn('pg-boss start failed; retrying in 5s');
    retryTimer = setTimeout(() => void startBoss(), 5000);
  }
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  if (retryTimer) clearTimeout(retryTimer);
  await app.close();
  if (bossStarted) await boss.stop({ graceful: true, timeout: 5000 }).catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.API_PORT, host: config.API_HOST });
void startBoss();
