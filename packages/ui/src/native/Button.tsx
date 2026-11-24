import { t } from '@modu/copy';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { radius, size, space } from '../tokens.ts';
import { AppText } from './AppText.tsx';
import { useColorAt } from './scale.tsx';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'on-brand' | 'on-brand-outline';
  disabled?: boolean;
  busy?: boolean;
  leadingIcon?: (tone: string) => ReactNode;
  labelSuffix?: string;
  testID?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  leadingIcon,
  labelSuffix,
  testID,
}: ButtonProps) {
  const colorAt = useColorAt();
  const primary = variant === 'primary' || variant === 'on-brand';
  const inactive = disabled || busy;
  const tone = inactive
    ? 'ink.600'
    : variant === 'on-brand'
      ? 'brand.route'
      : variant === 'primary' || variant === 'on-brand-outline'
        ? 'ink.inverse'
        : 'ink.900';
  const outlineOnBrand = variant === 'on-brand-outline';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={labelSuffix ? `${label}, ${labelSuffix}` : label}
      accessibilityState={{ disabled: inactive, busy }}
      aria-disabled={inactive}
      aria-busy={busy}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: size['primary-action'],
        minWidth: size['touch-min-android-dp'],
        paddingHorizontal: leadingIcon ? space['3'] : space['5'],
        paddingVertical: space['2'],
        borderRadius: radius.control,
        borderWidth: primary && !inactive ? 0 : outlineOnBrand && !inactive ? 2 : 1.5,
        borderColor: colorAt(
          inactive ? 'line.default' : outlineOnBrand ? 'ink.inverse' : 'line.control',
        ),
        backgroundColor:
          outlineOnBrand && !inactive
            ? 'transparent'
            : colorAt(
                inactive
                  ? 'surface.sunken'
                  : variant === 'primary'
                    ? 'brand.route'
                    : variant === 'on-brand'
                      ? pressed
                        ? 'surface.selected'
                        : 'surface.card'
                      : pressed
                        ? 'surface.sunken'
                        : 'surface.card',
              ),
        opacity: pressed && (variant === 'primary' || outlineOnBrand) && !inactive ? 0.88 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space['2'],
      })}
    >
      {leadingIcon?.(tone)}
      <AppText variant="headline" tone={tone} style={{ textAlign: 'center', flexShrink: 1 }}>
        {label}
      </AppText>
      {busy ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <ActivityIndicator color={colorAt(tone)} accessibilityLabel={t('a11y.busy')} />
        </View>
      ) : null}
    </Pressable>
  );
}
