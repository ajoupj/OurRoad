import { t, tSpeech } from '@modu/copy';
import { Button, ButtonRow } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityForm } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { settingsStore, useSettings } from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';

export default function AccessibilityStep() {
  const screenReaderOn = useScreenReaderEnabled();
  const { settings, autoVoiced } = useSettings();
  const [error, setError] = useState(false);

  useEffect(() => {
    if (screenReaderOn === null) return;
    const created = settingsStore.ensureDraft(screenReaderOn);
    if (created && screenReaderOn) announce(tSpeech('onb.a11y.sr_detected'));
  }, [screenReaderOn]);

  if (!settings || screenReaderOn === null) return null;

  const next = async () => {
    try {
      await settingsStore.persist();
      setError(false);
      router.push('/onboarding/conditions');
    } catch {
      setError(true);
    }
  };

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
            onPress={() => router.back()}
          />
          <Button testID="next" label={t('onb.next')} onPress={() => void next()} />
        </ButtonRow>
      }
    >
      <AccessibilityForm
        value={settings.accessibility}
        onChange={(accessibility) => settingsStore.update((s) => ({ ...s, accessibility }))}
        screenReaderOn={screenReaderOn}
        autoVoiced={autoVoiced}
        scaleAnnounceKey="onb.a11y.text_scale_changed"
      />
      {error ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
