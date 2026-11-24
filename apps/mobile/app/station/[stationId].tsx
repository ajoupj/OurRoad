import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  elevatorText,
  stationSession,
  stepText,
  transferTitle,
} from '../../src/features/stations/stations.ts';
import { SubwayLineLabels } from '../../src/features/stations/SubwayLineLabels.tsx';
import { tripStore } from '../../src/features/search/stores.ts';
import { announce } from '../../src/platform/a11y.ts';
import { Icon } from '../../src/ui/Icon.tsx';

export default function StationGuideScreen() {
  const { stationId } = useLocalSearchParams<{ stationId: string }>();
  const item = stationSession.find(String(stationId ?? ''));
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const title = item?.name ?? t('station.guide');
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    if (!item) announce(t('station.gone'));
  }, [item]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/map/list'));

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={title}>
          <AppText variant="title">{title}</AppText>
        </View>
        {!item ? (
          <AppText testID="station-gone" accessibilityRole="alert">
            {t('station.gone')}
          </AppText>
        ) : (
          <>
            {item.lines.length > 0 ? (
              <View testID="station-lines">
                <SubwayLineLabels lines={item.lines} />
              </View>
            ) : null}
            {item.elevators.length > 0 ? (
              <Section title={t('station.elevators')} testID="station-elevators">
                {item.elevators.map((e, i) => {
                  const x = elevatorText(e);
                  return (
                    <View
                      key={i}
                      testID={`station-elevator-${i}`}
                      accessible
                      accessibilityLabel={x.speech}
                      style={{ flexDirection: 'row', gap: space['3'], paddingVertical: space['1'] }}
                    >
                      <Icon name="elevator" tone="brand.teal" />
                      <View style={{ flex: 1 }}>
                        <AppText weight={700}>{x.title}</AppText>
                        <AppText variant="label" tone="ink.600">
                          {x.detail}
                        </AppText>
                      </View>
                    </View>
                  );
                })}
              </Section>
            ) : null}
            {item.transfers.length > 0 ? (
              <Section title={t('station.transfers')} testID="station-transfers">
                {item.transfers.map((x, i) => {
                  const head = transferTitle(x);
                  const expanded = open === i;
                  return (
                    <View key={i} style={{ gap: space['1'] }}>
                      <Pressable
                        testID={`station-transfer-${i}`}
                        accessibilityRole="button"
                        accessibilityLabel={head.speech}
                        accessibilityState={{ expanded }}
                        onPress={() => setOpen(expanded ? null : i)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: space['2'],
                          paddingVertical: space['2'],
                          borderRadius: radius.card,
                          backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
                        })}
                      >
                        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} tone="ink.600" />
                        <AppText style={{ flex: 1 }}>{head.screen}</AppText>
                      </Pressable>
                      {expanded
                        ? x.steps.map((s, k) => {
                            const st = stepText(k + 1, s);
                            return (
                              <AppText
                                key={k}
                                testID={`station-transfer-${i}-step-${k}`}
                                variant="label"
                                accessibilityLabel={st.speech}
                              >
                                {st.screen}
                              </AppText>
                            );
                          })
                        : null}
                    </View>
                  );
                })}
              </Section>
            ) : null}
            <AppText testID="station-source" variant="label" tone="ink.600">
              {t('station.source', { date: item.observed_at })}
            </AppText>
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
            testID="station-directions"
            label={t('station.go')}
            onPress={() => {
              tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
              tripStore.setField('destination', {
                kind: 'place',
                name: item.name,
                lat: item.lat,
                lng: item.lng,
              });
              router.push('/routes');
            }}
          />
        ) : null}
        <Button
          testID="station-close"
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
