import type { IncomingMessage, ServerResponse } from 'node:http';
import { PROBLEMS, problemType } from '@modu/contracts';
import { createPool } from '@modu/db';
import type { FastifyInstance } from 'fastify';
import { ConfigError, parseConfig } from './platform/config.ts';
import { createDbReadiness } from './platform/readiness.ts';
import { createPlaceProvider } from './places/providers/index.ts';
import { buildServer } from './server.ts';
import { transitDepsFrom } from './transit/routes.ts';
import { envTilesDepsFrom } from './env/wiring.ts';
import { demoDiscardReportsDeps } from './reports/demo-discard.ts';

type Booted =
  { ok: true; app: FastifyInstance; ready: PromiseLike<unknown> } | { ok: false; issues: string[] };

function boot(): Booted {
  let config;
  try {
    config = parseConfig();
  } catch (err) {
    if (err instanceof ConfigError) return { ok: false, issues: [...err.issues] };
    throw err;
  }
  const pool = createPool({
    connectionString: config.DATABASE_URL,
    applicationName: 'modu-api-vercel',
    max: config.DB_POOL_MAX,
    sslCa: config.DATABASE_SSL_CA,
  });
  pool.on('error', () => {});
  const app = buildServer({
    config,
    pool,
    readiness: createDbReadiness(pool, { pgbossSchema: config.PGBOSS_SCHEMA }),
    places: { provider: createPlaceProvider(config.POI_PROVIDER, config) },
    transit: transitDepsFrom(config),
    envTiles: envTilesDepsFrom(config, pool),
    reports: config.REPORTS_MODE === 'demo-discard' ? demoDiscardReportsDeps() : undefined,
  });
  return { ok: true, app, ready: app.ready() };
}

const booted = boot();
if (!booted.ok) {
  console.error(`[modu-api] 설정 오류 — ${booted.issues.join('; ')}`);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!booted.ok) {
    res.statusCode = 503;
    res.setHeader('content-type', 'application/problem+json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(
      JSON.stringify({
        type: problemType('maintenance'),
        title: PROBLEMS.maintenance.title,
        status: 503,
        title_key: PROBLEMS.maintenance.title_key,
      }),
    );
    return;
  }
  await booted.ready;
  booted.app.server.emit('request', req, res);
}
