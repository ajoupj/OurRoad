import type { Db, Pool } from '@modu/db';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from './platform/config.ts';
import type { RequireDevice } from './platform/device-auth.ts';
import type { RateLimit } from './platform/rate-limit.ts';

export type ServerConfig = Pick<
  AppConfig,
  | 'APP_ENV'
  | 'LOG_LEVEL'
  | 'DEVICE_TOKEN_PEPPER'
  | 'DASHBOARD_ORIGIN'
  | 'TRUST_PROXY'
  | 'CRON_SECRET'
  | 'ADMIN_SESSION_SECRET'
  | 'ADMIN_TOTP_ENC_KEY'
> &
  Partial<
    Pick<
      AppConfig,
      | 'AI_MODEL_BASE_URL'
      | 'CITIZEN_WEB_ORIGINS'
      | 'SEOUL_SUBWAY_API_KEY'
      | 'MODEL_KEY_LANDCOVER'
      | 'MODEL_KEY_BUS'
      | 'MODEL_KEY_SHADE'
      | 'MODEL_KEY_UTCI'
    >
  >;

export interface ServerContext {
  app: FastifyInstance;
  config: ServerConfig;
  pool: Pool;
  db: Db;
  requireDevice: RequireDevice;
  rateLimit: RateLimit;
}
