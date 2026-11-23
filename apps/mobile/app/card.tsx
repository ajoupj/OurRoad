import { t } from '@modu/copy';
import { colorAt, space } from '@modu/ui';
import { AppText, Button, ButtonRow } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { guidanceOutput } from '../src/guidance-output/index.ts';
import { Icon } from '../src/ui/Icon.tsx';

export default function ShowCard() {
  const p = useLocalSearchParams<{
    kind?: string;
    route?: string;
    stop?: string;
    place?: string;
    phase?: string;
  }>();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  let lines: { text: string; big: boolean }[];
  if (p.kind === 'driver' && p.stop) {
    const getOff = t('card.driver.get_off', { stop: p.stop });
    lines =
      p.phase === 'board' && p.route
        ? [
            { text: t('card.driver.board', { route: p.route }), big: true },
            { text: getOff, big: false },
          ]
        : [
            { text: getOff, big: true },
            ...(p.route ? [{ text: t('card.driver.route', { route: p.route }), big: false }] : []),
          ];
  } else {
    lines = [
      { text: t('card.help.title'), big: false },
      ...(p.place ? [{ text: t('card.help.dest', { place: p.place }), big: true }] : []),
      { text: t('card.help.ask'), big: !p.place },
    ];
  }
  const all = lines.map((l) => l.text).join('. ');

  return (
    <SafeAreaView
      testID="show-card"
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.card') }}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          padding: space['5'],
          gap: space['5'],
        }}
      >
        <View style={{ alignItems: 'center' }}>
          <Icon
            name={p.kind === 'driver' ? 'bus' : 'hand-wave-outline'}
            size={56}
            tone="brand.route"
          />
        </View>
        <View
          ref={titleRef}
          testID="show-card-text"
          accessible
          accessibilityRole="header"
          accessibilityLabel={all}
          style={{ gap: space['4'] }}
        >
          {lines.map((l) => (
            <AppText
              key={l.text}
              variant={l.big ? 'hero' : 'tab-title'}
              tone={l.big ? 'ink.900' : 'ink.600'}
              style={{ textAlign: 'center' }}
            >
              {l.text}
            </AppText>
          ))}
        </View>
      </ScrollView>
      <View style={{ padding: space['5'], paddingTop: 0 }}>
        <ButtonRow>
          <Button
            testID="show-card-read"
            variant="secondary"
            label={t('card.read')}
            onPress={() => guidanceOutput.previewVoice({ screen: all, speech: all })}
          />
          <Button
            testID="show-card-close"
            label={t('card.close')}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/map'))}
          />
        </ButtonRow>
      </View>
    </SafeAreaView>
  );
}
