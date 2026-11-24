import { t, tSpeech } from '@modu/copy';
import { colorAt, space } from '@modu/ui';
import { AppText, Button, useIsLargeLayout } from '@modu/ui/native';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { MapView } from '../../src/features/map/MapView.tsx';
import { reportDraft, useReportDraft } from '../../src/features/report/draft.ts';
import { LOCATION_CONFIRM_ACCURACY_M, relocate } from '../../src/features/report/location.ts';
import { announce } from '../../src/platform/a11y.ts';

function closeLocation() {
  if (router.canGoBack()) router.back();
  else router.replace('/report/camera');
}

export default function ReportLocation() {
  const draft = useReportDraft();
  const large = useIsLargeLayout();
  const [retrying, setRetrying] = useState(false);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const loc = draft.location;
  const lastLocation = useRef(loc);
  const pendingRetry = useRef<symbol | null>(null);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  useFocusEffect(
    useCallback(() => {
      const previous = lastLocation.current;
      lastLocation.current = loc;
      if (loc?.source === 'MAP_PICK' && loc !== previous) closeLocation();
    }, [loc]),
  );

  useFocusEffect(
    useCallback(
      () => () => {
        if (pendingRetry.current) {
          pendingRetry.current = null;
          setRetrying(false);
        }
      },
      [],
    ),
  );

  async function retry() {
    if (pendingRetry.current) return;
    const request = Symbol();
    pendingRetry.current = request;
    setRetrying(true);
    announce(t('report.location.retrying'));
    const next = await relocate();
    if (pendingRetry.current !== request) return;
    pendingRetry.current = null;
    setRetrying(false);
    if (!next) {
      announce(tSpeech('report.location.none'));
      return;
    }
    if (!loc || next.accuracy_m < loc.accuracy_m) reportDraft.update({ location: next });
    announce(tSpeech('report.location.improved', { m: next.accuracy_m }));
    if (next.accuracy_m <= LOCATION_CONFIRM_ACCURACY_M) closeLocation();
  }

  const pickedName = loc?.source === 'MAP_PICK' ? loc.name : undefined;
  const title = usesDirectNativeApi ? 'report.local.location' : 'report.location.title';

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View
          ref={titleRef}
          accessible
          accessibilityRole="header"
          accessibilityLabel={tSpeech(title)}
        >
          <AppText variant="title">{t(title)}</AppText>
        </View>
        <AppText
          testID="location-reason"
          accessibilityLabel={
            pickedName ??
            (loc
              ? tSpeech('report.location.low_accuracy', { m: loc.accuracy_m })
              : tSpeech('report.location.none'))
          }
        >
          {pickedName ??
            (loc
              ? t('report.location.low_accuracy', { m: loc.accuracy_m })
              : t('report.location.none'))}
        </AppText>
        <MapView
          center={loc ? { lat: loc.lat, lng: loc.lng } : undefined}
          scene={
            loc
              ? {
                  routes: [],
                  blocked: [],
                  markers: [
                    {
                      id: 'report',
                      kind: 'POINT',
                      position: { lat: loc.lat, lng: loc.lng },
                      label: t(usesDirectNativeApi ? title : 'report.camera.title'),
                    },
                  ],
                }
              : undefined
          }
          style={{ height: large ? 160 : 220 }}
        />
        <Button
          testID="location-retry"
          label={t('report.location.retry')}
          busy={retrying}
          onPress={() => void retry()}
        />
        <Button
          variant="secondary"
          testID="location-search"
          label={t('report.location.search')}
          onPress={() => router.push('/search?field=report')}
        />
        {loc ? (
          <Button
            variant="secondary"
            testID="location-use-current"
            label={t('report.location.use_current', { m: loc.accuracy_m })}
            labelSuffix={undefined}
            onPress={closeLocation}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
