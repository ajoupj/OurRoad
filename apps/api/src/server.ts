import cors from '@fastify/cors';
import { createDb, type Pool } from '@modu/db';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import type { ServerConfig, ServerContext } from './context.ts';
import { registerAdminRoutes, type AdminDeps } from './admin/routes.ts';
import { registerEnvRoutes } from './env/routes.ts';
import { registerEnvTileRoute, type EnvTilesDeps } from './env/tiles.ts';
import { registerFacilityRoutes } from './facilities/routes.ts';
import { registerStationRoutes } from './stations/routes.ts';
import { registerMetaRoutes } from './meta/routes.ts';
import { registerCronRoutes } from './platform/cron.ts';
import type { PlaceProvider } from './places/provider.ts';
import { createMockProvider } from './places/providers/mock.ts';
import { registerPlaceRoutes } from './places/routes.ts';
import type { ReportsDeps } from './reports/deps.ts';
import { registerReportRoutes } from './reports/routes.ts';
import { registerRoutingRoutes, type RoutingDeps } from './routing/routes.ts';
import { registerTransitRoutes, type TransitDeps } from './transit/routes.ts';
import { registerAiRoutes } from './ai/routes.ts';
import { createPlaceService } from './places/service.ts';
import { createRequireDevice, registerDeviceAuth } from './platform/device-auth.ts';
import { registerDeviceRoutes } from './platform/devices.ts';
import { registerHealthRoutes } from './platform/health.ts';
import { requestId } from './platform/ids.ts';
import { loggerOptions, type LogSink } from './platform/logging.ts';
import { registerOpenApiRoute } from './platform/openapi.ts';
import { ProblemError, RequestValidationError, sendProblem } from './platform/problem.ts';
import { createRateLimit } from './platform/rate-limit.ts';
import type { ReadinessProbe } from './platform/readiness.ts';
import { useZodSchemas } from './platform/validation.ts';

export type { ServerConfig, ServerContext } from './context.ts';

export interface ServerDeps {
  config: ServerConfig;
  readiness: ReadinessProbe;
  pool: Pool;
  logSink?: LogSink;
  extraRoutes?: (ctx: ServerContext) => void;
  places?: { provider?: PlaceProvider; now?: () => number; cacheTtlMs?: number };
  routing?: RoutingDeps;
  reports?: ReportsDeps;
  admin?: AdminDeps;
  transit?: TransitDeps;
  envTiles?: EnvTilesDeps;
}

const BODY_LIMIT = 64 * 1024;

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { config, readiness, pool } = deps;
  const app = Fastify({
    genReqId: requestId,
    requestIdHeader: false,
    logController: new LogController({ requestIdLogLabel: 'req_id' }),
    trustProxy: config.TRUST_PROXY,
    bodyLimit: BODY_LIMIT,
    logger: loggerOptions(config.LOG_LEVEL, deps.logSink),
  });

  useZodSchemas(app);
  registerDeviceAuth(app);

  const corsOrigins = [
    ...(config.DASHBOARD_ORIGIN ? [config.DASHBOARD_ORIGIN] : []),
    ...(config.CITIZEN_WEB_ORIGINS ?? []),
  ];
  app.register(cors, {
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'If-Match',
      'Idempotency-Key',
      'X-CSRF-Token',
    ],
    exposedHeaders: [
      'X-Request-Id',
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
      'Retry-After',
    ],
    maxAge: 600,
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-request-id', req.id);
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });

  const ctx: ServerContext = {
    app,
    config,
    pool,
    db: createDb(pool),
    requireDevice: createRequireDevice(pool, config.DEVICE_TOKEN_PEPPER),
    rateLimit: createRateLimit(pool, config.DEVICE_TOKEN_PEPPER),
  };

  registerHealthRoutes(app, readiness);
  registerDeviceRoutes(ctx);
  registerMetaRoutes(ctx);
  registerEnvRoutes(ctx);
  registerEnvTileRoute(ctx, deps.envTiles);
  registerOpenApiRoute(ctx);
  registerCronRoutes(ctx);
  registerPlaceRoutes(
    ctx,
    createPlaceService({
      provider: deps.places?.provider ?? createMockProvider(),
      pool,
      now: deps.places?.now,
      cacheTtlMs: deps.places?.cacheTtlMs,
    }),
  );
  registerRoutingRoutes(ctx, deps.routing);
  registerTransitRoutes(ctx, deps.transit);
  registerFacilityRoutes(ctx);
  registerStationRoutes(ctx);
  registerReportRoutes(ctx, deps.reports ?? null);
  registerAdminRoutes(ctx, deps.admin, deps.reports ?? null);
  registerAiRoutes(ctx, {
    modelBaseUrl: config.AI_MODEL_BASE_URL ?? null,
    modelKeys: {
      landcover: config.MODEL_KEY_LANDCOVER,
      bus: config.MODEL_KEY_BUS,
      shade: config.MODEL_KEY_SHADE,
      utci: config.MODEL_KEY_UTCI,
    },
  });
  deps.extraRoutes?.(ctx);

  app.setNotFoundHandler((req, reply) => sendProblem(req, reply, 'not-found'));

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof RequestValidationError) {
      return sendProblem(req, reply, 'validation-failed', { errors: err.issues });
    }
    if (err instanceof ProblemError) {
      return sendProblem(req, reply, err.slug, err.extras);
    }
    const status =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode <= 599
        ? err.statusCode
        : 500;
    if (status >= 500) {
      req.log.error({ err }, 'unhandled error');
      return sendProblem(req, reply, 'internal');
    }
    return sendProblem(req, reply, 'bad-request', { status, detail: err.code });
  });

  return app;
}
