import { MetaDataSourcesResponse } from '@modu/contracts';
import { isCopyKey, t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../src/api/client.ts';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { InfoBox, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { DataSourceCredits } from '../../src/features/settings/DataSourceCredits.tsx';
import { Icon } from '../../src/ui/Icon.tsx';

const usedLabel = (u: string) => {
  const key = `settings.sources.used.${u}`;
  return isCopyKey(key) ? t(key) : u;
};
const day = (iso: string) => iso.slice(0, 10);

const SAT_METRIC: Record<string, string> = { LANDSAT_C2_L2_ST: 'LST', SENTINEL2_L2A: 'NDVI' };
const satName = (collection: string) => {
  const key = `env.name.${SAT_METRIC[collection] ?? ''}`;
  return isCopyKey(key) ? t(key) : collection;
};
const observed = (s: { observed_date: string; composite_period: string | null }) => {
  const [from, to] = s.composite_period?.split('/') ?? [];
  return from && to ? t('env.period', { from, to }) : s.observed_date;
};
const isEnv = (s: { used_for: string[] }) => s.used_for.some((u) => u.startsWith('ENV_'));

const isDemo = (s: { used_for: string[] }) =>
  s.used_for.length > 0 && s.used_for.every((u) => u === 'NETWORK_DEMO');

export default function DataSources() {
  const [data, setData] = useState<MetaDataSourcesResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (usesDirectNativeApi) return;
    const controller = new AbortController();
    api
      .getPublic('/v1/meta/data-sources', MetaDataSourcesResponse, controller.signal)
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  const card = {
    gap: space['2'],
    padding: space['4'],
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colorAt('line.card'),
    backgroundColor: colorAt('surface.card'),
  } as const;

  return (
    <Scaffold backTo="/settings" title={t('settings.sources.title')} surface="card">
      <View style={{ gap: space['3'] }}>
        <DataSourceCredits testID="settings-source-credits" />
        <InfoBox
          testID="sources-no-obstacle"
          text={t('settings.sources.no_obstacle')}
          speech={tSpeech('settings.sources.no_obstacle')}
        />
        <InfoBox
          testID="sources-no-bus-door"
          text={t('settings.sources.no_bus_door')}
          speech={tSpeech('settings.sources.no_bus_door')}
        />
        {!usesDirectNativeApi ? (
          <AppText variant="headline" accessibilityRole="header">
            {t('settings.sources.server.title')}
          </AppText>
        ) : null}
        {usesDirectNativeApi ? null : failed ? (
          <AppText testID="sources-error" accessibilityRole="alert" tone="status.danger">
            {t('settings.sources.server.error')}
          </AppText>
        ) : !data ? (
          <AppText accessibilityLiveRegion="polite" tone="ink.600">
            {t('settings.sources.loading')}
          </AppText>
        ) : (
          <>
            <View testID="sources-list" style={{ gap: space['2'] }}>
              {data.sources.some(isDemo) ? (
                <View style={card} testID="source-demo">
                  <AppText variant="headline" accessibilityRole="header">
                    {t('settings.sources.demo_name')}
                  </AppText>
                  <AppText tone="ink.600">{t('settings.sources.demo_note')}</AppText>
                </View>
              ) : null}
              {data.sources
                .filter((s) => !isDemo(s))
                .map((s) => (
                  <View key={s.key} style={card} testID={`source-${s.key}`}>
                    <AppText variant="headline" accessibilityRole="header">
                      {s.name}
                    </AppText>
                    <AppText variant="label" tone="ink.600">
                      {[s.provider, ...s.used_for.map(usedLabel)].join(', ')}
                    </AppText>
                    <AppText variant="label" tone="ink.600">
                      {t('settings.sources.license', { license: s.license })}
                    </AppText>
                    <View
                      style={{
                        alignSelf: 'flex-start',
                        maxWidth: '100%',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space['2'],
                        paddingHorizontal: space['2'],
                        paddingVertical: space['1'],
                        borderRadius: radius.inner,
                        backgroundColor: colorAt('surface.sunken'),
                      }}
                    >
                      <Icon name="calendar-today" size={16} tone="ink.600" />
                      <AppText
                        variant="label"
                        weight={600}
                        tone="ink.600"
                        style={{ minWidth: 0, flexShrink: 1, fontVariant: ['tabular-nums'] }}
                      >
                        {s.fetched_at
                          ? t(
                              isEnv(s) ? 'settings.sources.processed' : 'settings.sources.updated',
                              { date: day(s.fetched_at) },
                            )
                          : t('settings.sources.never')}
                      </AppText>
                    </View>
                    {s.stale ? (
                      <AppText testID={`source-${s.key}-stale`} tone="ink.600">
                        {t('settings.sources.stale')}
                      </AppText>
                    ) : null}
                  </View>
                ))}
            </View>
            <AppText variant="headline" accessibilityRole="header">
              {t('settings.sources.satellite')}
            </AppText>
            {data.satellite.length === 0 ? (
              <AppText testID="sources-satellite-none" variant="label" tone="ink.600">
                {t('settings.sources.satellite_none')}
              </AppText>
            ) : (
              data.satellite.map((x) => (
                <AppText key={x.collection} variant="label" tone="ink.600">
                  {t('settings.sources.observed', {
                    collection: satName(x.collection),
                    date: observed(x),
                  })}
                </AppText>
              ))
            )}
            <AppText variant="headline" accessibilityRole="header">
              {t('settings.sources.processing')}
            </AppText>
            {data.processors.map((p) => {
              const key = `settings.sources.${p.key}`;
              return isCopyKey(key) ? (
                <View
                  key={p.key}
                  style={{ flexDirection: 'row', gap: space['3'], alignItems: 'flex-start' }}
                >
                  <Icon
                    name={p.key === 'device_ai' ? 'cellphone-lock' : 'camera-outline'}
                    tone="brand.teal"
                  />
                  <AppText
                    testID={`processor-${p.key}`}
                    variant="label"
                    tone="ink.600"
                    style={{ flex: 1 }}
                  >
                    {t(key as CopyKey)}
                  </AppText>
                </View>
              ) : null;
            })}
          </>
        )}
      </View>
    </Scaffold>
  );
}
