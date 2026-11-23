import { t } from '@modu/copy';
import { colorAt, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { parseShared } from '../src/features/routes/share-link.ts';
import { favoritesStore, tripStore } from '../src/features/search/stores.ts';
import { useSettings } from '../src/features/settings/index.ts';
import { announce } from '../src/platform/a11y.ts';
import { Icon } from '../src/ui/Icon.tsx';

export default function ReceivedPlace() {
  const p = useLocalSearchParams<{ lat?: string; lng?: string; name?: string }>();
  const place = parseShared(p);
  const { settings } = useSettings();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  const setTrip = () => {
    if (!place) return;
    tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
    tripStore.setField('destination', {
      kind: 'place',
      name: place.name,
      lat: place.lat,
      lng: place.lng,
    });
  };

  return (
    <SafeAreaView
      testID="go"
      edges={['top', 'bottom']}
      style={{
        flex: 1,
        backgroundColor: colorAt('surface.card'),
        padding: space['5'],
        gap: space['5'],
        justifyContent: 'center',
      }}
    >
      <View style={{ alignItems: 'center' }}>
        <Icon name="map-marker-radius-outline" size={56} tone="brand.route" />
      </View>
      <View ref={titleRef} accessible accessibilityRole="header" style={{ gap: space['2'] }}>
        <AppText variant="headline" tone="ink.600" style={{ textAlign: 'center' }}>
          {t('go.title')}
        </AppText>
        <AppText testID="go-place" variant="tab-title" style={{ textAlign: 'center' }}>
          {place ? place.name : t('go.invalid')}
        </AppText>
      </View>
      {place ? (
        <View style={{ gap: space['3'] }}>
          <Button
            testID="go-route"
            label={t('go.open')}
            onPress={() => {
              setTrip();
              router.replace(settings?.onboarding_done ? '/routes' : '/');
            }}
          />
          <Button
            testID="go-favorite"
            variant="secondary"
            label={t('search.add_favorite')}
            onPress={() => {
              void favoritesStore
                .add({
                  label: 'CUSTOM',
                  name: place.name,
                  address: '',
                  lat: place.lat,
                  lng: place.lng,
                })
                .then(() => announce(t('search.favorite_added')));
            }}
          />
        </View>
      ) : (
        <Button testID="go-home" label={t('go.home')} onPress={() => router.replace('/')} />
      )}
    </SafeAreaView>
  );
}
