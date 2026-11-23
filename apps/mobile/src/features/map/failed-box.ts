import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

export function failedBox(style?: StyleProp<ViewStyle>): ViewStyle {
  const flat: ViewStyle = StyleSheet.flatten(style) ?? {};
  if (typeof flat.height !== 'number') return { flex: 1, ...flat };
  const { height, ...rest } = flat;
  return { ...rest, minHeight: height };
}

export function mapBox(style?: StyleProp<ViewStyle>): ViewStyle {
  const flat: ViewStyle = StyleSheet.flatten(style) ?? {};
  return typeof flat.height === 'number' ? flat : { flex: 1, ...flat };
}
