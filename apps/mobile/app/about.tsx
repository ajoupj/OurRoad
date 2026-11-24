import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DataSourceCredits } from '../src/features/settings/DataSourceCredits.tsx';
import { BackButton } from '../src/ui/BackButton.tsx';
import { BrandTile } from '../src/ui/BrandTile.tsx';
import { Icon, type IconName } from '../src/ui/Icon.tsx';
import { LinkRow, SectionCard } from '../src/ui/ListRow.tsx';

const MISSION: { icon: IconName; title: CopyKey; body: CopyKey }[] = [
  { icon: 'map-marker-path', title: 'about.mission.routes', body: 'about.mission.routes_detail' },
  { icon: 'bus', title: 'landing.pillar.bus.title', body: 'landing.pillar.bus.body' },
  {
    icon: 'account-multiple-plus-outline',
    title: 'landing.pillar.together.title',
    body: 'landing.pillar.together.body',
  },
];

const NAME: { glyph: CopyKey; title: CopyKey; body: CopyKey }[] = [
  { glyph: 'landing.name.mo.glyph', title: 'landing.name.mo.title', body: 'landing.name.mo.body' },
  { glyph: 'landing.name.ui.glyph', title: 'landing.name.ui.title', body: 'landing.name.ui.body' },
  {
    glyph: 'landing.name.gil.glyph',
    title: 'landing.name.gil.title',
    body: 'landing.name.gil.body',
  },
];

const PROMISES: { icon: IconName; screen: CopyKey; speech: CopyKey }[] = [
  {
    icon: 'check-decagram-outline',
    screen: 'about.promise.checked',
    speech: 'about.promise.checked',
  },
  {
    icon: 'eye-outline',
    screen: 'onb.start.obstacle_kw',
    speech: 'disclaimer.no_realtime_obstacle',
  },
  { icon: 'satellite-variant', screen: 'onb.start.env_kw', speech: 'disclaimer.env_reference' },
  { icon: 'cellphone-lock', screen: 'about.promise.device', speech: 'about.promise.device' },
  { icon: 'account-off-outline', screen: 'about.promise.no_type', speech: 'about.promise.no_type' },
];

function SectionHead({ children }: { children: string }) {
  return (
    <AppText variant="headline" accessibilityRole="header">
      {children}
    </AppText>
  );
}

export default function About() {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.card') }}
    >
      <ScrollView
        contentContainerStyle={{
          padding: space['5'],
          gap: space['6'],
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <BackButton testID="about-back" fallback="/settings" />
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            style={{ flex: 1, minWidth: 0 }}
          >
            <AppText variant="headline">{t('landing.about')}</AppText>
          </View>
        </View>

        <View
          testID="about-hero"
          style={{
            borderRadius: radius.sheet,
            backgroundColor: colorAt('brand.navy'),
            padding: space['6'],
            gap: space['3'],
            overflow: 'hidden',
          }}
        >
          <BrandTile size={48} />
          <AppText variant="label" weight={700} tone="ink.inverse">
            {t('landing.brand_tag')}
          </AppText>
          <AppText variant="tab-title" tone="ink.inverse">
            {t('landing.closing.title')}
          </AppText>
          <AppText tone="ink.inverse">{t('landing.closing.sub')}</AppText>
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
            style={{ flexDirection: 'row', alignItems: 'center', marginTop: space['2'] }}
          >
            {['brand.mint', 'brand.sky', 'brand.coral'].map((c, i) => (
              <View
                key={c}
                style={{ flexDirection: 'row', alignItems: 'center', flex: i < 2 ? 1 : 0 }}
              >
                <View
                  style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colorAt(c) }}
                />
                {i < 2 ? (
                  <View
                    style={{
                      flex: 1,
                      height: 2,
                      backgroundColor: colorAt('ink.inverse'),
                      opacity: 0.5,
                    }}
                  />
                ) : null}
              </View>
            ))}
          </View>
        </View>

        <View style={{ gap: space['2'] }}>
          <SectionHead>{t('landing.vision.eyebrow')}</SectionHead>
          <AppText variant="title">{t('landing.vision.title')}</AppText>
        </View>

        <View style={{ gap: space['3'] }}>
          <SectionHead>{t('about.mission.title')}</SectionHead>
          {MISSION.map((m, i) => (
            <View
              key={m.title}
              testID={`about-mission-${i + 1}`}
              accessible
              accessibilityLabel={`${t(m.title)}, ${t(m.body)}`}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: space['3'],
                paddingTop: i === 0 ? 0 : space['3'],
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: colorAt('line.divider'),
              }}
            >
              <Icon name={m.icon} size={22} tone="brand.route-ink" />
              <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
                <AppText variant="headline">{t(m.title)}</AppText>
                <AppText tone="ink.600">{t(m.body)}</AppText>
              </View>
            </View>
          ))}
        </View>

        <View style={{ gap: space['3'] }}>
          <SectionHead>{t('about.name.title')}</SectionHead>
          <View
            style={{
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: colorAt('line.card'),
              overflow: 'hidden',
            }}
          >
            {NAME.map((n, i) => (
              <View
                key={n.glyph}
                accessible
                accessibilityLabel={`${t(n.glyph)}, ${t(n.title)}, ${t(n.body)}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space['3'],
                  padding: space['4'],
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderTopColor: colorAt('line.divider'),
                }}
              >
                <View style={{ minWidth: space['6'], alignItems: 'center' }}>
                  <AppText variant="title" tone="brand.route">
                    {t(n.glyph)}
                  </AppText>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
                  <AppText variant="headline">{t(n.title)}</AppText>
                  <AppText tone="ink.600">{t(n.body)}</AppText>
                </View>
              </View>
            ))}
          </View>
        </View>

        <View style={{ gap: space['3'] }}>
          <SectionHead>{t('about.promise.title')}</SectionHead>
          <View style={{ gap: space['2'] }}>
            {PROMISES.map((p) => (
              <View
                key={p.screen}
                accessible
                accessibilityLabel={tSpeech(p.speech)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'] }}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colorAt('surface.sunken'),
                  }}
                >
                  <Icon name={p.icon} size={20} tone="ink.900" />
                </View>
                <AppText weight={600} style={{ flex: 1, minWidth: 0 }}>
                  {t(p.screen)}
                </AppText>
              </View>
            ))}
          </View>
        </View>

        <DataSourceCredits testID="about-source-credits" />
        <SectionCard>
          <LinkRow
            testID="about-sources"
            icon="information-outline"
            iconTone="neutral"
            title={t('settings.sources.title')}
            onPress={() => router.push('/settings/data-sources')}
          />
        </SectionCard>

        <Button testID="about-close" label={t('about.close')} onPress={close} />
      </ScrollView>
    </SafeAreaView>
  );
}
