import { Pressable, View } from 'react-native';
import { radius, size, space } from '../tokens.ts';
import { AppText } from './AppText.tsx';
import { useColorAt, useIsLargeLayout } from './scale.tsx';

export interface SwitchRowProps {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  description?: string;
  descriptionSpeech?: string;
  disabled?: boolean;
  testID?: string;
}

const TRACK_W = 52;
const TRACK_H = 32;
const THUMB = 26;

export function SwitchRow({
  label,
  value,
  onValueChange,
  description,
  descriptionSpeech,
  disabled = false,
  testID,
}: SwitchRowProps) {
  const colorAt = useColorAt();
  const spoken = descriptionSpeech ?? description;
  const large = useIsLargeLayout();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={spoken ? `${label}, ${spoken}` : label}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={{
        minHeight: size['touch-min-android-dp'],
        paddingVertical: space['3'],
        paddingHorizontal: space['4'],
        flexDirection: large ? 'column' : 'row',
        alignItems: large ? 'flex-start' : 'center',
        gap: space['3'],
      }}
    >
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
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: TRACK_W,
          height: TRACK_H,
          borderRadius: radius.pill,
          padding: (TRACK_H - THUMB) / 2,
          backgroundColor: colorAt(value ? 'brand.teal' : 'line.control'),
          alignItems: value ? 'flex-end' : 'flex-start',
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <View
          style={{
            width: THUMB,
            height: THUMB,
            borderRadius: radius.pill,
            backgroundColor: colorAt('ink.inverse'),
          }}
        />
      </View>
    </Pressable>
  );
}
