import { t } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Pressable, View } from 'react-native';
import { Icon } from '../../ui/Icon.tsx';
import type { MapVehicle } from './map-vehicle.ts';

const gpsClock = new Intl.DateTimeFormat('ko-KR', {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});

export function VehicleInfoCard({ vehicle, onClose }: { vehicle: MapVehicle; onClose(): void }) {
  const title = t('bus.vehicles.detail_title', { route: vehicle.routeNumber });
  const observedAt = Date.parse(vehicle.observedAt);
  return (
    <View
      testID="bus-vehicle-info"
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space['2'],
        paddingLeft: space['3'],
        paddingRight: space['1'],
        paddingVertical: space['1'],
        backgroundColor: colorAt('surface.card'),
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        borderRadius: radius.card,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: space['1'], paddingVertical: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header" accessibilityLiveRegion="polite">
          {title}
        </AppText>
        {Number.isFinite(observedAt) ? (
          <AppText testID="bus-vehicle-last-gps" variant="label" tone="ink.600">
            {t('bus.vehicles.last_gps', { time: gpsClock.format(observedAt) })}
          </AppText>
        ) : null}
        {vehicle.estimated ? (
          <AppText variant="label" tone="ink.600">
            {t('bus.vehicles.estimated_detail')}
          </AppText>
        ) : null}
        {vehicle.direction ? (
          <AppText variant="label" tone="ink.600">
            {t('bus.vehicles.direction', { direction: vehicle.direction })}
          </AppText>
        ) : null}
        {vehicle.lowFloor !== null ? (
          <AppText variant="label" tone="ink.600">
            {t(vehicle.lowFloor ? 'bus.low_floor' : 'bus.low_floor_no')}
          </AppText>
        ) : null}
      </View>
      <Pressable
        testID="bus-vehicle-info-close"
        accessibilityRole="button"
        accessibilityLabel={t('bus.vehicles.close')}
        onPress={onClose}
        style={({ pressed }) => ({
          minWidth: size['touch-min-android-dp'],
          minHeight: size['touch-min-android-dp'],
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.inner,
          backgroundColor: pressed ? colorAt('surface.chip') : undefined,
        })}
      >
        <Icon name="close" size={22} tone="ink.600" />
      </Pressable>
    </View>
  );
}
