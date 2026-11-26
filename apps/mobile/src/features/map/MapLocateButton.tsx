import { t, tSpeech } from '@modu/copy';
import { size, space } from '@modu/ui';
import { useMemo } from 'react';
import { Animated } from 'react-native';
import { FloatButton } from '../../ui/FloatButton.tsx';

export const MAP_LOCATE_CLEARANCE = size['touch-min-android-dp'] + space['5'];

export function MapLocateButton({
  sheetHeight,
  sheetHiddenProgress,
  testID,
  busy,
  onPress,
}: {
  sheetHeight: number | Animated.Value;
  sheetHiddenProgress?: Animated.Value;
  testID: string;
  busy: boolean;
  onPress: () => void;
}) {
  const offset = useMemo(
    () =>
      typeof sheetHeight === 'number'
        ? -sheetHeight
        : Animated.multiply(
            sheetHeight,
            sheetHiddenProgress ? Animated.subtract(sheetHiddenProgress, 1) : -1,
          ),
    [sheetHeight, sheetHiddenProgress],
  );

  return (
    <Animated.View
      style={{
        position: 'absolute',
        right: space['4'],
        bottom: space['5'],
        transform: [{ translateY: offset }],
        zIndex: 3,
      }}
    >
      <FloatButton
        testID={testID}
        icon="crosshairs-gps"
        iconOnly
        label={t('home.locate')}
        accessibilityLabel={tSpeech('home.locate')}
        busy={busy}
        onPress={onPress}
      />
    </Animated.View>
  );
}
