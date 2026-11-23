import {
  ClientPolicyResponse,
  ENDPOINTS,
  MetaDataSourcesResponse,
  toClientPolicy,
} from '@modu/contracts';
import { createOpsHandlers } from '../admin/ops.ts';
import type { ServerContext } from '../context.ts';
import { getActivePolicy } from '../platform/policy.ts';
import { ProblemError } from '../platform/problem.ts';

const CACHE = ENDPOINTS.find((e) => e.apiId === 'API-016')!.cache;

export function registerMetaRoutes({ app, pool }: ServerContext): void {
  const ops = createOpsHandlers({ pool, now: () => new Date(), secret: () => undefined });
  app.get(
    '/v1/meta/data-sources',
    { schema: { response: { 200: MetaDataSourcesResponse } } },
    ops.publicSources,
  );

  app.get(
    '/v1/meta/client-policy',
    { schema: { response: { 200: ClientPolicyResponse } } },
    async (req, reply) => {
      const policy = await getActivePolicy(pool, req.log);
      if (!policy) throw new ProblemError('maintenance');
      reply.header('cache-control', CACHE);
      return toClientPolicy(policy.version, policy.values);
    },
  );
}
