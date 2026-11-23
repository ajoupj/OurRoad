import { ROUTE_PASSED_MAX } from '@modu/contracts';
import { api, ApiError, type ApiClient } from '../../api/client.ts';

export type PassedResult = 'sent' | 'limit' | 'failed';

export async function sendPassed(
  ids: readonly string[],
  client: ApiClient = api,
): Promise<PassedResult> {
  if (ids.length === 0) return 'failed';
  try {
    await client.postNoContent('/v1/routes/passed', {
      edge_group_ids: ids.slice(0, ROUTE_PASSED_MAX),
    });
    return 'sent';
  } catch (e) {
    return e instanceof ApiError && e.status === 429 ? 'limit' : 'failed';
  }
}
