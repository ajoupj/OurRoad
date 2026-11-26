import { t } from '@modu/copy';
import { colorAt, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { FloatButton } from '../../ui/FloatButton.tsx';
import { failedBox } from './failed-box.ts';

export function MapLoadFailure({
  style,
  overlayInsetTop,
  overlayInsetBottom,
  onlineMapBottomInset,
  onRetry,
  onShowList,
}: {
  style?: StyleProp<ViewStyle>;
  overlayInsetTop: number;
  overlayInsetBottom: number;
  onlineMapBottomInset: number;
  onRetry?: (() => void) | undefined;
  onShowList?: (() => void) | undefined;
}) {
  if (onlineMapBottomInset > 0) {
    const bottom = Math.max(overlayInsetBottom, onlineMapBottomInset) + space['2'];
    return (
      <View style={[styles.map, failedBox(style)]} testID="map-failed">
        <View style={[styles.notice, { bottom }]} accessibilityLiveRegion="polite">
          {onRetry ? (
            <FloatButton
              icon="refresh"
              label={t('map.reload')}
              accessibilityLabel={`${t('map.load_failed')}, ${t('a11y.retry')}`}
              onPress={onRetry}
              testID="map-retry"
            />
          ) : (
            <AppText>{t('map.load_failed')}</AppText>
          )}
          {onShowList ? (
            <FloatButton
              icon="format-list-bulleted"
              label={t('map.show_list')}
              onPress={onShowList}
            />
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.root,
        failedBox(style),
        {
          paddingTop: space['5'] + overlayInsetTop,
          paddingBottom: space['5'] + overlayInsetBottom,
        },
      ]}
      testID="map-failed"
    >
      <AppText variant="headline" accessibilityRole="header" accessibilityLiveRegion="polite">
        {t('map.load_failed')}
      </AppText>
      <AppText tone="ink.600">{t('map.load_failed.sub')}</AppText>
      {onShowList ? <Button label={t('map.show_list')} onPress={onShowList} /> : null}
      {onRetry ? (
        <Button
          label={t('a11y.retry')}
          onPress={onRetry}
          variant={onShowList ? 'secondary' : 'primary'}
          testID="map-retry"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { backgroundColor: colorAt('surface.sunken') },
  notice: {
    position: 'absolute',
    left: space['4'],
    right: space['4'],
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space['2'],
  },
  root: {
    justifyContent: 'center',
    padding: space['5'],
    gap: space['3'],
    backgroundColor: colorAt('surface.sunken'),
  },
});
