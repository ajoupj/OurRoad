import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KeyValueStore } from './kv.ts';
import { secureKv } from './secure-kv.ts';

export type { KeyValueStore } from './kv.ts';

export const secureStore: KeyValueStore = secureKv;

export const STORAGE_KEYS = {
  settings: 'settings.v2',
  deviceToken: 'device.token',
  favoritesIndex: 'fav.index',
  reportsSeen: 'report.seen.v1',
  legacy: ['profile.v1', 'settings.v1'],
} as const;

const INSTALL_MARKER = 'install.marker.v1';

function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export async function wipeDeviceData(store: KeyValueStore = secureStore): Promise<void> {
  const favIds = parseIds(await store.get(STORAGE_KEYS.favoritesIndex).catch(() => null));
  const keys = [
    STORAGE_KEYS.settings,
    STORAGE_KEYS.deviceToken,
    STORAGE_KEYS.favoritesIndex,
    STORAGE_KEYS.reportsSeen,
    ...STORAGE_KEYS.legacy,
    ...favIds.map((id) => `fav.${id}`),
  ];
  for (const key of keys) await store.remove(key);
}

export async function ensureFreshInstall(store: KeyValueStore = secureStore): Promise<boolean> {
  if (await AsyncStorage.getItem(INSTALL_MARKER)) return false;
  await wipeDeviceData(store);
  await AsyncStorage.setItem(INSTALL_MARKER, '1');
  return true;
}
