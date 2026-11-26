import { t } from '@modu/copy';
import { router, usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { DeviceSettings } from '../settings/schema.ts';
import { settingsStore, useSettings } from '../settings/index.ts';

export function useStepValue<T>(
  edit: boolean,
  read: (s: DeviceSettings) => T,
  write: (s: DeviceSettings, v: T) => DeviceSettings,
) {
  const { settings } = useSettings();
  const [local, setLocal] = useState<T | null>(() => (edit && settings ? read(settings) : null));
  const value: T | null = edit ? local : settings ? read(settings) : null;
  const latest = useRef<T | null>(local);
  const isDirtyNow = () => {
    const current = settingsStore.getState().settings;
    return (
      edit &&
      latest.current !== null &&
      current !== null &&
      JSON.stringify(latest.current) !== JSON.stringify(read(current))
    );
  };
  const dirty =
    edit &&
    local !== null &&
    settings !== null &&
    JSON.stringify(local) !== JSON.stringify(read(settings));

  const set = (v: T) => {
    if (edit) {
      latest.current = v;
      setLocal(v);
    } else {
      settingsStore.update((s) => write(s, v));
    }
  };

  const commit = async (extra?: (s: DeviceSettings) => DeviceSettings) => {
    const current = settingsStore.getState().settings;
    const next =
      edit && current && latest.current !== null ? write(current, latest.current) : current;
    await settingsStore.persist(next && extra ? extra(next) : next);
  };

  const confirmExit = (exit: () => void) => {
    if (!isDirtyNow()) {
      exit();
      return;
    }
    Alert.alert(t('settings.unsaved.title'), undefined, [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('settings.unsaved.dont_save'),
        style: 'destructive',
        onPress: () => {
          const current = settingsStore.getState().settings;
          if (current) set(read(current));
          exit();
        },
      },
      {
        text: t('settings.save'),
        onPress: () => {
          void commit().then(exit, () => Alert.alert(t('onb.save_failed')));
        },
      },
    ]);
  };

  const disablePrevention = usePreventRemove(dirty, ({ repeat }) => confirmExit(repeat));
  const closeEdit = () => {
    disablePrevention();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/settings');
  };

  const requestCloseEdit = () => confirmExit(closeEdit);
  const requestLeave = (go: () => void) =>
    confirmExit(() => {
      disablePrevention();
      go();
    });
  return {
    settings,
    value,
    set,
    commit,
    closeEdit,
    requestCloseEdit,
    requestLeave,
    onboardingDone: settings?.onboarding_done === true,
  };
}
