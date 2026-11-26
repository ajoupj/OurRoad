import { colorAt, radius, size, space } from '@modu/ui';
import { AppText, useIsLargeLayout } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from './Icon.tsx';
import { choiceTabIndex, spaceActivationKeys } from './web-choice-keys.ts';

export function TileGrid({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View testID={testID} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['3'] }}>
      {children}
    </View>
  );
}

export function ToggleTile(
  props: {
    role: 'switch' | 'checkbox' | 'radio';
    label: string;
    speech: string;
    checked: boolean;
    onChange: (next: boolean) => void;
    columns?: 2 | 3;
    glyph?: ReactNode;
    testID?: string;
  } & (
    | { icon: IconName; iconTone?: string; symbol?: never }
    | { symbol: ReactNode; icon?: never; iconTone?: never }
  ),
) {
  const large = useIsLargeLayout();
  const on = props.checked;
  const cols = large ? 1 : (props.columns ?? 2);
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole={props.role}
      accessibilityLabel={props.speech}
      accessibilityState={{ checked: on }}
      aria-checked={on}
      {...(props.role === 'radio' ? choiceTabIndex(on) : spaceActivationKeys)}
      onPress={() => props.onChange(props.role === 'radio' ? true : !on)}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: cols === 1 ? '100%' : cols === 2 ? '45%' : '28%',
        minHeight: large ? size['touch-min-android-dp'] + space['4'] : 112,
        padding: space['3'],
        borderRadius: radius.card,
        borderWidth: on ? 2 : 1.5,
        borderColor: colorAt(on ? 'brand.teal' : 'line.control'),
        backgroundColor: colorAt(
          on ? 'brand.teal-bg' : pressed ? 'surface.sunken' : 'surface.card',
        ),
        flexDirection: large ? 'row' : 'column',
        alignItems: large ? 'center' : 'flex-start',
        justifyContent: 'space-between',
        gap: space['2'],
      })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          alignSelf: large ? 'auto' : 'stretch',
          gap: space['2'],
        }}
      >
        {props.glyph ?? (
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: radius.pill,
              backgroundColor: colorAt(on ? 'surface.card' : 'surface.sunken'),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {props.icon ? (
              <Icon name={props.icon} size={28} tone={props.iconTone ?? 'ink.900'} />
            ) : (
              props.symbol
            )}
          </View>
        )}
        {large ? null : <Mark on={on} />}
      </View>
      <View style={{ flex: large ? 1 : undefined, gap: 2 }}>
        <AppText weight={700}>{props.label}</AppText>
      </View>
      {large ? <Mark on={on} /> : null}
    </Pressable>
  );
}

function Mark({ on }: { on: boolean }) {
  return (
    <Icon
      name={on ? 'check-circle' : 'circle-outline'}
      size={26}
      tone={on ? 'brand.teal' : 'ink.500'}
    />
  );
}

export function IconLine(props: {
  icon: IconName;
  iconTone?: string;
  label: string;
  speech: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      accessible
      accessibilityLabel={props.speech}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'], minHeight: 40 }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radius.pill,
          backgroundColor: colorAt('surface.sunken'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={props.icon} size={22} tone={props.iconTone ?? 'ink.900'} />
      </View>
      <AppText weight={600} style={{ flex: 1 }}>
        {props.label}
      </AppText>
    </View>
  );
}

export function IconCell(props: {
  icon: IconName;
  iconTone?: string;
  label: string;
  speech: string;
  testID?: string;
}) {
  const large = useIsLargeLayout();
  return (
    <View
      testID={props.testID}
      accessible
      accessibilityLabel={props.speech}
      style={{
        flexGrow: 1,
        flexBasis: large ? '100%' : '28%',
        alignItems: 'center',
        gap: space['2'],
        paddingVertical: space['4'],
        paddingHorizontal: space['2'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: radius.pill,
          backgroundColor: colorAt('surface.sunken'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={props.icon} size={30} tone={props.iconTone ?? 'ink.900'} />
      </View>
      <AppText weight={700} style={{ textAlign: 'center' }}>
        {props.label}
      </AppText>
    </View>
  );
}
