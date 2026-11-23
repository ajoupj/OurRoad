import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

export function failedBox(style?: StyleProp<ViewStyle>): ViewStyle {
  const mapped = mapBox(style);
  if (typeof mapped.height !== 'number') return mapped;
  const { height, ...rest } = mapped;
  return { ...rest, minHeight: height };
}

export function mapBox(style?: StyleProp<ViewStyle>): ViewStyle {
  const flat: ViewStyle = StyleSheet.flatten(style) ?? {};
  return typeof flat.height === 'number' ? flat : { flex: 1, ...flat };
}
