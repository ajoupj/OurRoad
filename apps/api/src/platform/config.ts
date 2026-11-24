import { z } from 'zod';

const ModelKey = z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'must be a base64 32-byte key');

const Env = z.object({
  APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(8000),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_URL: z
    .string({ error: 'required' })
    .min(1, 'required')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres:// URL'),
  PGBOSS_SCHEMA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]*$/, 'must be a lowercase SQL identifier')
    .default('pgboss'),
  DEVICE_TOKEN_PEPPER: z.string({ error: 'required' }).min(32, 'must be at least 32 characters'),
  DASHBOARD_ORIGIN: z
    .string()
    .regex(/^https?:\/\/[^/\s]+$/, 'must be an origin like https://dashboard.example')
    .optional(),
  CITIZEN_WEB_ORIGINS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^https?:\/\/[^/\s*]+$/, 'each must be an exact origin'))),
  DATABASE_SSL_CA: z.string().min(1).optional(),
  POI_PROVIDER: z.enum(['mock', 'kakao', 'tmap']).default('mock'),
  KAKAO_REST_API_KEY: z.string().min(1).optional(),
  TMAP_APP_KEY: z.string().min(1).optional(),
  TRANSIT_PROVIDER: z.enum(['mock', 'gbis']).default('mock'),
  TRANSIT_JOURNEY_PROVIDER: z.enum(['off', 'kakao']).default('off'),
  GBIS_BASE_URL: z.url().optional(),
  GBIS_API_BASE_URL: z.url().default('https://apis.data.go.kr/6410000'),
  GBIS_SERVICE_KEY: z.string().min(1).optional(),
  TAGO_SERVICE_KEY: z.string().trim().min(1).optional(),
  SEOUL_SUBWAY_API_KEY: z.string().trim().min(1).optional(),
  TRANSIT_CACHE_TTL_S: z.coerce.number().int().min(1).max(600).default(10),
  TRANSIT_POLL_AFTER_S: z.coerce.number().int().min(5).max(600).default(15),
  TRANSIT_POLL_AFTER_SLOW_S: z.coerce.number().int().min(5).max(600).default(30),
  GBIS_DAILY_LIMIT: z.coerce.number().int().min(1).default(1000),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  OBJECT_STORE_ENDPOINT: z.url().optional(),
  OBJECT_STORE_ACCESS_KEY: z.string().min(1).optional(),
  OBJECT_STORE_SECRET_KEY: z.string().min(1).optional(),
  OBJECT_STORE_BUCKET_REPORTS: z.string().min(3).default('modu-reports'),
  OBJECT_STORE_BUCKET_QUARANTINE: z.string().min(3).default('modu-quarantine'),
  OBJECT_STORE_BUCKET_ENV_TILES: z.string().min(3).default('modu-env-tiles'),
  ENV_TILE_STORE: z.enum(['s3', 'pg']).default('s3'),
  REPORTS_MODE: z.enum(['queue', 'demo-discard']).default('queue'),
  OBJECT_STORE_SSE: z.enum(['on', 'off']).default('on'),
  REPORT_CLASSIFIER: z.enum(['rules', 'anthropic']).default('rules'),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  AI_CLASSIFIER_MODEL: z.string().min(1).default('claude-opus-5-5'),
  AI_CLASSIFIER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  AI_DAILY_CALL_LIMIT: z.coerce.number().int().min(0).default(1000),
  AI_MODEL_BASE_URL: z.url().optional(),
  MODEL_KEY_LANDCOVER: ModelKey.optional(),
  MODEL_KEY_BUS: ModelKey.optional(),
  MODEL_KEY_SHADE: ModelKey.optional(),
  MODEL_KEY_UTCI: ModelKey.optional(),
  ADMIN_SESSION_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
  ADMIN_TOTP_ENC_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be base64 of 32 bytes')
    .optional(),
  CRON_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v): boolean | string[] => {
      if (!v) return false;
      if (v.trim() === '*') return true;
      return v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }),
});

export type AppConfig = Readonly<z.infer<typeof Env>>;

export class ConfigError extends Error {
  readonly issues: readonly string[];
  constructor(issues: string[]) {
    super(`Invalid server configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export function parseConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  const parsed = Env.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  if (
    parsed.data.OBJECT_STORE_SSE === 'off' &&
    parsed.data.APP_ENV !== 'local' &&
    parsed.data.APP_ENV !== 'test'
  ) {
    throw new ConfigError(['OBJECT_STORE_SSE: off is allowed only when APP_ENV is local or test']);
  }
  if (parsed.data.POI_PROVIDER === 'kakao' && !parsed.data.KAKAO_REST_API_KEY) {
    throw new ConfigError(['KAKAO_REST_API_KEY: required when POI_PROVIDER is kakao']);
  }
  if (parsed.data.POI_PROVIDER === 'tmap' && !parsed.data.TMAP_APP_KEY) {
    throw new ConfigError(['TMAP_APP_KEY: required when POI_PROVIDER is tmap']);
  }
  if (parsed.data.TRANSIT_PROVIDER === 'gbis' && !parsed.data.GBIS_SERVICE_KEY) {
    throw new ConfigError(['GBIS_SERVICE_KEY: required when TRANSIT_PROVIDER is gbis']);
  }
  return Object.freeze(parsed.data);
}
