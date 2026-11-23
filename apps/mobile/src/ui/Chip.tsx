import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Pressable } from 'react-native';
import { floatSurface } from './float.ts';
import { Icon, type IconName } from './Icon.tsx';

export function Chip(props: {
  label: string;
  icon?: IconName;
  iconTone?: string;
  onPress: () => void;
  onMap?: boolean;
  selected?: boolean;
  role?: 'button' | 'tab';
  accessibilityLabel?: string;
  tabIndex?: 0 | -1;
  testID?: string;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole={props.role ?? 'button'}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      aria-selected={props.selected}
      tabIndex={props.tabIndex}
      onPress={props.onPress}
      style={({ pressed }) => ({
        ...(props.onMap
          ? floatSurface(false)
          : {
              borderWidth: props.selected ? 2 : 1,
              borderColor: colorAt(props.selected ? 'brand.route' : 'line.control'),
              backgroundColor: colorAt(
                props.selected ? 'surface.selected' : pressed ? 'surface.sunken' : 'surface.card',
              ),
            }),
        ...(props.onMap && pressed ? { backgroundColor: colorAt('surface.sunken') } : null),
        minHeight: size['touch-min-android-dp'],
        paddingHorizontal: space['4'],
        borderRadius: radius.pill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
      })}
    >
      {props.icon ? (
        <Icon
          name={props.icon}
          size={20}
          tone={props.selected ? 'brand.route' : (props.iconTone ?? 'ink.600')}
        />
      ) : null}
      <AppText variant="label" scaleRole="compact" weight={props.selected ? 700 : 600}>
        {props.label}
      </AppText>
    </Pressable>
  );
}
