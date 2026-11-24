import { ReportStatusResponse, type ReportAiStatus } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../../src/api/client.ts';
import { usesDirectNativeApi } from '../../../src/api/runtime.ts';
import { LocalReportDetail } from '../../../src/features/report/LocalReportScreens.tsx';
import { categoryLabel, spellCode } from '../../../src/features/report/start.ts';
import { announce } from '../../../src/platform/a11y.ts';

export const POLL_INTERVAL_MS = 2_000;
export const POLL_MAX_MS = 20_000;

type View_ = { kind: ReportAiStatus | 'SLOW'; category: string | null };

function sentence(v: View_): string {
  if (v.kind === 'CLASSIFIED' && v.category)
    return t('report.ai.classified', { category: v.category });
  if (v.kind === 'UNCERTAIN' || v.kind === 'FAILED') return t('report.ai.human_review');
  if (v.kind === 'SLOW') return t('report.ai.slow');
  return t('report.ai.pending');
}

export default function ReportResult() {
  const { reportId, code } = useLocalSearchParams<{ reportId: string; code?: string }>();
  return usesDirectNativeApi ? (
    <LocalReportDetail reportId={reportId} />
  ) : (
    <SentReportResult reportId={reportId} code={code} />
  );
}

function SentReportResult({ reportId, code }: { reportId: string; code?: string }) {
  const [view, setView] = useState<View_>({ kind: 'PENDING', category: null });
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const said = useRef<string | null>(null);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    if (code) announce(tSpeech('report.received', { code, code_spelled: spellCode(code) }));
  }, [code]);

  useEffect(() => {
    let alive = true;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await api.get(
          `/v1/reports/${encodeURIComponent(reportId)}`,
          ReportStatusResponse,
        );
        if (!alive) return;
        if (r.ai_status !== 'PENDING') {
          setView({
            kind: r.ai_status,
            category: r.ai_category ? categoryLabel(r.ai_category) : null,
          });
          return;
        }
      } catch {
        /* 무시 */
      }
      if (!alive) return;
      if (Date.now() - started + POLL_INTERVAL_MS > POLL_MAX_MS) {
        setView({ kind: 'SLOW', category: null });
        return;
      }
      timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
    };
    timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [reportId]);

  const text = sentence(view);
  useEffect(() => {
    if (view.kind === 'PENDING' || said.current === text) return;
    said.current = text;
    announce(text);
  }, [view.kind, text]);

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{
        flex: 1,
        backgroundColor: colorAt('surface.bg'),
        padding: space['5'],
        gap: space['4'],
      }}
    >
      <View
        ref={titleRef}
        accessible
        accessibilityRole="header"
        accessibilityLabel={t('report.result.title')}
      >
        <AppText variant="title">{t('report.result.title')}</AppText>
      </View>
      {code ? (
        <AppText
          testID="report-code"
          accessibilityLabel={tSpeech('report.received', { code, code_spelled: spellCode(code) })}
        >
          {t('report.received', { code })}
        </AppText>
      ) : null}
      <AppText testID="report-ai" variant="headline" accessibilityLiveRegion="polite">
        {text}
      </AppText>
      <Button
        testID="open-my-reports"
        label={t('report.result.mine')}
        onPress={() => router.replace('/settings/my-reports')}
      />
      <Button
        variant="secondary"
        testID="back-to-map"
        label={t('report.result.home')}
        onPress={() => router.replace('/map')}
      />
    </SafeAreaView>
  );
}
