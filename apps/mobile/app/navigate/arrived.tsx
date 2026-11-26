import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { sendPassed, type PassedResult } from '../../src/features/navigate/passed.ts';
import { navSession } from '../../src/features/navigate/session.ts';
import { isOfflineRouteId } from '../../src/features/offline/solver.ts';
import { announce } from '../../src/platform/a11y.ts';
import { startReport } from '../../src/features/report/start.ts';
import { Icon } from '../../src/ui/Icon.tsx';

export default function Arrived() {
  const { kind, practice, returnToBus } = useLocalSearchParams<{
    kind?: string;
    practice?: string;
    returnToBus?: string;
  }>();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const isPractice = practice === '1';
  const [walked] = useState(() => {
    const state = navSession.getState();
    return isOfflineRouteId(state.route?.route_id ?? '') ? [] : state.walked;
  });
  const canPass = !usesDirectNativeApi && !isPractice && kind !== 'ended' && walked.length > 0;
  const [passed, setPassed] = useState<'idle' | 'sending' | PassedResult>('idle');
  const onPassed = async () => {
    setPassed('sending');
    const r = await sendPassed(walked);
    setPassed(r);
    announce(
      t(
        r === 'sent'
          ? 'nav.passed.thanks'
          : r === 'limit'
            ? 'nav.passed.limit'
            : 'nav.passed.failed',
      ),
    );
  };
  const title = isPractice
    ? t('nav.practice.done')
    : kind === 'ended'
      ? t('nav.ended')
      : t('nav.arrived');

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, padding: space['5'], gap: space['4'] }}
      >
        <View style={{ alignItems: 'center', gap: space['3'], paddingTop: space['6'] }}>
          <View
            style={{
              width: 88,
              height: 88,
              borderRadius: radius.pill,
              backgroundColor: colorAt(kind === 'ended' ? 'surface.sunken' : 'brand.teal-bg'),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon
              name={kind === 'ended' ? 'stop-circle-outline' : 'flag-checkered'}
              size={44}
              tone={kind === 'ended' ? 'ink.600' : 'brand.teal'}
            />
          </View>
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={title}
            testID="arrived-title"
          >
            <AppText variant="title" style={{ textAlign: 'center' }}>
              {title}
            </AppText>
          </View>
        </View>
        {canPass && (passed === 'sent' || passed === 'limit') ? (
          <View
            testID="arrived-passed-status"
            accessible
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['2'],
              padding: space['3'],
              borderRadius: radius.card,
              backgroundColor: colorAt(passed === 'sent' ? 'brand.teal-bg' : 'surface.sunken'),
            }}
          >
            <Icon
              name={passed === 'sent' ? 'check-circle' : 'clock-outline'}
              size={24}
              tone={passed === 'sent' ? 'brand.teal' : 'ink.600'}
            />
            <AppText style={{ flex: 1 }}>
              {t(passed === 'sent' ? 'nav.passed.thanks' : 'nav.passed.limit')}
            </AppText>
          </View>
        ) : canPass ? (
          <View style={{ gap: space['2'] }}>
            {passed === 'failed' ? (
              <AppText testID="arrived-passed-failed" accessibilityLiveRegion="polite">
                {t('nav.passed.failed')}
              </AppText>
            ) : null}
            <Button
              testID="arrived-passed"
              variant="secondary"
              label={t('nav.passed')}
              labelSuffix={t('nav.passed.suffix')}
              busy={passed === 'sending'}
              onPress={() => void onPassed()}
            />
          </View>
        ) : null}
        {returnToBus === '1' ? (
          <Button
            testID="arrived-bus-boarding"
            label={t('bus.ride.return_to_board')}
            onPress={() => {
              navSession.reset();
              router.dismissTo('/bus/approach');
            }}
          />
        ) : isPractice ? (
          <Button
            testID="arrived-real"
            label={t('nav.practice.real')}
            onPress={() => {
              navSession.reset();
              router.replace('/navigate');
            }}
          />
        ) : (
          <Button
            testID="arrived-report"
            label={t(usesDirectNativeApi ? 'report.local.camera_title' : 'nav.arrived.report')}
            onPress={() => {
              navSession.reset();
              startReport();
            }}
          />
        )}
        <Button
          testID="arrived-map"
          variant="secondary"
          label={t('nav.arrived.map')}
          onPress={() => {
            navSession.reset();
            router.replace('/map');
          }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
