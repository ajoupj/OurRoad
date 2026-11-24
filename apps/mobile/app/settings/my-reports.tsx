import { MyReportsResponse } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api, ApiError } from '../../src/api/client.ts';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { InfoBox, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { LocalReportList } from '../../src/features/report/LocalReportScreens.tsx';
import { outbox, type OutboxEntry } from '../../src/features/report/outbox.ts';
import {
  categoryLabel,
  issueLabel,
  shortDate,
  startReport,
  statusLabel,
} from '../../src/features/report/start.ts';
import { loadSeen, newsOf, saveSeen, type SeenMap } from '../../src/features/report/seen.ts';
import { announce } from '../../src/platform/a11y.ts';
import { Tag } from '../../src/ui/Guidance.tsx';
import { EmptyState } from '../../src/ui/EmptyState.tsx';

type Item = MyReportsResponse['items'][number];

export default function MyReports() {
  return usesDirectNativeApi ? <LocalReportList /> : <SentReports />;
}

function SentReports() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [pending, setPending] = useState<OutboxEntry[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seen, setSeen] = useState<SeenMap | null>(null);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      setPending(await outbox.list());
      const r = await api.get('/v1/reports/mine?limit=50', MyReportsResponse);
      const before = await loadSeen();
      setSeen((s) => s ?? before);
      setItems(r.items);
      void saveSeen(r.items);
      const news = r.items.filter((x) => newsOf(x, before) !== null).length;
      if (news > 0) announce(t('report.news.count', { n: news }));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await outbox.flush().catch(() => undefined);
      await load();
    })();
  }, [load]);

  async function remove(id: string) {
    setConfirm(null);
    try {
      await api.del(`/v1/reports/${encodeURIComponent(id)}`);
      setItems((xs) => (xs ?? []).filter((x) => x.report_id !== id));
      setNotice(t('report.mine.deleted'));
      announce(t('report.mine.deleted'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setNotice(t('report.mine.already_deleted'));
        announce(t('report.mine.already_deleted'));
        await load();
      } else {
        setNotice(t('report.mine.load_failed'));
      }
    }
  }

  async function resend() {
    const r = await outbox.flush();
    if (r.left) announce(t('report.outbox.failed'));
    await load();
  }

  const empty = !failed && items?.length === 0 && pending.length === 0;

  return (
    <Scaffold
      surface="card"
      backTo="/settings"
      title={t('report.mine.title')}
      sub={t('report.mine.device_note')}
      subSpeech={tSpeech('report.mine.device_note')}
      subIcon="cellphone-lock"
    >
      {notice ? <InfoBox testID="my-reports-notice" text={notice} /> : null}

      {pending.map((p) => (
        <View
          key={p.meta.client_report_id}
          testID={`outbox-${p.meta.client_report_id}`}
          style={{
            padding: space['4'],
            gap: space['2'],
            borderRadius: radius.card,
            backgroundColor: colorAt('surface.card'),
          }}
        >
          <AppText>{`${shortDate(p.created_at)}, ${t(p.last_error === 'offline' ? 'report.outbox.sending' : 'report.outbox.failed')}`}</AppText>
          <Button
            testID="outbox-retry"
            label={t('report.outbox.retry')}
            onPress={() => void resend()}
          />
          <Button
            variant="secondary"
            label={t('report.outbox.remove')}
            onPress={() => void outbox.remove(p.meta.client_report_id).then(load)}
          />
        </View>
      ))}

      {failed ? (
        <>
          <AppText accessibilityRole="alert">{t('report.mine.load_failed')}</AppText>
          <Button
            testID="my-reports-retry"
            variant="secondary"
            label={t('a11y.retry')}
            busy={loading}
            onPress={() => void load()}
          />
        </>
      ) : null}
      {empty ? (
        <EmptyState
          testID="my-reports-empty"
          icon="inbox-outline"
          title={t('report.mine.empty')}
          speech={tSpeech('report.mine.empty')}
        />
      ) : null}
      {failed || empty ? (
        <Button testID="my-reports-start" label={t('report.mine.start')} onPress={startReport} />
      ) : null}

      {(items ?? []).map((r) => {
        const category = r.category ? categoryLabel(r.category) : t('report.mine.reviewing');
        const status = [statusLabel(r.status), issueLabel(r.issue_status)]
          .filter(Boolean)
          .join(', ');
        const news = seen ? newsOf(r, seen) : null;
        const sentence = t('report.mine.row', { date: shortDate(r.created_at), category, status });
        return (
          <View
            key={r.report_id}
            testID={`report-row-${r.report_id}`}
            style={{
              padding: space['4'],
              gap: space['2'],
              borderRadius: radius.card,
              backgroundColor: colorAt('surface.card'),
            }}
          >
            <View
              accessible
              accessibilityLabel={
                news
                  ? `${t(news === 'resolved' ? 'report.news.resolved' : 'report.news.changed')}, ${sentence}`
                  : sentence
              }
              accessibilityActions={[{ name: 'delete', label: t('report.mine.delete') }]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === 'delete') setConfirm(r.report_id);
              }}
            >
              {news ? (
                <View style={{ alignSelf: 'flex-start', marginBottom: space['1'] }}>
                  <Tag
                    testID={`report-news-${r.report_id}`}
                    icon={news === 'resolved' ? 'check-decagram' : 'bell-ring-outline'}
                    tone={news === 'resolved' ? 'ok' : 'alert'}
                  >
                    {t(news === 'resolved' ? 'report.news.resolved' : 'report.news.changed')}
                  </Tag>
                </View>
              ) : null}
              <AppText variant="headline">{sentence}</AppText>
              <AppText tone="ink.600">{t('report.mine.code', { code: r.public_code })}</AppText>
            </View>
            {confirm === r.report_id ? (
              <View testID="delete-confirm" style={{ gap: space['2'] }}>
                <AppText accessibilityRole="alert">{t('report.delete.confirm')}</AppText>
                <Button
                  testID="delete-yes"
                  label={t('report.mine.delete')}
                  onPress={() => void remove(r.report_id)}
                />
                <Button
                  variant="secondary"
                  testID="delete-no"
                  label={t('report.mine.delete_cancel')}
                  onPress={() => setConfirm(null)}
                />
              </View>
            ) : (
              <Button
                variant="secondary"
                testID={`delete-${r.report_id}`}
                label={t('report.mine.delete')}
                labelSuffix={sentence}
                onPress={() => setConfirm(r.report_id)}
              />
            )}
          </View>
        );
      })}
    </Scaffold>
  );
}
