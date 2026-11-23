import { colorAt, radius } from '@modu/ui';
import { Image, View } from 'react-native';
import BRAND_MARK from '../../assets/images/brand-mark.png';

const MARK_ASPECT = 192 / 133;

export function BrandTile({ size = 44, border = false }: { size?: number; border?: boolean }) {
  return (
    <View
      testID="brand-tile"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: radius.inner,
        borderWidth: border ? 2 : 0,
        borderColor: colorAt('ink.900'),
        backgroundColor: colorAt('surface.card'),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Image
        source={BRAND_MARK}
        style={{ width: Math.round(size * 0.76), aspectRatio: MARK_ASPECT }}
        resizeMode="contain"
      />
    </View>
  );
}
