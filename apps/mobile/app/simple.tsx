import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHere } from '../src/features/map/here.ts';
import { goToFavorite } from '../src/features/map/home.tsx';
import { findNearestToilet, goToToilet } from '../src/features/map/toilet.ts';
import { useFavorites } from '../src/features/search/stores.ts';
import { useSettings } from '../src/features/settings/index.ts';
import { routeLevelOf } from '../src/features/settings/schema.ts';
import { announce } from '../src/platform/a11y.ts';
import { GuidanceBanner } from '../src/ui/Guidance.tsx';
import { Icon, type IconName } from '../src/ui/Icon.tsx';
import { openCard } from '../src/ui/show-card.ts';

export default function SimpleHome() {
  const { items } = useFavorites();
  const { settings } = useSettings();
  const here = useHere();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const [note, setNote] = useState<CopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);
  const home = items.find((f) => f.label === 'HOME');

  const say = (key: CopyKey) => {
    setNote(key);
    announce(t(key));
  };
  const toilet = () => {
    if (busy) return;
    if (here.kind !== 'ok') return say('toilet.need_location');
    setBusy(true);
    say('toilet.searching');
    void findNearestToilet(
      { lat: here.lat, lng: here.lng },
      settings?.constraints ?? [],
      routeLevelOf(settings),
    )
      .then((r) => {
        if (r.kind === 'ok') {
          setNote(null);
          goToToilet(r.item);
        } else say(r.kind === 'none' ? 'toilet.none' : 'toilet.failed');
      })
      .finally(() => setBusy(false));
  };

  return (
    <SafeAreaView
      testID="simple"
      edges={['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.card') }}
    >
      <ScrollView contentContainerStyle={{ padding: space['5'], gap: space['4'] }}>
        <View ref={titleRef} accessible accessibilityRole="header">
          <AppText variant="tab-title">{t('simple.title')}</AppText>
        </View>
        <BigButton
          testID="simple-home"
          icon="home"
          label={t(home ? 'simple.home' : 'simple.home_set')}
          detail={home?.name}
          primary
          onPress={() =>
            home ? goToFavorite(home) : router.push('/search?field=favorite&label=HOME')
          }
        />
        <BigButton
          testID="simple-transit"
          icon="bus"
          label={t('tab.bus')}
          onPress={() => router.navigate('/(tabs)/bus')}
        />
        <BigButton
          testID="simple-toilet"
          icon="toilet"
          tone="brand.teal"
          label={t('simple.toilet')}
          onPress={toilet}
        />
        {note ? (
          <GuidanceBanner
            testID="simple-toilet-note"
            tone="info"
            icon="toilet"
            text={t(note)}
            alert={note !== 'toilet.searching'}
          />
        ) : null}
        <BigButton
          testID="simple-search"
          icon="magnify"
          label={t('simple.search')}
          onPress={() => router.push('/search?field=destination&next=routes')}
        />
        <BigButton
          testID="simple-help"
          icon="hand-wave-outline"
          tone="brand.coral-deep"
          label={t('simple.help')}
          onPress={() => openCard({ kind: 'help' })}
        />
        <View style={{ flexDirection: 'row', gap: space['3'] }}>
          <SmallLink
            testID="simple-map"
            icon="map-outline"
            label={t('simple.map')}
            onPress={() => router.push('/map')}
          />
          <SmallLink
            testID="simple-settings"
            icon="cog-outline"
            label={t('simple.settings')}
            onPress={() => router.push('/settings')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function BigButton(props: {
  testID: string;
  icon: IconName;
  label: string;
  detail?: string;
  tone?: string;
  primary?: boolean;
  onPress: () => void;
}) {
  const fg = props.primary ? 'ink.inverse' : 'ink.900';
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.detail ? `${props.label}, ${props.detail}` : props.label}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minHeight: 96,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['4'],
        paddingHorizontal: space['5'],
        paddingVertical: space['4'],
        borderRadius: radius.card,
        borderWidth: props.primary ? 0 : 2,
        borderColor: colorAt('line.control'),
        backgroundColor: colorAt(
          props.primary ? 'brand.route' : pressed ? 'surface.sunken' : 'surface.card',
        ),
        opacity: pressed && props.primary ? 0.9 : 1,
      })}
    >
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colorAt(props.primary ? 'ink.inverse' : 'surface.sunken'),
        }}
      >
        <Icon
          name={props.icon}
          size={32}
          tone={props.primary ? 'brand.route' : (props.tone ?? 'ink.900')}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <AppText variant="title" tone={fg}>
          {props.detail ? `${props.label} ` : props.label}
        </AppText>
        {props.detail ? (
          <AppText tone={props.primary ? 'ink.inverse' : 'ink.600'}>{props.detail}</AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function SmallLink(props: { testID: string; icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space['2'],
        borderRadius: radius.pill,
        backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.sunken'),
      })}
    >
      <Icon name={props.icon} size={22} />
      <AppText weight={700}>{props.label}</AppText>
    </Pressable>
  );
}
