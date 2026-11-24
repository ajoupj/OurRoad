import { colorAt, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Platform, Pressable, View, type TextStyle, type ViewStyle } from 'react-native';
import { pill } from './float.ts';
import { Icon } from './Icon.tsx';

export const mapSearchRowStyle: ViewStyle = {
  flexDirection: 'row',
  gap: space['2'],
  paddingHorizontal: space['4'],
  paddingTop: space['2'],
};

const webSearchLabelStyle = {
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as unknown as TextStyle;

export const searchPillStyle = (): ViewStyle => ({
  ...pill(size['search-field'], false),
  flex: 1,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space['3'],
  paddingHorizontal: space['4'] + 2,
});

export function SearchPill(props: {
  label: string;
  accessibilityLabel: string;
  wrapLabel?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      style={({ pressed }) => ({
        ...searchPillStyle(),
        ...(pressed ? { backgroundColor: colorAt('surface.sunken') } : null),
      })}
    >
      <Icon name="magnify" size={26} tone="ink.900" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText
          variant="body"
          weight={600}
          tone="ink.600"
          style={Platform.OS === 'web' && !props.wrapLabel ? webSearchLabelStyle : undefined}
        >
          {props.label}
        </AppText>
      </View>
    </Pressable>
  );
}

export function RoundAction(props: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minWidth: size['search-field'],
        minHeight: size['search-field'],
        paddingHorizontal: space['3'],
        borderRadius: 999,
        backgroundColor: colorAt('brand.route'),
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name={props.icon} size={24} tone="ink.inverse" />
      <AppText variant="label" scaleRole="compact" tone="ink.inverse">
        {props.label}
      </AppText>
    </Pressable>
  );
}
