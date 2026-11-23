import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, elevation, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import { TONE, type BannerTone } from './guidance-tone.ts';
import { Icon, type IconName } from './Icon.tsx';

export type { BannerTone } from './guidance-tone.ts';

export function GuidanceBanner(props: {
  tone: BannerTone;
  icon: IconName;
  text: string;
  speech?: string;
  alert?: boolean;
  testID?: string;
  children?: ReactNode;
}) {
  const c = TONE[props.tone];
  return (
    <View
      testID={props.testID}
      accessible={!props.children}
      accessibilityRole={props.alert ? 'alert' : undefined}
      accessibilityLabel={props.speech ?? props.text}
      accessibilityLiveRegion={props.alert ? 'assertive' : 'polite'}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space['3'],
        paddingVertical: space['3'],
        paddingHorizontal: space['4'],
        borderRadius: radius.card,
        borderWidth: props.tone === 'info' ? 1 : 2,
        borderColor: colorAt(c.border),
        backgroundColor: colorAt(c.bg),
        boxShadow: elevation['map-float'],
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name={props.icon} size={24} tone={c.icon} />
      </View>
      <View style={{ flex: 1, gap: space['2'] }}>
        <AppText variant="headline">{props.text}</AppText>
        {props.children}
      </View>
    </View>
  );
}

export function ProgressBar(props: { value: number; max: number; label: string; testID?: string }) {
  const max = Math.max(1, props.max);
  const value = Math.min(max, Math.max(0, props.value));
  return (
    <View
      testID={props.testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: 0, max, now: value }}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      style={{
        height: 10,
        borderRadius: radius.pill,
        backgroundColor: colorAt('surface.sunken'),
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: `${(value / max) * 100}%`,
          height: '100%',
          borderRadius: radius.pill,
          backgroundColor: colorAt('brand.teal'),
        }}
      />
    </View>
  );
}

export { GuidanceModal, type ModalAction } from './GuidanceModal.tsx';

export const MAP_FILL: ViewStyle = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 };

const TAG_TONE = {
  plain: { bg: 'surface.sunken', border: 'surface.sunken', icon: 'ink.600' },
  ok: { bg: 'brand.teal-bg', border: 'brand.teal-bg', icon: 'brand.teal' },
  alert: { bg: 'brand.coral-bg', border: 'brand.coral', icon: 'brand.coral' },
} as const;

export function Tag(props: {
  icon: IconName;
  tone?: keyof typeof TAG_TONE;
  children: string;
  testID?: string;
}) {
  const c = TAG_TONE[props.tone ?? 'plain'];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['1'],
        paddingHorizontal: space['3'],
        paddingVertical: space['1'],
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colorAt(c.border),
        backgroundColor: colorAt(c.bg),
      }}
    >
      <Icon name={props.icon} size={18} tone={c.icon} />
      <AppText testID={props.testID} variant="label" weight={700}>
        {props.children}
      </AppText>
    </View>
  );
}

export function Note(props: {
  icon: IconName;
  k: CopyKey;
  params?: Record<string, string | number>;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      accessible
      accessibilityLabel={tSpeech(props.k, props.params)}
      style={{ flexDirection: 'row', gap: space['2'], alignItems: 'center' }}
    >
      <Icon name={props.icon} size={20} tone="ink.600" />
      <AppText variant="label" tone="ink.600" style={{ flex: 1 }}>
        {t(props.k, props.params)}
      </AppText>
    </View>
  );
}
