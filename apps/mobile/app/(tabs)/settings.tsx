import { t, tSpeech } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router } from 'expo-router';
import { Alert, View } from 'react-native';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { AccessibilityForm, conditionsSummary } from '../../src/features/onboarding/forms.tsx';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { PROFILE_ICONS, profileName } from '../../src/features/routes/RouteProfileChoices.tsx';
import { tripStore } from '../../src/features/search/stores.ts';
import {
  addToday,
  baseConditions,
  DisplayForm,
  localDay,
  removeToday,
  routeLevelOf,
  routeProfileOf,
  setTired,
  settingsStore,
  tiredActive,
  todayActive,
  TODAY_CONSTRAINTS,
  useSettings,
} from '../../src/features/settings/index.ts';
import { announce, useScreenReaderEnabled } from '../../src/platform/a11y.ts';
import { LinkRow, SectionCard, ToggleRow } from '../../src/ui/ListRow.tsx';

export default function SettingsTab() {
  const { settings } = useSettings();
  const screenReaderOn = useScreenReaderEnabled() ?? false;
  if (!settings) {
    return (
      <Scaffold title={t('settings.title')} surface="card">
        <Button
          testID="start-settings"
          label={t('onb.begin')}
          onPress={() => router.push('/onboarding/accessibility')}
        />
      </Scaffold>
    );
  }
  const day = localDay(new Date());
  const todayOn = todayActive(settings, day);
  const todayUseful = todayOn || TODAY_CONSTRAINTS.some((c) => !settings.constraints.includes(c));
  const tiredOn = tiredActive(settings, day);
  const routeProfile = routeProfileOf(settings);

  const resetAll = () =>
    Alert.alert(t('settings.reset.confirm_title'), t('settings.reset.confirm_body'), [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('settings.reset.confirm'),
        style: 'destructive',
        onPress: () => {
          void settingsStore.reset().then(() => {
            tripStore.reset();
            router.replace('/');
          });
        },
      },
    ]);

  return (
    <Scaffold title={t('settings.title')} surface="card">
      <SectionCard title={t('settings.group.route')}>
        <LinkRow
          testID="edit-route-type"
          icon={PROFILE_ICONS[routeProfile]}
          title={t('settings.route_type')}
          detail={profileName(routeProfile)}
          onPress={() => router.push('/onboarding/route-type?mode=edit')}
        />
        <LinkRow
          testID="edit-custom-route"
          icon="tune-variant"
          iconTone="teal"
          title={t('settings.custom_route')}
          detail={t('settings.custom_route.detail')}
          speech={conditionsSummary({
            ...baseConditions(settings),
            route_level: routeLevelOf(settings),
          })}
          onPress={() => router.push('/settings/custom-route')}
        />
        {todayUseful ? (
          <ToggleRow
            testID="toggle-today"
            icon="calendar-today"
            iconTone="coral"
            title={t('today.title')}
            detail={t('today.detail')}
            value={todayOn}
            onChange={(on) => {
              const next = settingsStore.update((s) => (on ? addToday(s, day) : removeToday(s)));
              void settingsStore.persist(next);
              announce(t(on ? 'today.on' : 'today.off'));
            }}
          />
        ) : null}
        <ToggleRow
          testID="toggle-tired"
          icon="battery-low"
          iconTone="coral"
          title={t('tired.title')}
          detail={t('tired.detail')}
          value={tiredOn}
          onChange={(on) => {
            const next = settingsStore.update((s) => setTired(s, day, on));
            void settingsStore.persist(next);
            announce(t(on ? 'tired.on' : 'tired.off'));
          }}
        />
        <LinkRow
          testID="edit-facilities"
          icon="map-marker-star-outline"
          iconTone="teal"
          title={t('settings.section.facilities')}
          detail={t('settings.facilities.summary', { n: settings.facility_interests.length })}
          onPress={() => router.push('/onboarding/facilities?mode=edit')}
        />
      </SectionCard>
      <View style={{ gap: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('settings.group.guide')}
        </AppText>
        <AccessibilityForm
          value={settings.accessibility}
          onChange={(accessibility) => {
            const next = settingsStore.update((s) => ({ ...s, accessibility }));
            void settingsStore.persist(next);
          }}
          screenReaderOn={screenReaderOn}
          autoVoiced={false}
          scaleAnnounceKey="settings.text_scale.saved"
          compact
        />
      </View>
      <View style={{ gap: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('settings.group.view')}
        </AppText>
        <DisplayForm
          compact
          settings={settings}
          onChange={(display) => {
            const next = settingsStore.update((s) => ({ ...s, display }));
            void settingsStore.persist(next);
          }}
        />
      </View>
      <SectionCard title={t('settings.group.records')}>
        <LinkRow
          testID="open-favorites"
          icon="star-outline"
          iconTone="coral"
          title={t('settings.favorites')}
          speech={tSpeech('fav.device_only')}
          onPress={() => router.navigate('/(tabs)/favorites')}
        />
        <LinkRow
          testID="open-my-reports"
          icon="camera-outline"
          iconTone="teal"
          title={t(usesDirectNativeApi ? 'report.local.list_title' : 'settings.my_reports')}
          speech={tSpeech(usesDirectNativeApi ? 'report.local.storage' : 'report.mine.device_note')}
          onPress={() => router.push('/settings/my-reports')}
        />
      </SectionCard>
      <SectionCard title={t('settings.group.info')}>
        <LinkRow
          testID="open-about"
          icon="map-marker-path"
          iconTone="blue"
          title={t('landing.about')}
          onPress={() => router.push('/about')}
        />
        <LinkRow
          testID="open-data-sources"
          icon="information-outline"
          iconTone="neutral"
          title={t('settings.sources')}
          onPress={() => router.push('/settings/data-sources')}
        />
        <LinkRow
          testID="reset"
          icon="restore"
          iconTone="danger"
          title={t('settings.reset')}
          onPress={resetAll}
        />
      </SectionCard>
    </Scaffold>
  );
}
