import { AiModelKeyParams, AiModelKeyResponse, AiModelsResponse } from '@modu/contracts';
import type { ServerContext } from '../context.ts';
import { ProblemError } from '../platform/problem.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { engineInfo, listUsableModels, modelKey, usableRoles, type ModelKeys } from './registry.ts';

export function registerAiRoutes(
  ctx: ServerContext,
  deps: { modelBaseUrl?: string | null; modelKeys?: ModelKeys } = {},
): void {
  const { app, pool, requireDevice, rateLimit } = ctx;
  app.get(
    '/v1/ai/models',
    {
      schema: { response: { 200: AiModelsResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-120'])],
    },
    async () => {
      const models = await listUsableModels(pool, deps.modelBaseUrl ?? null);
      return { engine: engineInfo(deps.modelBaseUrl ?? null), models, roles: usableRoles(models) };
    },
  );

  app.post(
    '/v1/ai/models/:modelId/key',
    {
      schema: { params: AiModelKeyParams, response: { 200: AiModelKeyResponse } },
      onRequest: [requireDevice, rateLimit(LIMITS['API-123'])],
    },
    async (req, reply) => {
      const { modelId } = req.params as AiModelKeyParams;
      const r = await modelKey(pool, modelId, deps.modelKeys ?? {});
      if (r.kind === 'not-found') throw new ProblemError('not-found');
      if (r.kind === 'not-ready') throw new ProblemError('not-ready');
      reply.header('cache-control', 'no-store');
      req.log.info({ event: 'ai_model_key', model_id: modelId }, 'model key issued');
      return { model_id: modelId, key_b64: r.key };
    },
  );
}
