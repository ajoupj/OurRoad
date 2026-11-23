import { DEFAULT_CLIENT_POLICY, type WalkRouteResponse } from '@modu/contracts';
import { useRouteSession } from '../routes/session.ts';

export function envRankingFrom(res: WalkRouteResponse | null): boolean | null {
  const env = res?.routes.find((r) => r.environment)?.environment;
  return env ? env.ranking_applied : null;
}

export function useEnvRanking(): boolean {
  const { response } = useRouteSession();
  return envRankingFrom(response) ?? DEFAULT_CLIENT_POLICY.flags.env_ranking_enabled;
}
