import bold from '../../fonts/web/Pretendard-Bold.subset.woff2';
import medium from '../../fonts/web/Pretendard-Medium.subset.woff2';
import regular from '../../fonts/web/Pretendard-Regular.subset.woff2';
import semibold from '../../fonts/web/Pretendard-SemiBold.subset.woff2';

export const PRETENDARD_FONT_ASSETS = {
  'Pretendard-Regular': regular,
  'Pretendard-Medium': medium,
  'Pretendard-SemiBold': semibold,
  'Pretendard-Bold': bold,
} as const;

export type FontWeight = 400 | 500 | 600 | 700;

const FAMILY: Record<FontWeight, keyof typeof PRETENDARD_FONT_ASSETS> = {
  400: 'Pretendard-Regular',
  500: 'Pretendard-Medium',
  600: 'Pretendard-SemiBold',
  700: 'Pretendard-Bold',
};

export function fontFamilyFor(weight: number): keyof typeof PRETENDARD_FONT_ASSETS {
  if (weight <= 400) return FAMILY[400];
  if (weight <= 500) return FAMILY[500];
  if (weight <= 600) return FAMILY[600];
  return FAMILY[700];
}
