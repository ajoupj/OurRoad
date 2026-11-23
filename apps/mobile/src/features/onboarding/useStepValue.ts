import { t } from '@modu/copy';
import { useNavigation, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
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
  useEffect(() => {
    latest.current = local;
  }, [local]);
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
    if (edit) setLocal(v);
    else settingsStore.update((s) => write(s, v));
  };

  const commit = async (extra?: (s: DeviceSettings) => DeviceSettings) => {
    const base =
      edit && local !== null ? (s: DeviceSettings) => write(s, local) : (s: DeviceSettings) => s;
    const next = settingsStore.update((s) => (extra ? extra(base(s)) : base(s)));
    await settingsStore.persist(next);
    if (edit) {
      latest.current = read(next);
      setLocal(latest.current);
    }
  };

  const navigation = useNavigation();
  usePreventRemove(dirty, ({ data }) => {
    if (!isDirtyNow()) {
      navigation.dispatch(data.action);
      return;
    }
    Alert.alert(t('settings.unsaved.title'), undefined, [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('settings.unsaved.dont_save'),
        style: 'destructive',
        onPress: () => navigation.dispatch(data.action),
      },
      {
        text: t('settings.save'),
        onPress: () => {
          void commit().then(() => navigation.dispatch(data.action));
        },
      },
    ]);
  });

  return { value, set, dirty, commit };
}
