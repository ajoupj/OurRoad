import { t, tSpeech } from '@modu/copy';
import { View } from 'react-native';
import { STATUS_VARIANTS, type StatusVariant } from '../status.ts';
import { colorAt, radius, space } from '../tokens.ts';
import { AppText } from './AppText.tsx';

export interface StatusBadgeProps {
  variant: StatusVariant;
  testID?: string;
}

export function StatusBadge({ variant, testID }: StatusBadgeProps) {
  const v = STATUS_VARIANTS[variant];
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="text"
      accessibilityLabel={tSpeech(v.copyKey)}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: space['1'],
        paddingHorizontal: space['3'],
        paddingVertical: space['1'],
        borderRadius: radius.pill,
        backgroundColor: colorAt(v.bg),
      }}
    >
      <AppText
        variant="caption"
        weight={700}
        tone={v.fg}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {v.icon}
      </AppText>
      <AppText variant="caption" weight={700} tone={v.fg}>
        {t(v.copyKey)}
      </AppText>
    </View>
  );
}
