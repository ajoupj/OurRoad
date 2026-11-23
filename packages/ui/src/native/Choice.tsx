import { Children, isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { labelFits } from '../label-fit.ts';
import { renderedFontSize } from '../text-scale.ts';
import { colorAt, radius, size, space, typeRole } from '../tokens.ts';
import { AppText } from './AppText.tsx';
import { useIsLargeLayout, useTextScale } from './scale.tsx';

export interface RadioOption<T extends string> {
  value: T;
  label: string;
}

export interface RadioGroupProps<T extends string> {
  label: string;
  options: readonly RadioOption<T>[];
  value: T;
  onChange: (next: T) => void;
  vertical?: boolean;
  testID?: string;
}

export function RadioGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  vertical = false,
  testID,
}: RadioGroupProps<T>) {
  const large = useIsLargeLayout();
  const stack = vertical || large;
  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText variant="headline" accessibilityRole="header">
        {label}
      </AppText>
      <View
        style={{
          flexDirection: stack ? 'column' : 'row',
          gap: space['2'],
          marginTop: space['2'],
        }}
      >
        {options.map((o, i) => {
          const checked = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityLabel={`${o.label}, ${options.length}개 중 ${i + 1}번째`}
              accessibilityState={{ checked }}
              aria-checked={checked}
              onPress={() => onChange(o.value)}
              style={{
                flexGrow: 1,
                flexBasis: stack ? 'auto' : 0,
                minHeight: size['touch-min-android-dp'],
                paddingHorizontal: space['4'],
                paddingVertical: space['3'],
                borderRadius: radius.control,
                borderWidth: checked ? 2 : 1.5,
                borderColor: colorAt(checked ? 'brand.teal' : 'line.control'),
                backgroundColor: colorAt(checked ? 'brand.teal-bg' : 'surface.card'),
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: stack ? 'flex-start' : 'center',
                gap: space['2'],
              }}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: radius.pill,
                  borderWidth: 2,
                  borderColor: colorAt(checked ? 'brand.teal' : 'ink.500'),
                  backgroundColor: colorAt('surface.card'),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {checked ? (
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: radius.pill,
                      backgroundColor: colorAt('brand.teal'),
                    }}
                  />
                ) : null}
              </View>
              <AppText
                variant="body"
                weight={checked ? 700 : 500}
                tone="ink.900"
                style={{ flexShrink: 1 }}
              >
                {o.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export interface CheckboxRowProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  description?: string;
  descriptionSpeech?: string;
  position?: { index: number; total: number };
  testID?: string;
}

export function CheckboxRow({
  label,
  checked,
  onChange,
  description,
  descriptionSpeech,
  position,
  testID,
}: CheckboxRowProps) {
  const parts = [
    label,
    descriptionSpeech ?? description,
    position && `${position.total}개 중 ${position.index + 1}번째`,
  ];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={parts.filter(Boolean).join(', ')}
      accessibilityState={{ checked }}
      aria-checked={checked}
      onPress={() => onChange(!checked)}
      style={{
        minHeight: size['primary-action'],
        paddingHorizontal: space['4'],
        paddingVertical: space['3'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['3'],
      }}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          borderWidth: 2,
          borderColor: colorAt(checked ? 'brand.teal' : 'ink.500'),
          backgroundColor: colorAt(checked ? 'brand.teal' : 'surface.card'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <AppText variant="label" weight={700} tone="ink.inverse">
            ✓
          </AppText>
        ) : null}
      </View>
      <View style={{ flexShrink: 1, flexGrow: 1 }}>
        <AppText variant="body" weight={600}>
          {label}
        </AppText>
        {description ? (
          <AppText variant="label" tone="ink.600">
            {description}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

export function ButtonRow({ children }: { children: ReactNode }) {
  const large = useIsLargeLayout();
  const scale = useTextScale();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const items = Children.toArray(children).filter(isValidElement) as ReactElement<{
    label?: string;
    variant?: string;
  }>[];
  const gap = space['3'];
  const fontPx = renderedFontSize(typeRole('headline').size, scale, 'heading', fontScale);
  const cell = items.length > 0 ? (width - gap * (items.length - 1)) / items.length : width;
  const fits =
    width === 0 || items.every((c) => labelFits(String(c.props.label ?? ''), cell, fontPx));
  const stack = large || !fits;
  const ordered = stack
    ? [...items].sort(
        (a, b) => Number(a.props.variant === 'secondary') - Number(b.props.variant === 'secondary'),
      )
    : items;
  return (
    <View
      testID="button-row"
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={{ flexDirection: stack ? 'column' : 'row', gap }}
    >
      {ordered.map((child, i) => (
        <View key={child.key ?? i} style={stack ? null : { flex: 1 }}>
          {child}
        </View>
      ))}
    </View>
  );
}
