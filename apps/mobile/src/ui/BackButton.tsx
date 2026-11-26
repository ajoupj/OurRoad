import { t } from '@modu/copy';
import { colorAt, radius, size } from '@modu/ui';
import { router, type Href } from 'expo-router';
import { Pressable } from 'react-native';
import { floatSurface } from './float.ts';
import { Icon } from './Icon.tsx';

export function backOrReplace(fallback: Href) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function BackButton(props: {
  fallback: Href;
  testID?: string;
  onPress?: () => void;
  floating?: boolean;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={t('route.back')}
      onPress={props.onPress ?? (() => backOrReplace(props.fallback))}
      style={({ pressed }) => ({
        ...(props.floating ? floatSurface() : null),
        width: size['touch-min-android-dp'],
        height: size['touch-min-android-dp'],
        marginLeft: props.floating ? 0 : -12,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed
          ? colorAt('surface.sunken')
          : props.floating
            ? colorAt('surface.card')
            : 'transparent',
      })}
    >
      <Icon name="arrow-left" size={26} tone="ink.900" />
    </Pressable>
  );
}
