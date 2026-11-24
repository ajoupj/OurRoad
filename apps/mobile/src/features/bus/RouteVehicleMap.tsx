import type {
  BusRouteHit,
  RouteStopsResponse,
  RouteVehiclePositionsResponse,
} from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import type { MapScene } from '@modu/ui/map';
import { AppText } from '@modu/ui/native';
import { useIsFocused } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { MAP_FILL } from '../../ui/Guidance.tsx';
import { MapView } from '../map/MapView.tsx';
import { useRouteVehiclePositions } from './useRouteVehiclePositions.ts';

const PADDING = { top: 38, right: 30, bottom: 28, left: 30 };

type DetailProps = {
  route: BusRouteHit;
  routeStops: RouteStopsResponse | null | undefined;
};

export function RouteVehicleMap({ route, routeStops }: DetailProps) {
  const focused = useIsFocused();
  const { id: routeId, number: routeNumber } = route;
  const { active, snapshots } = useRouteVehiclePositions(
    [{ id: routeId }],
    focused ? routeId : null,
  );
  if (!active) return null;
  const snapshot = snapshots[routeId];
  const vehicles = snapshot?.status === 'live' ? snapshot.vehicles : [];
  const message = t(`bus.vehicles.${snapshot?.status ?? 'loading'}`, { n: vehicles.length });

  return (
    <View style={{ gap: space['2'] }}>
      <AppText variant="label" weight={700} accessibilityRole="header">
        {t('bus.vehicles.title')}
      </AppText>
      <AppText
        testID={`bus-live-status-${routeId}`}
        accessibilityLiveRegion="polite"
        tone="ink.600"
      >
        {message}
      </AppText>
      {vehicles.length > 0 ? (
        <VehicleMap routeNumber={routeNumber} routeStops={routeStops} vehicles={vehicles} />
      ) : null}
    </View>
  );
}

function VehicleMap({
  routeNumber,
  routeStops,
  vehicles,
}: {
  routeNumber: string;
  routeStops: DetailProps['routeStops'];
  vehicles: RouteVehiclePositionsResponse['vehicles'];
}) {
  const [initialPositions] = useState(() => vehicles.map(({ lat, lng }) => ({ lat, lng })));
  const path = useMemo(
    () => routeStops?.shape?.coordinates.map(([lng, lat]) => ({ lat, lng })) ?? [],
    [routeStops],
  );
  const fit = useMemo(
    () => ({
      points: [...(path.length ? path : (routeStops?.stops ?? [])), ...initialPositions],
      padding: PADDING,
    }),
    [path, routeStops, initialPositions],
  );
  const scene = useMemo<MapScene>(
    () => ({
      blocked: [],
      routes: path.length ? [{ id: 'route', path, selected: true }] : [],
      markers: vehicles.map((vehicle) => ({
        id: vehicle.id,
        kind: 'BUS',
        liveBus: {},
        position: { lat: vehicle.lat, lng: vehicle.lng },
        label: t('bus.vehicles.marker', { route: routeNumber }),
      })),
    }),
    [path, routeNumber, vehicles],
  );

  return (
    <View
      testID="bus-live-map"
      style={{
        height: 180,
        borderRadius: radius.card,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.sunken'),
      }}
    >
      <MapView
        center={initialPositions[0]}
        scene={scene}
        fit={fit}
        hideZoomControls
        summary={t('bus.vehicles.a11y', { route: routeNumber, n: vehicles.length })}
        style={MAP_FILL}
      />
    </View>
  );
}
