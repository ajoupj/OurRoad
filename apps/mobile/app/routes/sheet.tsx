import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button, ButtonRow } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SegmentList } from '../../src/features/routes/components.tsx';
import { guideSheet, guideSheetText } from '../../src/features/routes/guide-sheet.ts';
import { routeSession } from '../../src/features/routes/session.ts';
import { useTrip } from '../../src/features/search/stores.ts';
import { BackButton } from '../../src/ui/BackButton.tsx';

export default function GuideSheetScreen() {
  const route = routeSession.selected();
  const { destination } = useTrip();
  const [segmentsOpen, setSegmentsOpen] = useState(false);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);
  const sheet = route ? guideSheet(route, destination?.name ?? t('itin.destination')) : null;
  const canPrint =
    Platform.OS === 'web' && typeof (globalThis as { print?: () => void }).print === 'function';

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.card') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <BackButton testID="sheet-back" fallback="/routes" />
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={t('sheet.title')}
            style={{ flex: 1 }}
          >
            <AppText variant="title">{t('sheet.title')}</AppText>
          </View>
        </View>
        {sheet ? (
          <>
            <View style={{ gap: space['1'] }}>
              <AppText testID="sheet-to" variant="tab-title">
                {sheet.to}
              </AppText>
              <AppText
                testID="sheet-summary"
                variant="headline"
                tone="ink.600"
                accessibilityLabel={sheet.summary.speech}
              >
                {sheet.summary.screen}
              </AppText>
            </View>
            <View testID="sheet-steps" role="list" style={{ gap: space['3'] }}>
              {sheet.steps.map((s, i) => (
                <View
                  key={`${i}-${s.screen}`}
                  testID={`sheet-step-${i + 1}`}
                  role="listitem"
                  accessible
                  accessibilityLabel={t('sheet.step', { n: i + 1, text: s.speech })}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: space['3'],
                    padding: space['4'],
                    borderRadius: radius.card,
                    borderWidth: 1,
                    borderColor: colorAt('line.card'),
                  }}
                >
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: colorAt('brand.route'),
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <AppText variant="headline" tone="ink.inverse">
                      {String(i + 1)}
                    </AppText>
                  </View>
                  <AppText variant="sheet-title" style={{ flex: 1, minWidth: 0 }}>
                    {s.screen}
                  </AppText>
                </View>
              ))}
            </View>
            {route ? (
              <SegmentList
                route={route}
                open={segmentsOpen}
                onToggle={() => setSegmentsOpen((v) => !v)}
                onOpenSegment={(id) => router.push(`/routes/segment/${id}`)}
              />
            ) : null}
          </>
        ) : (
          <AppText testID="sheet-empty" tone="ink.600">
            {t('nav.no_session')}
          </AppText>
        )}
      </ScrollView>
      {sheet ? (
        <View style={{ padding: space['5'], paddingTop: space['2'] }}>
          <ButtonRow>
            {canPrint ? (
              <Button
                testID="sheet-print"
                variant="secondary"
                label={t('sheet.print')}
                onPress={() => (globalThis as { print?: () => void }).print?.()}
              />
            ) : null}
            <Button
              testID="sheet-share"
              label={t('sheet.share')}
              onPress={() => void Share.share({ message: guideSheetText(sheet) }).catch(() => {})}
            />
          </ButtonRow>
        </View>
      ) : null}
    </SafeAreaView>
  );
}
