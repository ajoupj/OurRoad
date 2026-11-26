import { EdgeGroupId, type EdgeGroupEvidenceResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '../../../src/api/client.ts';
import { usesDirectNativeApi } from '../../../src/api/runtime.ts';
import { InfoBox } from '../../../src/features/onboarding/Scaffold.tsx';
import { evidenceRows } from '../../../src/features/routes/present.ts';
import { fetchEdgeGroupEvidence } from '../../../src/features/routes/request.ts';
import { startReport } from '../../../src/features/report/start.ts';
import { announce } from '../../../src/platform/a11y.ts';
import { backOrReplace } from '../../../src/ui/BackButton.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; res: EdgeGroupEvidenceResponse }
  | { kind: 'not_found' }
  | { kind: 'failed' };

export default function SegmentSheet() {
  const { edgeGroupId } = useLocalSearchParams<{ edgeGroupId: string }>();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; state: State } | null>(null);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const valid = !usesDirectNativeApi && EdgeGroupId.safeParse(edgeGroupId).success;
  const key = `${edgeGroupId}:${attempt}`;
  const state: State = !valid
    ? { kind: 'not_found' }
    : result?.key === key
      ? result.state
      : { kind: 'loading' };

  useEffect(() => {
    if (!valid) {
      announce(t('segment.not_found'));
      return undefined;
    }
    let alive = true;
    fetchEdgeGroupEvidence(edgeGroupId).then(
      (res) => {
        if (alive) setResult({ key, state: { kind: 'ready', res } });
      },
      (e: unknown) => {
        if (!alive) return;
        const notFound = e instanceof ApiError && e.status === 404;
        setResult({ key, state: { kind: notFound ? 'not_found' : 'failed' } });
        announce(t(notFound ? 'segment.not_found' : 'segment.load_failed'));
      },
    );
    return () => {
      alive = false;
    };
  }, [edgeGroupId, key, valid]);

  const title = state.kind === 'ready' && state.res.name ? state.res.name : t('segment.title');
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, [title]);

  const rows = state.kind === 'ready' ? evidenceRows(state.res) : [];
  const hasEvidence =
    state.kind === 'ready' &&
    state.res.attributes.some((a) => a.source_type !== 'SATELLITE_DERIVED');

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
        {state.kind === 'loading' ? <AppText tone="ink.600">{t('segment.loading')}</AppText> : null}
        {state.kind === 'not_found' ? (
          <AppText testID="segment-not-found" accessibilityRole="alert">
            {t('segment.not_found')}
          </AppText>
        ) : null}
        {state.kind === 'failed' ? (
          <View style={{ gap: space['3'] }}>
            <AppText accessibilityRole="alert">{t('segment.load_failed')}</AppText>
            <Button label={t('route.retry')} onPress={() => setAttempt((n) => n + 1)} />
          </View>
        ) : null}
        {state.kind === 'ready' ? (
          <>
            {!hasEvidence ? <AppText testID="segment-empty">{t('segment.empty')}</AppText> : null}
            {state.res.unverified_report_nearby ? (
              <InfoBox testID="segment-report-nearby" text={t('segment.report_nearby')} />
            ) : null}
            <View style={{ gap: space['2'] }}>
              {rows.map((row) => (
                <View
                  key={row.attribute}
                  testID={`evidence-${row.attribute}`}
                  accessible
                  accessibilityLabel={row.speech}
                  style={{
                    padding: space['4'],
                    gap: space['1'],
                    borderRadius: radius.card,
                    borderWidth: 1,
                    borderColor: colorAt('line.card'),
                    backgroundColor: colorAt('surface.card'),
                  }}
                >
                  <AppText variant="headline">{row.label}</AppText>
                  {row.lines.map((line, i) => (
                    <AppText key={i} tone="ink.600">
                      {line.screen}
                    </AppText>
                  ))}
                </View>
              ))}
            </View>
          </>
        ) : null}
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
        <Button
          testID="segment-report"
          label={t(usesDirectNativeApi ? 'report.local.camera_title' : 'segment.report')}
          onPress={startReport}
        />
        <Button
          testID="segment-close"
          variant="secondary"
          label={t('segment.close')}
          onPress={() => backOrReplace('/routes')}
        />
      </View>
    </SafeAreaView>
  );
}
