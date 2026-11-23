import { Text, type TextProps } from 'react-native';
import { maxFontSizeMultiplier, scaledFontSize, type ScaleRole } from '../text-scale.ts';
import { colorAt, typeRole, type TypeRoleName } from '../tokens.ts';
import { fontFamilyFor, type FontWeight } from './fonts.ts';
import { useColorMode, useTextScale } from './scale.tsx';

export type AppTextProps = Omit<
  TextProps,
  'allowFontScaling' | 'maxFontSizeMultiplier' | 'numberOfLines' | 'adjustsFontSizeToFit'
> & {
  variant?: TypeRoleName;
  weight?: FontWeight;
  tone?: string;
  scaleRole?: ScaleRole;
};

const HEADINGS = new Set<TypeRoleName>([
  'hero',
  'tab-title',
  'title',
  'figure',
  'sheet-title',
  'headline',
]);

export function defaultScaleRole(variant: TypeRoleName): ScaleRole {
  if (HEADINGS.has(variant)) return 'heading';
  if (variant === 'caption') return 'compact';
  return 'body';
}

export function AppText({
  variant = 'body',
  weight,
  tone = 'ink.900',
  scaleRole,
  style,
  ...rest
}: AppTextProps) {
  const scale = useTextScale();
  const colorMode = useColorMode();
  const role = typeRole(variant);
  const base = weight ?? role.weight;
  const w = colorMode === 'high' && base < 600 ? base + 100 : base;
  return (
    <Text
      {...rest}
      allowFontScaling
      maxFontSizeMultiplier={maxFontSizeMultiplier(scaleRole ?? defaultScaleRole(variant), scale)}
      style={[
        {
          fontFamily: fontFamilyFor(w),
          fontSize: scaledFontSize(role.size, scale),
          lineHeight: scaledFontSize(role.line, scale),
          color: colorAt(tone),
          ...(role.tracking ? { letterSpacing: role.tracking * role.size } : {}),
          ...(role.numeric ? { fontVariant: ['tabular-nums' as const] } : {}),
        },
        style,
      ]}
    />
  );
}
