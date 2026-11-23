import { space } from '@modu/ui';
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';

export interface HorizontalStripProps {
  testID: string;
  label: string;
  children: ReactNode;
  paddingHorizontal?: number;
  paddingVertical?: number;
}

export function HorizontalStrip({
  testID,
  label,
  children,
  paddingHorizontal = 0,
  paddingVertical = 0,
}: HorizontalStripProps) {
  return (
    <ScrollView
      horizontal
      testID={testID}
      accessibilityLabel={label}
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: space['2'], paddingHorizontal, paddingVertical }}
    >
      {children}
    </ScrollView>
  );
}
