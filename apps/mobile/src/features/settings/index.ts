import type { ConstraintKey, PreferenceKey, RouteLevel } from '@modu/contracts';
import { useMemo } from 'react';
import { secureStore } from '../../platform/storage.ts';
import {
  defaultSettings,
  easyRouteOptions,
  localDay,
  routeLevelOf,
  wheelchairMode,
  type DeviceSettings,
} from './schema.ts';
import { createSettingsStore, useSettingsState } from './store.ts';

export * from './schema.ts';
export { DisplayForm } from './DisplayForm.tsx';
export { createSettingsStore, type SettingsState, type SettingsStore } from './store.ts';

export const settingsStore = createSettingsStore(secureStore);

export const useSettings = () => useSettingsState(settingsStore);

export async function setBusLowFloorPreference(enabled: boolean): Promise<void> {
  const { settings, status } = settingsStore.getState();
  if (
    status !== 'ready' ||
    wheelchairMode(settings) ||
    Boolean(settings?.low_floor_only) === enabled
  )
    return;

  const next = settingsStore.update((current) => ({ ...current, low_floor_only: enabled }));
  try {
    await settingsStore.persist(next);
  } catch (error) {
    if (settingsStore.getState().settings === next) {
      const saved = settingsStore.getSavedSettings();
      settingsStore.update((current) => ({ ...current, low_floor_only: saved?.low_floor_only }));
    }
    throw error;
  }
}

export async function setBusAutoReadPreference(enabled: boolean): Promise<void> {
  const { settings, status } = settingsStore.getState();
  if (status !== 'ready' || settings?.bus_auto_read === enabled) return;

  const next = settingsStore.update((current) => ({ ...current, bus_auto_read: enabled }));
  try {
    await settingsStore.persist(next);
  } catch (error) {
    if (settingsStore.getState().settings === next) {
      const saved = settingsStore.getSavedSettings();
      settingsStore.update((current) => ({ ...current, bus_auto_read: saved?.bus_auto_read }));
    }
    throw error;
  }
}

export function useRoutingSettings(): DeviceSettings | null {
  const { status, settings } = useSettings();
  return useMemo(
    () =>
      status === 'ready' ? (settings ?? defaultSettings(false, new Date().toISOString())) : null,
    [status, settings],
  );
}

export function routeRequestOptions(
  settings: DeviceSettings,
  screenReaderOn: boolean,
  day: string = localDay(new Date()),
): {
  constraints: ConstraintKey[];
  preferences: PreferenceKey[];
  voice_guidance: boolean;
  min_width_m?: number;
  pace?: 'TIRED';
  level: RouteLevel;
} {
  return {
    constraints: [...settings.constraints],
    ...easyRouteOptions(settings, day),
    voice_guidance: settings.accessibility.voice || screenReaderOn,
    level: routeLevelOf(settings),
  };
}
