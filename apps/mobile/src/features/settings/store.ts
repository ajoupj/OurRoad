import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS, type KeyValueStore } from '../../platform/storage.ts';
import { defaultSettings, DeviceSettings, expireToday, localDay } from './schema.ts';

export interface SettingsState {
  status: 'loading' | 'ready';
  settings: DeviceSettings | null;
  autoVoiced: boolean;
}

export function createSettingsStore(
  kv: KeyValueStore,
  now: () => string = () => new Date().toISOString(),
  day: () => string = () => localDay(new Date()),
) {
  let state: SettingsState = { status: 'loading', settings: null, autoVoiced: false };
  let savedSettings: DeviceSettings | null = null;
  let pendingSaves = Promise.resolve();
  let pendingReset: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const set = (next: SettingsState) => {
    state = next;
    for (const l of listeners) l();
  };

  async function hydrate(): Promise<void> {
    set({ status: 'loading', settings: null, autoVoiced: false });
    for (const key of STORAGE_KEYS.legacy) {
      if (await kv.get(key)) await kv.remove(key);
    }
    const raw = await kv.get(STORAGE_KEYS.settings);
    let settings: DeviceSettings | null = null;
    if (raw) {
      try {
        const parsed = DeviceSettings.safeParse(JSON.parse(raw));
        if (parsed.success) settings = parsed.data;
      } catch {
        settings = null;
      }
      if (!settings) await kv.remove(STORAGE_KEYS.settings);
    }
    if (settings) {
      const fresh = expireToday(settings, day());
      if (fresh !== settings) {
        settings = DeviceSettings.parse({ ...fresh, updated_at: now() });
        await kv.set(STORAGE_KEYS.settings, JSON.stringify(settings));
      }
    }
    savedSettings = settings;
    set({ status: 'ready', settings, autoVoiced: false });
  }

  async function expireTodayNow(): Promise<void> {
    if (!state.settings) return;
    const fresh = expireToday(state.settings, day());
    if (fresh !== state.settings) await persist(fresh);
  }

  function ensureDraft(screenReaderOn: boolean): boolean {
    if (state.settings) return false;
    set({ ...state, settings: defaultSettings(screenReaderOn, now()), autoVoiced: screenReaderOn });
    return true;
  }

  function update(mutate: (s: DeviceSettings) => DeviceSettings): DeviceSettings {
    const base = state.settings ?? defaultSettings(false, now());
    const next = DeviceSettings.parse({ ...mutate(base), updated_at: now() });
    set({ ...state, settings: next });
    return next;
  }

  async function persist(next: DeviceSettings | null = state.settings): Promise<void> {
    if (pendingReset) return pendingReset;
    if (!next) return;
    const beforeSave = state.settings;
    const valid = DeviceSettings.parse({ ...next, updated_at: now() });
    const save = pendingSaves.then(async () => {
      await kv.set(STORAGE_KEYS.settings, JSON.stringify(valid));
      savedSettings = valid;
      // Slow storage writes can finish after a newer setting is already visible.
      if (pendingSaves === settled && state.settings === beforeSave) {
        set({ ...state, settings: valid });
      }
    });
    const settled = save.catch(() => undefined);
    pendingSaves = settled;
    return save;
  }

  function reset(): Promise<void> {
    if (pendingReset) return pendingReset;
    pendingReset = pendingSaves
      .then(async () => {
        await kv.remove(STORAGE_KEYS.settings);
        savedSettings = null;
        set({ status: 'ready', settings: null, autoVoiced: false });
      })
      .finally(() => {
        pendingReset = undefined;
      });
    return pendingReset;
  }

  return {
    getState: () => state,
    getSavedSettings: () => savedSettings,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrate,
    expireTodayNow,
    ensureDraft,
    update,
    persist,
    reset,
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;

export function useSettingsState(store: SettingsStore): SettingsState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
