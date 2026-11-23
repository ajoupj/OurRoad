import { colorAt, motion, radius, size, space } from '@modu/ui';
import { AppText, useMotionDuration } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { I18nManager, Platform, Pressable, View, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon.tsx';
import { spaceActivationKeys } from './web-choice-keys.ts';

export type TileTone = 'blue' | 'teal' | 'coral' | 'neutral' | 'danger';
const TILE: Record<TileTone, { bg: string; fg: string }> = {
  blue: { bg: 'surface.selected', fg: 'brand.route' },
  teal: { bg: 'brand.teal-bg', fg: 'brand.teal' },
  coral: { bg: 'brand.coral-bg', fg: 'brand.coral' },
  neutral: { bg: 'surface.sunken', fg: 'ink.600' },
  danger: { bg: 'status.danger-bg', fg: 'status.danger' },
};

export function IconTile({ icon, tone = 'blue' }: { icon: IconName; tone?: TileTone }) {
  const c = TILE[tone];
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: radius.inner,
        backgroundColor: colorAt(c.bg),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={22} tone={c.fg} />
    </View>
  );
}

export function SectionCard(props: { title?: string; children: ReactNode; testID?: string }) {
  return (
    <View testID={props.testID} style={{ gap: space['2'] }}>
      {props.title ? (
        <AppText variant="headline" accessibilityRole="header">
          {props.title}
        </AppText>
      ) : null}
      <View
        style={{
          borderRadius: radius.card,
          backgroundColor: colorAt('surface.card'),
          borderWidth: 1,
          borderColor: colorAt('line.card'),
          overflow: 'hidden',
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

const rowStyle = () => ({
  minHeight: 64,
  paddingHorizontal: space['4'],
  paddingVertical: space['3'],
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: space['3'],
  borderBottomWidth: 1,
  borderBottomColor: colorAt('line.divider'),
});

const SWITCH_WIDTH = 52;
const SWITCH_PADDING = 2;
const THUMB_SIZE = 28;
const THUMB_TRAVEL = SWITCH_WIDTH - 2 * SWITCH_PADDING - THUMB_SIZE;

export function LinkRow(props: {
  icon: IconName;
  iconTone?: TileTone;
  title: string;
  detail?: string;
  value?: string;
  speech?: string;
  onPress: () => void;
  testID?: string;
  detailTestID?: string;
}) {
  const label = [
    props.title,
    props.value,
    props.detail?.replace(/\s*\n\s*/g, ', '),
    props.speech?.replace(/\s*\n\s*/g, ', '),
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      style={({ pressed }) => ({
        ...rowStyle(),
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <IconTile icon={props.icon} tone={props.iconTone} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="headline">{`${props.title} `}</AppText>
        {props.detail ? (
          <AppText testID={props.detailTestID} tone="ink.600">
            {props.detail}
          </AppText>
        ) : null}
      </View>
      {props.value ? (
        <AppText variant="label" tone="ink.600">
          {props.value}
        </AppText>
      ) : null}
      <Icon name="chevron-right" tone="ink.500" />
    </Pressable>
  );
}

export function ToggleRow(props: {
  icon: IconName;
  iconTone?: TileTone;
  title: string;
  detail?: string;
  quiet?: boolean;
  value: boolean;
  onChange: (v: boolean) => void;
  testID?: string;
}) {
  const web = Platform.OS === 'web';
  const duration = useMotionDuration('fast');
  const transition = web
    ? ({
        transform: [{ translateX: props.value ? THUMB_TRAVEL * (I18nManager.isRTL ? -1 : 1) : 0 }],
        transitionProperty: 'transform',
        transitionDuration: `${duration}ms`,
        transitionTimingFunction: motion.easing.standard,
      } as ViewStyle)
    : undefined;
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="switch"
      accessibilityLabel={props.detail ? `${props.title}, ${props.detail}` : props.title}
      accessibilityState={{ checked: props.value }}
      aria-checked={props.value}
      {...spaceActivationKeys}
      onPress={() => props.onChange(!props.value)}
      style={{ ...rowStyle(), minHeight: size['touch-min-android-dp'] + 16 }}
    >
      <IconTile icon={props.icon} tone={props.iconTone} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="headline">
          {props.detail && !props.quiet ? `${props.title} ` : props.title}
        </AppText>
        {props.detail && !props.quiet ? <AppText tone="ink.600">{props.detail}</AppText> : null}
      </View>
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        aria-hidden
        style={{
          width: SWITCH_WIDTH,
          height: THUMB_SIZE + 2 * SWITCH_PADDING,
          borderRadius: 16,
          padding: SWITCH_PADDING,
          justifyContent: 'center',
          alignItems: !web && props.value ? 'flex-end' : 'flex-start',
          backgroundColor: colorAt(props.value ? 'brand.teal' : 'line.control'),
        }}
      >
        <View
          style={[
            {
              width: THUMB_SIZE,
              height: THUMB_SIZE,
              borderRadius: THUMB_SIZE / 2,
              backgroundColor: colorAt('surface.card'),
            },
            transition,
          ]}
        />
      </View>
    </Pressable>
  );
}
