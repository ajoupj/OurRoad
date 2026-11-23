import { renderOpenApi } from '@modu/contracts';
import type { ServerContext } from '../context.ts';

export function registerOpenApiRoute({ app, config }: ServerContext): void {
  if (config.APP_ENV === 'production') return;
  const text = renderOpenApi();
  app.get('/v1/openapi.json', async (_req, reply) =>
    reply.type('application/json; charset=utf-8').send(text),
  );
}
