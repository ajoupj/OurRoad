import { colorAt, size, space } from '@modu/ui';
import { AppText, useColorAt } from '@modu/ui/native';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { pill } from './float.ts';
import { Icon, type IconName } from './Icon.tsx';

export function FloatButton(props: {
  icon: IconName;
  iconTone?: string;
  label: string;
  iconOnly?: boolean;
  onPress: () => void;
  busy?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const iconColor = useColorAt();
  const tone = props.iconTone ?? 'ink.900';
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={props.busy ? { busy: true, disabled: true } : undefined}
      disabled={props.busy}
      onPress={props.onPress}
      style={({ pressed }) => ({
        ...pill(size['touch-min-android-dp']),
        minWidth: size['touch-min-android-dp'],
        paddingHorizontal: props.iconOnly ? 0 : space['3'],
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space['1'],
        ...(pressed ? { backgroundColor: colorAt('surface.sunken') } : null),
      })}
    >
      {props.busy ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          aria-hidden
          style={{ width: 22, height: 22, justifyContent: 'center' }}
        >
          <ActivityIndicator
            testID={props.testID ? `${props.testID}-busy` : undefined}
            size="small"
            color={iconColor(tone)}
          />
        </View>
      ) : (
        <Icon name={props.icon} size={22} tone={tone} />
      )}
      {props.iconOnly ? null : (
        <AppText variant="label" scaleRole="compact" weight={600}>
          {props.label}
        </AppText>
      )}
    </Pressable>
  );
}
