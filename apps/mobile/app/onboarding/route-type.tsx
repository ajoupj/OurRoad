import { t } from '@modu/copy';
import { radius, size, space } from '@modu/ui';
import { AppText, Button, ButtonRow, useColorAt } from '@modu/ui/native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Pressable } from 'react-native';
import { ErrorLine, Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { useStepSubmit } from '../../src/features/onboarding/useStepSubmit.ts';
import { useStepValue } from '../../src/features/onboarding/useStepValue.ts';
import {
  profileName,
  RouteProfileChoices,
  useProfileOneColumn,
  withRo,
} from '../../src/features/routes/RouteProfileChoices.tsx';
import {
  applyCustomRouteConditions,
  baseConditions,
  routeLevelOf,
  routeProfileOf,
  type DeviceSettings,
  type RouteProfileChoice,
} from '../../src/features/settings/schema.ts';
import { announce } from '../../src/platform/a11y.ts';
import { backOrReplace } from '../../src/ui/BackButton.tsx';
import { Icon } from '../../src/ui/Icon.tsx';
import { LinkRow, SectionCard } from '../../src/ui/ListRow.tsx';

function withRouteProfile(
  settings: DeviceSettings,
  route_profile: RouteProfileChoice,
): DeviceSettings {
  if (route_profile === 'CUSTOM' && settings.custom_conditions) {
    return applyCustomRouteConditions(settings, {
      ...settings.custom_conditions,
      wheelchair_width_cm: settings.wheelchair_width_cm,
      route_level: routeLevelOf(settings),
    });
  }
  if (
    route_profile !== 'CUSTOM' &&
    !settings.custom_conditions &&
    routeProfileOf(settings) === 'CUSTOM'
  ) {
    return { ...settings, route_profile, custom_conditions: baseConditions(settings) };
  }
  return { ...settings, route_profile };
}

export default function RouteTypeStep() {
  const edit = useLocalSearchParams<{ mode?: string }>().mode === 'edit';
  const oneColumn = useProfileOneColumn();
  const colorAt = useColorAt();
  const {
    settings,
    value,
    set,
    commit,
    closeEdit,
    requestCloseEdit,
    requestLeave,
    onboardingDone,
  } = useStepValue<RouteProfileChoice>(edit, routeProfileOf, withRouteProfile);
  const { submit, saving, failed } = useStepSubmit();
  if (!edit && onboardingDone) return <Redirect href="/map" />;
  if (!value) return <Redirect href={edit ? '/(tabs)/settings' : '/onboarding/accessibility'} />;

  const custom =
    edit && settings
      ? (settings.custom_conditions ??
        (routeProfileOf(settings) === 'CUSTOM' ? baseConditions(settings) : null))
      : null;
  const openCustom = () => {
    if (!saving) requestLeave(() => router.replace('/settings/custom-route'));
  };
  const change = (profile: RouteProfileChoice) => {
    if (saving) return;
    set(profile);
    announce(t('profile.chosen', { name_ro: withRo(profileName(profile)) }));
  };
  return (
    <Scaffold
      fill={!oneColumn}
      step={edit ? undefined : 2}
      title={t(edit ? 'settings.route_type' : 'profile.title')}
      backTo={edit ? '/(tabs)/settings' : undefined}
      onBack={requestCloseEdit}
      titleAction={
        edit && !oneColumn ? (
          <Pressable
            testID="open-custom-route"
            accessibilityRole="button"
            accessibilityLabel={`${t('profile.custom_link')}. ${t('profile.custom_link.detail')}`}
            disabled={saving}
            onPress={openCustom}
            style={({ pressed }) => ({
              minHeight: size['touch-min-android-dp'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['1'],
              paddingHorizontal: space['3'],
              borderRadius: radius.pill,
              backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.selected'),
            })}
          >
            <Icon name="tune-variant" size={18} tone="brand.route-ink" />
            <AppText variant="label" weight={700} tone="brand.route-ink">
              {t('profile.custom_link')}
            </AppText>
            <Icon name="chevron-right" size={18} tone="brand.route-ink" />
          </Pressable>
        ) : undefined
      }
      footer={
        edit ? (
          <Button
            testID="save"
            label={t('settings.save')}
            busy={saving}
            onPress={() => void submit(commit, closeEdit)}
          />
        ) : (
          <ButtonRow>
            <Button
              testID="prev"
              variant="secondary"
              label={t('onb.prev')}
              onPress={() => backOrReplace('/onboarding/accessibility')}
            />
            <Button
              testID="next"
              label={t('onb.next')}
              busy={saving}
              onPress={() => void submit(commit, () => router.push('/onboarding/facilities'))}
            />
          </ButtonRow>
        )
      }
    >
      <RouteProfileChoices value={value} custom={custom} onChange={change} fill />
      {edit && oneColumn ? (
        <SectionCard>
          <LinkRow
            testID="open-custom-route"
            icon="tune-variant"
            iconTone="teal"
            title={t('profile.custom_link')}
            detail={t('profile.custom_link.detail')}
            onPress={openCustom}
          />
        </SectionCard>
      ) : null}
      {failed ? <ErrorLine text={t('onb.save_failed')} /> : null}
    </Scaffold>
  );
}
