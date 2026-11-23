import { t } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { Animated, Pressable, View } from 'react-native';
import { floatSurface } from '../../ui/float.ts';
import { Icon } from '../../ui/Icon.tsx';

export function ZoomControls(props: {
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  bottom?: number;
  offsetY?: Animated.AnimatedInterpolation<number> | undefined;
}) {
  return (
    <Animated.View
      style={{
        ...floatSurface(),
        position: 'absolute',
        right: space['4'],
        bottom: props.bottom ?? space['5'],
        transform: props.offsetY ? [{ translateY: props.offsetY }] : undefined,
        borderRadius: radius.control,
        overflow: 'hidden',
        zIndex: 10,
      }}
    >
      <ZoomButton
        label={t('map.zoom_in')}
        icon="plus"
        enabled={props.canZoomIn}
        onPress={props.onZoomIn}
      />
      <View
        style={{
          height: 1,
          marginHorizontal: space['2'],
          backgroundColor: colorAt('line.divider'),
        }}
      />
      <ZoomButton
        label={t('map.zoom_out')}
        icon="minus"
        enabled={props.canZoomOut}
        onPress={props.onZoomOut}
      />
    </Animated.View>
  );
}

function ZoomButton(props: {
  label: string;
  icon: 'plus' | 'minus';
  enabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !props.enabled }}
      aria-disabled={!props.enabled}
      disabled={!props.enabled}
      onPress={props.onPress}
      style={({ pressed }) => ({
        width: size['touch-min-android-dp'],
        height: size['touch-min-android-dp'],
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <Icon name={props.icon} size={24} tone={props.enabled ? 'ink.900' : 'line.control'} />
    </Pressable>
  );
}
