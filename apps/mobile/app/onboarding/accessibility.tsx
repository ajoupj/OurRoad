import { t, tSpeech } from '@modu/copy';
import { Button, ButtonRow } from '@modu/ui/native';
import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { AccessibilityForm } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepSubmit } from '../../src/features/onboarding/useStepSubmit.ts';
import { settingsStore, useSettings } from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { backOrReplace } from '../../src/ui/BackButton.tsx';

export default function AccessibilityStep() {
  const screenReaderOn = useScreenReaderEnabled();
  const { settings, autoVoiced } = useSettings();
  const { submit, saving, failed } = useStepSubmit();

  useEffect(() => {
    if (screenReaderOn === null) return;
    const created = settingsStore.ensureDraft(screenReaderOn);
    if (created && screenReaderOn) announce(tSpeech('onb.a11y.sr_detected'));
  }, [screenReaderOn]);

  if (!settings || screenReaderOn === null) return null;
  if (settings.onboarding_done) return <Redirect href="/map" />;

  return (
    <Scaffold
      step={1}
      title={t('onb.a11y.title')}
      footer={
        <ButtonRow>
          <Button
            testID="prev"
            variant="secondary"
            label={t('onb.prev')}
            onPress={() => backOrReplace('/onboarding/permissions')}
          />
          <Button
            testID="next"
            label={t('onb.next')}
            busy={saving}
            onPress={() =>
              void submit(settingsStore.persist, () => router.push('/onboarding/route-type'))
            }
          />
        </ButtonRow>
      }
    >
      <AccessibilityForm
        value={settings.accessibility}
        onChange={(accessibility) => {
          if (!saving) settingsStore.update((s) => ({ ...s, accessibility }));
        }}
        screenReaderOn={screenReaderOn}
        autoVoiced={autoVoiced}
        scaleAnnounceKey="onb.a11y.text_scale_changed"
      />
      {failed ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
