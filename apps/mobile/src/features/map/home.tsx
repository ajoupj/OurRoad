import type { EnvMetric, EnvTilesMetaResponse } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { HorizontalStrip } from '../../ui/HorizontalStrip.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { tripStore, type Favorite } from '../search/stores.ts';
import { LegendBody } from './EnvLegendView.tsx';
import { legendLines } from './env-layers.ts';

const favName = (f: Favorite) =>
  f.label === 'CUSTOM' ? f.name : `${t(`fav.label.${f.label}`)}, ${f.name}`;

export function goToFavorite(f: Favorite, mode: 'walk' | 'bus' = 'walk'): void {
  tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
  tripStore.setField('destination', {
    kind: 'place',
    name: f.name,
    address: f.address,
    lat: f.lat,
    lng: f.lng,
  });
  router.push(mode === 'bus' ? '/bus/options' : '/routes');
}

export function FavoritesBar({ items, after }: { items: Favorite[]; after?: ReactNode }) {
  const hasHome = items.some((f) => f.label === 'HOME');
  const hasWork = items.some((f) => f.label === 'WORK');
  return (
    <HorizontalStrip testID="map-favorites" label={t('map.favorites')} paddingVertical={space['1']}>
      {items.map((f) => (
        <Chip
          key={f.id}
          testID={`map-fav-${f.id}`}
          icon={FAV_ICON[f.label] ?? 'star-outline'}
          label={f.label === 'CUSTOM' ? f.name : t(`fav.label.${f.label}`)}
          speech={t('map.fav.go', { name: favName(f) })}
          onPress={() => goToFavorite(f)}
        />
      ))}
      {!hasHome ? (
        <Chip
          testID="map-fav-add"
          icon="plus"
          label={t('fav.label.HOME')}
          speech={t('map.fav.add_home')}
          onPress={() => router.push('/search?field=favorite&label=HOME')}
        />
      ) : null}
      {!hasWork ? (
        <Chip
          testID="map-fav-add-work"
          icon="plus"
          label={t('fav.label.WORK')}
          speech={t('map.fav.add_work')}
          onPress={() => router.push('/search?field=favorite&label=WORK')}
        />
      ) : null}
      {after}
    </HorizontalStrip>
  );
}

const FAV_ICON: Partial<Record<Favorite['label'], IconName>> = {
  HOME: 'home-outline',
  WORK: 'briefcase-outline',
};

export function Chip(props: {
  testID: string;
  label: string;
  speech: string;
  icon: IconName;
  iconTone?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.speech}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingLeft: space['3'],
        paddingRight: space['4'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colorAt('line.control'),
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <Icon name={props.icon} size={20} tone={props.iconTone ?? 'brand.coral'} />
      <AppText variant="label" weight={600}>
        {props.label}
      </AppText>
    </Pressable>
  );
}

export type MetaState =
  { kind: 'loading' } | { kind: 'ready'; meta: EnvTilesMetaResponse } | { kind: 'failed' };

export function EnvLegend(props: { layers: EnvMetric[]; meta: MetaState; onRetry: () => void }) {
  const [open, setOpen] = useState(true);
  if (props.layers.length === 0) return null;
  const lines = props.meta.kind === 'ready' ? legendLines(props.layers, props.meta.meta) : [];
  return (
    <View
      testID="env-legend"
      style={{
        paddingHorizontal: space['4'],
        paddingBottom: space['3'],
        paddingTop: space['1'],
        gap: space['2'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <Pressable
        testID="env-legend-toggle"
        accessibilityRole="button"
        accessibilityLabel={`${t('env.legend.title')}, ${t(open ? 'env.legend.collapse' : 'env.legend.expand')}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen((v) => !v)}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
      >
        <Icon name="palette-outline" size={20} tone="ink.600" />
        <AppText variant="label" weight={700} tone="ink.600" style={{ flex: 1 }}>
          {t('env.legend.title')}
        </AppText>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={22} tone="ink.600" />
      </Pressable>
      {open && props.meta.kind === 'failed' ? (
        <View style={{ gap: space['2'] }}>
          <AppText testID="env-failed" accessibilityRole="alert">
            {t('env.failed')}
          </AppText>
          <Button
            testID="env-retry"
            variant="secondary"
            label={t('env.retry')}
            onPress={props.onRetry}
          />
        </View>
      ) : null}
      {open && props.meta.kind === 'ready' ? (
        <LegendBody lines={lines} noteTestID="env-note" />
      ) : null}
    </View>
  );
}

const suffix = (key: 'map.nearby_list' | 'map.report_button') => {
  const screen = t(key);
  const speech = tSpeech(key);
  return speech.startsWith(`${screen}, `) ? speech.slice(screen.length + 2) : undefined;
};

export function MapActions(props: { onList: () => void; onReport: () => void }) {
  return (
    <View style={{ gap: space['2'] }}>
      <Button
        testID="map-nearby-list"
        variant="secondary"
        label={t('map.nearby_list')}
        labelSuffix={suffix('map.nearby_list')}
        onPress={props.onList}
      />
      <Button
        testID="map-report"
        label={t('map.report_button')}
        labelSuffix={suffix('map.report_button')}
        onPress={props.onReport}
      />
    </View>
  );
}
