import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space, typeRole } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { CameraView } from 'expo-camera';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { InfoBox } from '../../src/features/onboarding/Scaffold.tsx';
import { reportDraft, useReportDraft } from '../../src/features/report/draft.ts';
import { localReports } from '../../src/features/report/local-reports.ts';
import {
  createLocationBuffer,
  freshFix,
  needsLocationCheck,
  watchReportLocation,
} from '../../src/features/report/location.ts';
import {
  HAS_PHOTO_FILE_FALLBACK,
  PhotoFileButton,
} from '../../src/features/report/PhotoFileButton.tsx';
import { outbox } from '../../src/features/report/outbox.ts';
import { buildMeta, preparePhoto, sendReport } from '../../src/features/report/submit.ts';
import { VisionHintCard } from '../../src/features/vision/VisionHintCard.tsx';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { useCameraPermission } from '../../src/platform/camera-permission.ts';
import { EmptyState } from '../../src/ui/EmptyState.tsx';

export const SHUTTER_SIZE = 76;

export default function ReportCamera() {
  const { permission, requesting, request } = useCameraPermission();
  const draft = useReportDraft();
  const screenReader = useScreenReaderEnabled();
  const camera = useRef<CameraView>(null);
  const buffer = useMemo(() => createLocationBuffer(), []);
  const [preview, setPreview] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [takingPhoto, setTakingPhoto] = useState(false);
  const busy = takingPhoto || draft.sending;
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const announced = useRef(false);
  const cameraTitle = t(usesDirectNativeApi ? 'report.local.camera_title' : 'report.camera.title');
  const reviewTitle = t(usesDirectNativeApi ? 'report.local.review_title' : 'report.review.title');

  const screen = useRef<AbortController | null>(null);
  const photoRequest = useRef<AbortSignal | null>(null);

  useFocusEffect(
    useCallback(() => {
      const scope = new AbortController();
      screen.current = scope;
      setTakingPhoto(false);
      void watchReportLocation(buffer, scope.signal);
      return () => {
        scope.abort();
        screen.current = null;
        photoRequest.current = null;
      };
    }, [buffer]),
  );

  const granted = permission?.granted === true;
  const reviewing = draft.photoUri !== null;
  const web = Platform.OS === 'web';
  const previewReady = preview === 'ready';
  const shutterDisabled = busy || !previewReady;
  const attachCamera = useCallback((view: CameraView | null) => {
    camera.current = view;
    if (view) setPreview('loading');
  }, []);

  useEffect(() => {
    if (!granted || !previewReady || reviewing || announced.current || screenReader === null)
      return;
    announced.current = true;
    if (screenReader) announce(`${tSpeech('report.camera.opened')}. ${t('report.camera.guide')}`);
  }, [granted, previewReady, reviewing, screenReader]);

  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, [reviewing, granted]);

  const close = () => {
    screen.current?.abort();
    if (router.canGoBack()) router.back();
    else router.replace('/map');
  };

  const canEdit = () =>
    screen.current?.signal.aborted === false &&
    !photoRequest.current &&
    !reportDraft.getState().sending;

  function showError(message: string) {
    if (screen.current?.signal.aborted !== false) return;
    setError(message);
    announce(message);
  }

  async function capture(
    readPhoto: () => Promise<{ uri: string; width: number; height: number }>,
    errorMessage: string,
  ) {
    const signal = screen.current?.signal;
    if (!signal || !canEdit()) return;
    photoRequest.current = signal;
    setTakingPhoto(true);
    setError(null);
    const draftId = reportDraft.getState().clientReportId;
    try {
      const photo = await readPhoto();
      if (signal.aborted) return;
      const shotAt = Date.now();
      const uri = await preparePhoto(photo.uri, photo);
      if (signal.aborted) return;
      const location = usesDirectNativeApi
        ? buffer.best(shotAt)
        : await freshFix(buffer, shotAt, signal);
      if (signal.aborted || reportDraft.getState().clientReportId !== draftId) return;
      reportDraft.update({ photoUri: uri, shotAt: new Date(shotAt).toISOString(), location });
      announce(t('report.camera.shot'));
      if (!usesDirectNativeApi && needsLocationCheck(location)) router.push('/report/location');
    } catch {
      if (!signal.aborted) showError(errorMessage);
    } finally {
      if (photoRequest.current === signal) {
        photoRequest.current = null;
        if (!signal.aborted) setTakingPhoto(false);
      }
    }
  }

  function shoot() {
    const view = camera.current;
    if (previewReady && view) {
      void capture(
        () => view.takePictureAsync({ quality: 0.9, exif: false }),
        t('report.camera.failed'),
      );
    }
  }

  function fixLocation() {
    if (canEdit()) router.push('/report/location');
  }

  async function submit() {
    const d = reportDraft.getState();
    const signal = screen.current?.signal;
    if (!signal || !canEdit() || !d.photoUri) return;
    if (!usesDirectNativeApi && !d.location) {
      fixLocation();
      return;
    }
    reportDraft.update({ sending: true });
    setError(null);
    try {
      if (usesDirectNativeApi) {
        const id = await localReports.save(d);
        if (reportDraft.getState().clientReportId !== d.clientReportId) return;
        reportDraft.reset();
        if (signal.aborted) return;
        announce(t('report.local.saved'));
        router.replace({ pathname: '/report/result/[reportId]', params: { reportId: id } });
        return;
      }
      const meta = buildMeta(d);
      const result = await sendReport(meta, d.photoUri);
      if (result.kind === 'offline') await outbox.add(meta, d.photoUri);
      const sameDraft = reportDraft.getState().clientReportId === d.clientReportId;
      if (!sameDraft) return;

      if (result.kind === 'ok' || result.kind === 'offline') {
        reportDraft.reset();
        if (signal.aborted) return;
        if (result.kind === 'offline') {
          announce(t('report.outbox.queued'));
          router.replace('/map');
        } else {
          const { report_id, public_code } = result.report;
          router.replace(`/report/result/${report_id}?code=${public_code}`);
        }
        return;
      }
      if (!signal.aborted) {
        showError(
          t(
            result.kind === 'daily_limit'
              ? 'report.error.daily_limit'
              : result.kind === 'out_of_area'
                ? 'report.error.out_of_area'
                : result.kind === 'photo'
                  ? 'report.error.photo'
                  : 'report.error.failed',
          ),
        );
      }
    } catch {
      if (!signal.aborted)
        showError(t(usesDirectNativeApi ? 'report.local.save_failed' : 'report.error.failed'));
    } finally {
      if (reportDraft.getState().clientReportId === d.clientReportId) {
        reportDraft.update({ sending: false });
      }
    }
  }

  const photoFile = (
    <PhotoFileButton
      disabled={busy}
      onPicked={(uri, size) =>
        void capture(async () => ({ uri, ...size }), t('report.camera.file_failed'))
      }
      onError={() => showError(t('report.camera.file_failed'))}
    />
  );

  if (!web && !permission && !reviewing) {
    return (
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colorAt('surface.bg'), padding: space['5'] }}
      >
        <AppText>{t('report.camera.starting')}</AppText>
      </SafeAreaView>
    );
  }

  if (!granted && !reviewing) {
    const waiting = web && (!permission || requesting);
    const retry = permission?.canAskAgain ? (
      <Button
        testID="report-request-permission"
        variant={HAS_PHOTO_FILE_FALLBACK ? 'secondary' : 'primary'}
        label={t('perm.camera.retry')}
        busy={requesting}
        disabled={busy}
        onPress={() => void request()}
      />
    ) : null;
    const errorNotice = error ? <InfoBox testID="camera-error" text={error} /> : null;
    const deniedText = usesDirectNativeApi ? 'report.local.camera_denied' : 'perm.camera.denied';
    const permissionText = waiting ? 'report.camera.starting' : deniedText;
    const permissionContent = (
      <>
        <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={cameraTitle}>
          <AppText variant="title">{cameraTitle}</AppText>
        </View>
        <EmptyState
          icon={waiting ? 'camera-outline' : 'camera-off-outline'}
          title={t(permissionText)}
          speech={tSpeech(permissionText)}
          alert={!waiting}
        />
        {photoFile}
        {web ? null : errorNotice}
        {web ? null : retry}
        <Button
          testID="open-settings"
          variant={HAS_PHOTO_FILE_FALLBACK || permission?.canAskAgain ? 'secondary' : 'primary'}
          label={t('report.open_settings')}
          onPress={() => void Linking.openSettings()}
        />
        <Button variant="secondary" label={t('report.camera.close')} onPress={close} />
        {web ? retry : null}
        {web ? errorNotice : null}
      </>
    );
    const spacing = { padding: space['5'], gap: space['4'] };
    return (
      <SafeAreaView
        testID={!permission ? 'camera-permission-checking' : 'camera-denied'}
        style={{
          flex: 1,
          backgroundColor: colorAt('surface.bg'),
          ...(web ? {} : spacing),
        }}
      >
        {web ? (
          <ScrollView contentContainerStyle={spacing}>{permissionContent}</ScrollView>
        ) : (
          permissionContent
        )}
      </SafeAreaView>
    );
  }

  if (!reviewing) {
    const previewError = preview === 'failed' ? t('bus.recognize.camera_error') : null;
    const currentError = error ?? previewError;
    return (
      <View style={{ flex: 1, backgroundColor: colorAt('ink.900') }}>
        {preview === 'failed' ? null : (
          <CameraView
            ref={attachCamera}
            testID="camera-view"
            style={{ flex: 1 }}
            facing="back"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onCameraReady={() => setPreview('ready')}
            onMountError={() => setPreview('failed')}
          />
        )}
        <SafeAreaView
          edges={['top', 'bottom']}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            justifyContent: 'space-between',
          }}
        >
          <View
            style={{ padding: space['4'], gap: space['2'], backgroundColor: colorAt('ink.900') }}
          >
            <View
              ref={titleRef}
              accessible
              accessibilityRole="header"
              accessibilityLabel={cameraTitle}
            >
              <AppText variant="headline" tone="ink.inverse">
                {cameraTitle}
              </AppText>
            </View>
            <AppText tone="ink.inverse">
              {t(usesDirectNativeApi ? 'report.local.privacy' : 'report.camera.privacy')}
            </AppText>
            {currentError ? (
              <AppText testID="camera-error" tone="ink.inverse" accessibilityRole="alert">
                {currentError}
              </AppText>
            ) : !previewReady ? (
              <AppText tone="ink.inverse" accessibilityLiveRegion="polite">
                {t('report.camera.starting')}
              </AppText>
            ) : null}
          </View>
          <View style={{ alignItems: 'center', padding: space['5'], gap: space['3'] }}>
            {preview === 'failed' ? (
              <>
                {photoFile}
                <Button
                  testID="report-camera-retry"
                  variant={HAS_PHOTO_FILE_FALLBACK ? 'secondary' : 'primary'}
                  label={t('a11y.retry')}
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setPreview('loading');
                  }}
                />
              </>
            ) : (
              <Pressable
                testID="shutter"
                accessibilityRole="button"
                accessibilityLabel={t('report.camera.shutter')}
                accessibilityState={{ busy: takingPhoto, disabled: shutterDisabled }}
                aria-busy={takingPhoto}
                aria-disabled={shutterDisabled}
                disabled={shutterDisabled}
                onPress={shoot}
                style={{
                  width: SHUTTER_SIZE,
                  height: SHUTTER_SIZE,
                  borderRadius: SHUTTER_SIZE / 2,
                  borderWidth: 6,
                  borderColor: colorAt('ink.inverse'),
                  backgroundColor: colorAt('brand.route'),
                }}
              />
            )}
            <Button
              variant="secondary"
              testID="camera-close"
              label={t('report.camera.close')}
              onPress={close}
            />
          </View>
        </SafeAreaView>
      </View>
    );
  }

  const loc = draft.location;
  const noLocation = usesDirectNativeApi ? 'report.local.no_location' : 'report.location.none';
  const locText = !loc
    ? t(noLocation)
    : loc.source === 'MAP_PICK' && loc.name
      ? t('report.location_picked', { name: loc.name })
      : t('report.location_summary', { m: loc.accuracy_m });
  const locSpeech = !loc
    ? tSpeech(noLocation)
    : loc.source === 'MAP_PICK' && loc.name
      ? t('report.location_picked', { name: loc.name })
      : tSpeech('report.location_summary', { m: loc.accuracy_m });

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={reviewTitle}>
          <AppText variant="title">{reviewTitle}</AppText>
        </View>
        <Image
          testID="review-photo"
          source={{ uri: draft.photoUri! }}
          accessible
          accessibilityLabel={t(
            usesDirectNativeApi ? 'report.local.review_photo' : 'report.review.photo',
          )}
          style={{ width: '100%', height: 260, borderRadius: radius.card }}
          resizeMode="cover"
        />
        {usesDirectNativeApi ? null : <VisionHintCard />}
        <View style={{ gap: space['2'] }}>
          <AppText testID="review-location" accessibilityLabel={locSpeech}>
            {locText}
          </AppText>
          <Button
            variant="secondary"
            testID="fix-location"
            label={t('report.location.fix')}
            disabled={busy}
            onPress={fixLocation}
          />
        </View>
        <View style={{ gap: space['1'] }}>
          <AppText variant="label">{t('report.note.add')}</AppText>
          <TextInput
            testID="report-note"
            value={draft.note}
            editable={!busy}
            onChangeText={(note) => {
              if (canEdit()) reportDraft.update({ note });
            }}
            maxLength={300}
            multiline
            accessibilityLabel={t('report.note.add')}
            accessibilityHint={t('report.note.hint')}
            style={{
              minHeight: 72,
              padding: space['3'],
              borderRadius: radius.control,
              borderWidth: 2,
              borderColor: colorAt('line.control'),
              backgroundColor: colorAt('surface.card'),
              color: colorAt('ink.900'),
              fontSize: typeRole('body').size,
            }}
          />
        </View>
        {error ? <InfoBox testID="report-error" text={error} /> : null}
        <Button
          testID="report-submit"
          label={t(usesDirectNativeApi ? 'report.local.save' : 'report.submit')}
          labelSuffix={t(
            usesDirectNativeApi ? 'report.local.privacy' : 'report.reflect_after_check',
          )}
          busy={draft.sending}
          disabled={takingPhoto}
          onPress={() => void submit()}
        />
        <Button
          variant="secondary"
          testID="report-retake"
          label={t('report.retake')}
          disabled={busy}
          onPress={() => {
            if (canEdit()) reportDraft.update({ photoUri: null, shotAt: null, location: null });
          }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
