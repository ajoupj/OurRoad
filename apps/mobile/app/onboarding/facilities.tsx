import type { FacilityInterest } from '@modu/contracts';
import { t } from '@modu/copy';
import { Button, ButtonRow } from '@modu/ui/native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { FacilitiesForm } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepSubmit } from '../../src/features/onboarding/useStepSubmit.ts';
import { useStepValue } from '../../src/features/onboarding/useStepValue.ts';
import { hasTripCoordinates, tripStore } from '../../src/features/search/stores.ts';
import { announce } from '../../src/platform/a11y.ts';
import { backOrReplace } from '../../src/ui/BackButton.tsx';

export default function FacilitiesStep() {
  const edit = useLocalSearchParams<{ mode?: string }>().mode === 'edit';
  const { value, set, commit, closeEdit, requestCloseEdit, onboardingDone } = useStepValue<
    FacilityInterest[]
  >(
    edit,
    (s) => s.facility_interests,
    (s, v) => ({ ...s, facility_interests: v }),
  );
  const { submit, saving, failed } = useStepSubmit();
  if (!edit && onboardingDone) {
    return (
      <Redirect href={hasTripCoordinates(tripStore.getState().destination) ? '/routes' : '/map'} />
    );
  }
  if (!value) return <Redirect href={edit ? '/(tabs)/settings' : '/onboarding/accessibility'} />;

  const finish = () =>
    void submit(
      () => commit(edit ? undefined : (s) => ({ ...s, onboarding_done: true })),
      () => {
        if (edit) {
          closeEdit();
        } else {
          const resumeRoute = hasTripCoordinates(tripStore.getState().destination);
          announce(t(resumeRoute ? 'onb.saved_route' : 'onb.saved'));
          router.replace(resumeRoute ? '/routes' : '/map');
        }
      },
    );

  return (
    <Scaffold
      step={edit ? undefined : 3}
      title={t('onb.fac.title')}
      backTo={edit ? '/(tabs)/settings' : undefined}
      onBack={requestCloseEdit}
      footer={
        edit ? (
          <Button testID="save" label={t('settings.save')} busy={saving} onPress={finish} />
        ) : (
          <ButtonRow>
            <Button
              testID="prev"
              variant="secondary"
              label={t('onb.prev')}
              onPress={() => backOrReplace('/onboarding/route-type')}
            />
            <Button testID="finish" label={t('onb.save_start')} busy={saving} onPress={finish} />
          </ButtonRow>
        )
      }
    >
      <FacilitiesForm
        value={value}
        onChange={(interests) => {
          if (!saving) set(interests);
        }}
      />
      {failed ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
