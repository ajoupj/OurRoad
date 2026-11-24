import type { FailKind } from './stability.ts';

export const PUBLIC_DATA_API_BASE_URL = 'https://apis.data.go.kr';
export const GBIS_API_BASE_URL = `${PUBLIC_DATA_API_BASE_URL}/6410000`;

export class ArrivalFetchError extends Error {
  readonly kind: FailKind;

  constructor(kind: FailKind) {
    super(`gbis arrivals ${kind}`);
    this.name = 'ArrivalFetchError';
    this.kind = kind;
  }
}

type DataPortalProvider = 'gbis' | 'tago';

export function normalizeServiceKey(key: string): string {
  if (!key.includes('%')) return key;
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

export function dataPortalUrl(
  endpoint: string,
  serviceKey: string,
  query: Record<string, string>,
): string {
  return `${endpoint}?${new URLSearchParams({ serviceKey, ...query })}`;
}

export function gatewayError(code: string, provider: DataPortalProvider): ArrivalFetchError {
  if (code === '22' || (provider === 'tago' && code === '23'))
    return new ArrivalFetchError('quota');
  if (['20', '30', '31', '32'].includes(code)) return new ArrivalFetchError('key');
  return new ArrivalFetchError('http');
}

export function parseDataPortalJson(
  response: Pick<Response, 'ok' | 'status'>,
  body: string,
  provider: DataPortalProvider,
): unknown {
  // The gateway can return XML error details even when JSON is requested.
  const reason = /returnReasonCode"?\s*[:>]\s*"?(\d+)/.exec(body)?.[1];
  if (reason) throw gatewayError(reason, provider);
  if (response.status === 429) throw new ArrivalFetchError('quota');
  if (provider === 'tago' && (response.status === 401 || response.status === 403))
    throw new ArrivalFetchError('key');
  if (!response.ok) throw new ArrivalFetchError('http');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new ArrivalFetchError('parse');
  }
}

export async function withProviderTimeout<T>(
  milliseconds: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (typeof AbortSignal.timeout === 'function') return run(AbortSignal.timeout(milliseconds));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    return await run(controller.signal);
  } catch (cause) {
    if (!controller.signal.aborted) throw cause;
    const error = new Error('Transit provider request timed out', { cause });
    error.name = 'TimeoutError';
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
