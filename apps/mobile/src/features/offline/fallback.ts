import * as Network from 'expo-network';
import { ApiError } from '../../api/client.ts';
import { isNetworkDisconnected } from '../../platform/network.ts';

export async function isOffline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return isNetworkDisconnected(state);
  } catch {
    return false;
  }
}

export async function withOfflineFallback<T>(
  online: () => Promise<T>,
  offline: () => T | Promise<T>,
  enabled: boolean,
  signal?: AbortSignal,
): Promise<T> {
  if (!enabled) return online();

  const local = async () => {
    if (signal?.aborted) throw new ApiError(0, 'aborted');
    const result = await offline();
    if (signal?.aborted) throw new ApiError(0, 'aborted');
    return result;
  };

  if (await isOffline()) return local();
  try {
    return await online();
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      (error.slug !== 'network' && error.slug !== 'route-timeout' && error.status < 500)
    ) {
      throw error;
    }
    return local();
  }
}
