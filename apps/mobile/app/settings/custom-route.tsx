import { t } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { ConditionsForm, type ConditionsValue } from '../../src/features/onboarding/forms.tsx';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepSubmit } from '../../src/features/onboarding/useStepSubmit.ts';
import { useStepValue } from '../../src/features/onboarding/useStepValue.ts';
import { ProfileIcon, profileName } from '../../src/features/routes/RouteProfileChoices.tsx';
import {
  applyCustomRouteConditions,
  baseConditions,
  routeLevelOf,
  routeProfileOf,
  type DeviceSettings,
} from '../../src/features/settings/index.ts';
import { announce } from '../../src/platform/a11y.ts';
import { SectionCard } from '../../src/ui/ListRow.tsx';

function editingConditions(settings: DeviceSettings): ConditionsValue {
  return {
    ...baseConditions(settings),
    wheelchair_width_cm: settings.wheelchair_width_cm,
    route_level: routeLevelOf(settings),
  };
}

export default function CustomRouteSettings() {
  const { settings, value, set, commit, closeEdit, requestCloseEdit } =
    useStepValue<ConditionsValue>(true, editingConditions, applyCustomRouteConditions);
  const { submit, saving, failed } = useStepSubmit();
  if (!settings || !value) return <Redirect href="/(tabs)/settings" />;

  const activeProfile = routeProfileOf(settings);
  const activeLabel = t('custom.now', { name: profileName(activeProfile) });
  const pendingLabel =
    JSON.stringify(value) !== JSON.stringify(editingConditions(settings))
      ? t('custom.pending')
      : null;
  const save = () =>
    void submit(commit, () => {
      announce(t('custom.saved'));
      closeEdit();
    });

  return (
    <Scaffold
      title={t('custom.title')}
      sub={t('custom.sub')}
      backTo="/(tabs)/settings"
      onBack={requestCloseEdit}
      footer={
        <View style={{ gap: space['2'] }}>
          {failed ? <ErrorLine text={t('onb.save_failed')} /> : null}
          <Button testID="save" label={t('settings.save')} busy={saving} onPress={save} />
        </View>
      }
    >
      <SectionCard>
        <View
          testID="custom-now"
          accessible
          accessibilityLabel={pendingLabel ? `${activeLabel}. ${pendingLabel}` : activeLabel}
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space['3'],
            padding: space['3'],
          }}
        >
          <ProfileIcon profile={activeProfile} />
          <View style={{ flex: 1, gap: space['1'] }}>
            <AppText weight={700}>{activeLabel}</AppText>
            {pendingLabel ? (
              <AppText testID="custom-pending" variant="label" tone="ink.600">
                {pendingLabel}
              </AppText>
            ) : null}
          </View>
        </View>
      </SectionCard>
      <ConditionsForm
        value={value}
        onChange={(conditions) => {
          if (!saving) set(conditions);
        }}
      />
    </Scaffold>
  );
}
