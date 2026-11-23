import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  accessLines,
  interestName,
  positionText,
  sourceLine,
  statusText,
  typeName,
} from '../../../src/features/facilities/present.ts';
import { RoadviewPhoto } from '../../../src/features/facilities/Roadview.tsx';
import { facilitySession } from '../../../src/features/facilities/session.ts';
import { tripStore } from '../../../src/features/search/stores.ts';
import { announce } from '../../../src/platform/a11y.ts';

export default function FacilitySheet() {
  const { facilityId } = useLocalSearchParams<{ facilityId: string }>();
  const item = facilitySession.find(String(facilityId ?? ''));
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const title = item?.name ?? t('route.tab.facilities');

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    if (!item) announce(t('fac.detail.gone'));
  }, [item]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/routes'));

  return (
    <SafeAreaView
      accessibilityViewIsModal
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={title}>
          <AppText variant="title">{title}</AppText>
        </View>
        {!item ? (
          <AppText testID="facility-gone" accessibilityRole="alert">
            {t('fac.detail.gone')}
          </AppText>
        ) : (
          <>
            <AppText testID="facility-type" tone="ink.600">
              {`${interestName(item.interest)}, ${typeName(item)}`}
            </AppText>
            <RoadviewPhoto testID="facility-roadview" lat={item.lat} lng={item.lng} />
            <Section title={t('fac.detail.location')}>
              <AppText accessibilityLabel={positionText(item).speech}>
                {positionText(item).screen}
              </AppText>
            </Section>
            <Section title={t('fac.detail.access')} testID="facility-access">
              {accessLines(item).map((l, i) => (
                <AppText key={i} accessibilityLabel={l.speech}>
                  {l.screen}
                </AppText>
              ))}
              {item.access_info.verified_at ? (
                <AppText tone="ink.600">
                  {t('fac.detail.checked_at', { date: item.access_info.verified_at })}
                </AppText>
              ) : null}
            </Section>
            <Section title={t('fac.detail.access_route')} testID="facility-access-route">
              <AppText>{statusText(item).screen}</AppText>
              {item.access_walk_m !== null ? (
                <AppText>{t('fac.access_walk', { m: item.access_walk_m })}</AppText>
              ) : null}
            </Section>
            {sourceLine(item) ? (
              <Section title={t('fac.detail.source')} testID="facility-source">
                <AppText>{sourceLine(item)}</AppText>
                {item.is_demo ? <AppText tone="ink.600">{t('fac.demo')}</AppText> : null}
              </Section>
            ) : null}
          </>
        )}
      </ScrollView>
      <View
        style={{
          paddingHorizontal: space['5'],
          paddingVertical: space['4'],
          gap: space['2'],
          borderTopWidth: 1,
          borderTopColor: colorAt('line.divider'),
          backgroundColor: colorAt('surface.card'),
        }}
      >
        {item ? (
          <Button
            testID="facility-directions"
            label={t('fac.detail.directions')}
            onPress={() => {
              tripStore.setField('destination', {
                kind: 'place',
                name: item.name,
                lat: item.lat,
                lng: item.lng,
              });
              router.dismissTo('/routes');
              announce(`${t('trip.destination')}, ${item.name}`);
            }}
          />
        ) : null}
        <Button
          testID="facility-close"
          variant="secondary"
          label={t('fac.detail.close')}
          onPress={close}
        />
      </View>
    </SafeAreaView>
  );
}

function Section(props: { title: string; testID?: string; children: ReactNode }) {
  return (
    <View
      testID={props.testID}
      style={{
        padding: space['4'],
        gap: space['1'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <AppText variant="headline" accessibilityRole="header">
        {props.title}
      </AppText>
      {props.children}
    </View>
  );
}
