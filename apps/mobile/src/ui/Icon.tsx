import createIconSet from '@expo/vector-icons/createIconSet';
import { useColorAt } from '@modu/ui/native';
import { View } from 'react-native';
import glyphMap from '../../assets/fonts/modu-icons.json';
import font from '../../assets/fonts/modu-icons.ttf';

export type IconName = keyof typeof glyphMap;

const IconFont = createIconSet(glyphMap, 'modu-icons', font);

export function Icon({
  name,
  size = 24,
  tone = 'ink.900',
}: {
  name: IconName;
  size?: number;
  tone?: string;
}) {
  const colorAt = useColorAt();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      aria-hidden
    >
      <IconFont name={name} size={size} color={colorAt(tone)} />
    </View>
  );
}
