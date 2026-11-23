import { colorAt, elevation, radius } from '@modu/ui';
import type { ViewStyle } from 'react-native';

export const floatSurface = (shadow = true): ViewStyle => ({
  backgroundColor: colorAt('surface.card'),
  borderWidth: 1,
  borderColor: colorAt('line.card'),
  ...(shadow ? { boxShadow: elevation['map-float'] } : null),
});

export const pill = (minHeight: number, shadow = true): ViewStyle => ({
  ...floatSurface(shadow),
  minHeight,
  borderRadius: radius.pill,
});
