import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable } from 'react-native';
import { HorizontalStrip } from '../../ui/HorizontalStrip.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { tripStore, type Favorite } from '../search/stores.ts';

export const favoriteLabel = (f: Favorite) =>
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
  router.push(mode === 'bus' ? '/bus/options?filter=bus' : '/routes');
}

export function FavoritesBar({
  items,
  leadingAction,
}: {
  items: Favorite[];
  leadingAction?: ReactNode;
}) {
  const hasHome = items.some((f) => f.label === 'HOME');
  const hasWork = items.some((f) => f.label === 'WORK');
  return (
    <HorizontalStrip testID="map-favorites" label={t('map.favorites')} paddingVertical={space['1']}>
      {leadingAction}
      {items.map((f) => (
        <Chip
          key={f.id}
          testID={`map-fav-${f.id}`}
          icon={FAV_ICON[f.label] ?? 'star-outline'}
          label={f.label === 'CUSTOM' ? f.name : t(`fav.label.${f.label}`)}
          speech={t('map.fav.go', { name: favoriteLabel(f) })}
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
