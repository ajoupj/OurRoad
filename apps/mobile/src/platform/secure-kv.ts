import * as SecureStore from 'expo-secure-store';
import type { KeyValueStore } from './kv.ts';

export const secureKv: KeyValueStore = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  remove: (key) => SecureStore.deleteItemAsync(key),
};
