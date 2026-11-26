import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

function getForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

function subscribeForeground(listener: () => void): () => void {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}

export function useAppForeground(): boolean {
  return useSyncExternalStore(subscribeForeground, getForeground, getForeground);
}
