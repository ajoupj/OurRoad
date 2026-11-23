import type { KeyValueStore } from './kv.ts';

const PREFIX = 'modu.';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export const secureKv: KeyValueStore = {
  async get(key) {
    try {
      return storage()?.getItem(PREFIX + key) ?? null;
    } catch {
      return null;
    }
  },
  async set(key, value) {
    const s = storage();
    if (!s) throw new Error('STORAGE_UNAVAILABLE');
    s.setItem(PREFIX + key, value);
  },
  async remove(key) {
    try {
      storage()?.removeItem(PREFIX + key);
    } catch {
      /* 무시 */
    }
  },
};
