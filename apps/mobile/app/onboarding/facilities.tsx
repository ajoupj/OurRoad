import type { FacilityInterest } from '@modu/contracts';
import { t } from '@modu/copy';
import { Button, ButtonRow } from '@modu/ui/native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FacilitiesForm } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepValue } from '../../src/features/onboarding/useStepValue.ts';
import { announce } from '../../src/platform/a11y.ts';

export default function FacilitiesStep() {
  const edit = useLocalSearchParams<{ mode?: string }>().mode === 'edit';
  const { value, set, commit, closeEdit, requestCloseEdit } = useStepValue<FacilityInterest[]>(
    edit,
    (s) => s.facility_interests,
    (s, v) => ({ ...s, facility_interests: v }),
  );
  const [error, setError] = useState(false);
  if (!value) return <Redirect href={edit ? '/(tabs)/settings' : '/onboarding/accessibility'} />;

  const finish = async () => {
    try {
      await commit(edit ? undefined : (s) => ({ ...s, onboarding_done: true }));
      setError(false);
      if (edit) {
        closeEdit();
      } else {
        announce(t('onb.saved'));
        router.replace('/map');
      }
    } catch {
      setError(true);
    }
  };

  return (
    <Scaffold
      step={edit ? undefined : 3}
      title={t('onb.fac.title')}
      backTo={edit ? '/(tabs)/settings' : undefined}
      onBack={requestCloseEdit}
      footer={
        edit ? (
          <Button testID="save" label={t('settings.save')} onPress={() => void finish()} />
        ) : (
          <ButtonRow>
            <Button
              testID="prev"
              variant="secondary"
              label={t('onb.prev')}
              onPress={() => router.back()}
            />
            <Button testID="finish" label={t('onb.save_start')} onPress={() => void finish()} />
          </ButtonRow>
        )
      }
    >
      <FacilitiesForm value={value} onChange={set} />
      {error ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
