import type { FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';

export interface LogSink {
  write(line: string): unknown;
}

export function loggerOptions(level: string, stream?: LogSink): FastifyServerOptions['logger'] {
  const options = {
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'headers.authorization',
        'headers.cookie',
        'authorization',
        'cookie',
        'device_token',
        '*.device_token',
        'token',
        '*.token',
        'serviceKey',
        '*.serviceKey',
        'GBIS_SERVICE_KEY',
        '*.GBIS_SERVICE_KEY',
        'TAGO_SERVICE_KEY',
        '*.TAGO_SERVICE_KEY',
        'SEOUL_SUBWAY_API_KEY',
        '*.SEOUL_SUBWAY_API_KEY',
        'key_b64',
        '*.key_b64',
        'MODEL_KEY_LANDCOVER',
        'MODEL_KEY_BUS',
        'MODEL_KEY_SHADE',
        'MODEL_KEY_UTCI',
        '*.MODEL_KEY_LANDCOVER',
        '*.MODEL_KEY_BUS',
        '*.MODEL_KEY_SHADE',
        '*.MODEL_KEY_UTCI',
        'appKey',
        '*.appKey',
        'TMAP_APP_KEY',
        '*.TMAP_APP_KEY',
        'KAKAO_REST_API_KEY',
        '*.KAKAO_REST_API_KEY',
        'KAKAO_ADMIN_KEY',
        '*.KAKAO_ADMIN_KEY',
      ],
      censor: '[REDACTED]',
    },
    serializers: {
      req: (req: FastifyRequest) => ({
        method: req.method,
        route: req.routeOptions?.url ?? null,
      }),
      res: (reply: FastifyReply) => ({ statusCode: reply.statusCode }),
      err: (err: Error & { code?: unknown }) => ({
        type: err.name,
        message: err.message,
        code: typeof err.code === 'string' ? err.code : undefined,
        stack: err.stack ?? '',
      }),
    },
  };
  return (stream ? { ...options, stream } : options) as FastifyServerOptions['logger'];
}

export const truncateCoord = (v: number): number => Math.trunc(v * 1000) / 1000;

export const diagnosticPoint = (p: { lat: number; lng: number }) => ({
  lat: truncateCoord(p.lat),
  lng: truncateCoord(p.lng),
});
