import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import { EmptyState } from '../../ui/EmptyState.tsx';
import { InfoBox, Scaffold } from '../onboarding/Scaffold.tsx';
import { localReports, type LocalReport } from './local-reports.ts';
import { startReport } from './start.ts';

const reportDate = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function dateOf(report: LocalReport): string {
  return reportDate.format(new Date(report.savedAt));
}

export function LocalReportDetail({ reportId }: { reportId: string }) {
  const [report, setReport] = useState<LocalReport | null>();
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setReport(undefined);
      setFailed(false);
      void localReports.get(reportId).then(
        (item) => {
          if (active) setReport(item);
        },
        () => {
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [reportId]),
  );

  return (
    <Scaffold title={t('report.local.detail_title')} sub={t('report.local.storage')}>
      {failed ? <InfoBox text={t('report.local.load_failed')} /> : null}
      {!failed && report === undefined ? (
        <AppText accessibilityLiveRegion="polite">{t('report.local.loading')}</AppText>
      ) : null}
      {!failed && report === null ? <InfoBox text={t('report.local.missing')} /> : null}
      {report ? (
        <View testID="local-report-detail" style={{ gap: space['3'] }}>
          <AppText>{dateOf(report)}</AppText>
          {report.photoUri ? (
            <Image
              source={{ uri: report.photoUri }}
              accessibilityLabel={t('report.local.photo')}
              accessible
              resizeMode="contain"
              style={{ width: '100%', height: 260, borderRadius: radius.card }}
            />
          ) : (
            <AppText tone="ink.600">{t('report.local.photo_missing')}</AppText>
          )}
          {report.location ? (
            <View style={{ gap: space['1'] }}>
              <AppText variant="label">{t('report.local.location')}</AppText>
              <AppText>
                {report.location.name ||
                  `${report.location.lat.toFixed(5)}, ${report.location.lng.toFixed(5)}`}
              </AppText>
            </View>
          ) : null}
          {report.note ? (
            <View style={{ gap: space['1'] }}>
              <AppText variant="label">{t('report.local.note')}</AppText>
              <AppText>{report.note}</AppText>
            </View>
          ) : null}
        </View>
      ) : null}
      <Button
        testID="open-my-reports"
        label={t('report.local.open_list')}
        onPress={() => router.dismissTo('/settings/my-reports')}
      />
      <Button
        testID="back-to-map"
        variant="secondary"
        label={t('report.result.home')}
        onPress={() => router.dismissTo('/map')}
      />
    </Scaffold>
  );
}

export function LocalReportList() {
  const focused = useIsFocused();
  const [reports, setReports] = useState<LocalReport[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) return;
    let active = true;
    void localReports.list().then(
      (items) => {
        if (!active) return;
        setReports(items);
        setLoadFailed(false);
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [focused, attempt]);

  async function remove(reportId: string) {
    setRemoving(true);
    setNotice(null);
    try {
      await localReports.remove(reportId);
      setReports((items) => items?.filter((item) => item.id !== reportId));
      setConfirm(null);
      setNotice(t('report.mine.deleted'));
      announce(t('report.mine.deleted'));
    } catch {
      const message = t('report.local.delete_failed');
      setNotice(message);
      announce(message);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Scaffold
      backTo="/settings"
      title={t('report.local.list_title')}
      sub={t('report.local.storage')}
    >
      {notice ? <InfoBox testID="my-reports-notice" text={notice} /> : null}
      <Button
        testID="my-reports-start"
        label={t('report.local.camera_title')}
        onPress={startReport}
      />
      {loadFailed ? (
        <>
          <InfoBox text={t('report.local.load_failed')} />
          <Button
            variant="secondary"
            label={t('a11y.retry')}
            onPress={() => setAttempt((n) => n + 1)}
          />
        </>
      ) : reports === undefined ? (
        <AppText accessibilityLiveRegion="polite">{t('report.local.loading')}</AppText>
      ) : reports.length === 0 ? (
        <EmptyState
          testID="my-reports-empty"
          icon="inbox-outline"
          title={t('report.local.empty')}
        />
      ) : null}
      {reports?.map((report) => (
        <View
          key={report.id}
          testID={`local-report-row-${report.id}`}
          style={{
            padding: space['4'],
            gap: space['2'],
            borderRadius: radius.card,
            backgroundColor: colorAt('surface.card'),
          }}
        >
          <AppText variant="headline">{dateOf(report)}</AppText>
          {report.location?.name ? <AppText>{report.location.name}</AppText> : null}
          {report.note ? <AppText>{report.note}</AppText> : null}
          <Button
            label={t('report.local.open_detail')}
            labelSuffix={dateOf(report)}
            onPress={() =>
              router.push({
                pathname: '/report/result/[reportId]',
                params: { reportId: report.id },
              })
            }
          />
          {confirm === report.id ? (
            <>
              <AppText accessibilityRole="alert">{t('report.local.delete_confirm')}</AppText>
              <Button
                label={t('report.mine.delete')}
                busy={removing}
                onPress={() => void remove(report.id)}
              />
              <Button
                variant="secondary"
                label={t('report.mine.delete_cancel')}
                disabled={removing}
                onPress={() => setConfirm(null)}
              />
            </>
          ) : (
            <Button
              variant="secondary"
              label={t('report.mine.delete')}
              labelSuffix={dateOf(report)}
              disabled={removing}
              onPress={() => setConfirm(report.id)}
            />
          )}
        </View>
      ))}
    </Scaffold>
  );
}
