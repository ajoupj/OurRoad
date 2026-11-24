import { NetworkStateType, type NetworkState } from 'expo-network';

export function isNetworkDisconnected(state: NetworkState): boolean {
  // Android can leave a usable network unvalidated. Let HTTPS determine reachability.
  return state.isConnected === false && state.type !== NetworkStateType.UNKNOWN;
}
