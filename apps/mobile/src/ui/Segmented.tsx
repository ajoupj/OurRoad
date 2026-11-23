import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { choiceTabIndex, radioGroupKeys } from './web-choice-keys.ts';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  speech: string;
  glyph?: ReactNode;
  testID?: string;
}

export function Segmented<T extends string>(props: {
  testID?: string;
  label: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View
      testID={props.testID}
      accessibilityRole="radiogroup"
      accessibilityLabel={props.label}
      {...radioGroupKeys}
      style={{
        flexDirection: 'row',
        gap: space['1'],
        padding: space['1'],
        borderRadius: radius.control,
        backgroundColor: colorAt('surface.chip'),
      }}
    >
      {props.options.map((o) => {
        const selected = o.value === props.value;
        return (
          <Pressable
            key={o.value}
            testID={o.testID}
            accessibilityRole="radio"
            accessibilityLabel={o.speech}
            accessibilityState={{ checked: selected }}
            aria-checked={selected}
            {...choiceTabIndex(selected)}
            onPress={() => props.onChange(o.value)}
            style={{
              flex: 1,
              minHeight: 56,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              paddingVertical: space['2'],
              borderRadius: radius.inner,
              borderWidth: 2,
              borderColor: colorAt(selected ? 'brand.route' : 'surface.chip'),
              backgroundColor: colorAt(selected ? 'surface.card' : 'surface.chip'),
            }}
          >
            {o.glyph ?? null}
            <AppText
              variant="label"
              weight={selected ? 700 : 500}
              tone={selected ? 'ink.900' : 'ink.600'}
            >
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
