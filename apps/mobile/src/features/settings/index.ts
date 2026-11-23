import type { ConstraintKey, FacilityInterest, PreferenceKey, RouteLevel } from '@modu/contracts';
import { useMemo } from 'react';
import { secureStore } from '../../platform/storage.ts';
import {
  defaultSettings,
  easyRouteOptions,
  localDay,
  routeLevelOf,
  type DeviceSettings,
} from './schema.ts';
import { createSettingsStore, useSettingsState } from './store.ts';

export * from './schema.ts';
export { DisplayForm } from './DisplayForm.tsx';
export { createSettingsStore, type SettingsState, type SettingsStore } from './store.ts';

export const settingsStore = createSettingsStore(secureStore);

export const useSettings = () => useSettingsState(settingsStore);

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

export const facilityInterests = (settings: DeviceSettings): FacilityInterest[] => [
  ...settings.facility_interests,
];
