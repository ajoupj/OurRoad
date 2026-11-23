import { t } from '@modu/copy';
import { Button, ButtonRow } from '@modu/ui/native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ConditionsForm, type ConditionsValue } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepValue } from '../../src/features/onboarding/useStepValue.ts';
import { routeLevelOf } from '../../src/features/settings/schema.ts';

export default function ConditionsStep() {
  const edit = useLocalSearchParams<{ mode?: string }>().mode === 'edit';
  const { value, set, commit, closeEdit, requestCloseEdit } = useStepValue<ConditionsValue>(
    edit,
    (s) => ({
      constraints: s.constraints,
      preferences: s.preferences,
      ...(s.wheelchair_width_cm !== undefined
        ? { wheelchair_width_cm: s.wheelchair_width_cm }
        : {}),
      route_level: routeLevelOf(s),
    }),
    (s, v) => {
      const next = {
        ...s,
        constraints: v.constraints,
        preferences: v.preferences,
        route_level: v.route_level,
      };
      if (v.wheelchair_width_cm === undefined) delete next.wheelchair_width_cm;
      else next.wheelchair_width_cm = v.wheelchair_width_cm;
      return next;
    },
  );
  const [error, setError] = useState(false);
  if (!value) return <Redirect href={edit ? '/(tabs)/settings' : '/onboarding/accessibility'} />;

  const save = async (then: () => void) => {
    try {
      await commit();
      setError(false);
      then();
    } catch {
      setError(true);
    }
  };

  return (
    <Scaffold
      step={edit ? undefined : 2}
      title={t('onb.cond.title')}
      backTo={edit ? '/(tabs)/settings' : undefined}
      onBack={requestCloseEdit}
      footer={
        edit ? (
          <Button testID="save" label={t('settings.save')} onPress={() => void save(closeEdit)} />
        ) : (
          <ButtonRow>
            <Button
              testID="prev"
              variant="secondary"
              label={t('onb.prev')}
              onPress={() => router.back()}
            />
            <Button
              testID="next"
              label={t('onb.next')}
              onPress={() => void save(() => router.push('/onboarding/facilities'))}
            />
          </ButtonRow>
        )
      }
    >
      <ConditionsForm value={value} onChange={set} />
      {error ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
