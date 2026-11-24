import { ClientPolicyResponse } from '@modu/contracts';
import { DEFAULT_NAV_POLICY, navPolicyFrom, type NavPolicy } from '@modu/nav-core';
import { apiBaseUrl } from '../../api/client.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { isOffline } from '../offline/fallback.ts';

const TTL_MS = 10 * 60_000;
let cached: { at: number; version: string; policy: NavPolicy } | null = null;

export async function loadNavPolicy(
  timeoutMs = 3_000,
  now: () => number = Date.now,
): Promise<{ policy: NavPolicy; version: string | null }> {
  if (cached && now() - cached.at < TTL_MS)
    return { policy: cached.policy, version: cached.version };
  if (usesDirectNativeApi || (await isOffline()))
    return { policy: DEFAULT_NAV_POLICY, version: null };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiBaseUrl()}/v1/meta/client-policy`, {
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return { policy: DEFAULT_NAV_POLICY, version: null };
    const parsed = ClientPolicyResponse.safeParse(await res.json());
    if (!parsed.success) return { policy: DEFAULT_NAV_POLICY, version: null };
    const policy = navPolicyFrom(parsed.data);
    cached = { at: now(), version: parsed.data.policy_version, policy };
    return { policy, version: parsed.data.policy_version };
  } catch {
    return { policy: DEFAULT_NAV_POLICY, version: null };
  } finally {
    clearTimeout(timer);
  }
}

export function resetNavPolicyCache(): void {
  cached = null;
}
