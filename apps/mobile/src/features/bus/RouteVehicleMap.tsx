import type { BusRouteHit, RouteStopsResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import type { LatLng, MapScene } from '@modu/ui/map';
import { AppText } from '@modu/ui/native';
import { useIsFocused } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { MAP_FILL } from '../../ui/Guidance.tsx';
import { MapView } from '../map/MapView.tsx';
import { mapVehicle } from './map-vehicle.ts';
import { useRouteVehiclePositions } from './useRouteVehiclePositions.ts';
import type { VehicleMotionPosition } from './vehicle-motion.ts';
import { VehicleInfoCard } from './VehicleInfoCard.tsx';

const PADDING = { top: 38, right: 30, bottom: 28, left: 30 };

type DetailProps = {
  route: BusRouteHit;
  routeStops: RouteStopsResponse | null | undefined;
};

export function RouteVehicleMap({ route, routeStops }: DetailProps) {
  const focused = useIsFocused();
  const { id: routeId, number: routeNumber } = route;
  const { active, snapshots } = useRouteVehiclePositions(
    [{ id: routeId, number: routeNumber }],
    focused ? routeId : null,
    { routeStops },
  );
  if (!active) return null;
  const snapshot = snapshots[routeId];
  const vehicles = snapshot?.vehicles ?? [];
  const message = vehicles.length
    ? t('bus.vehicles.live', { n: vehicles.length })
    : t(`bus.vehicles.${snapshot?.status ?? 'loading'}`);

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
        {vehicles.some((vehicle) => vehicle.estimated)
          ? ` ${t('bus.vehicles.estimated_note')}`
          : ''}
      </AppText>
      <VehicleMap
        key={routeId}
        routeNumber={routeNumber}
        routeStops={routeStops}
        vehicles={vehicles}
      />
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
  vehicles: VehicleMotionPosition[];
}) {
  const [initialPositions, setInitialPositions] = useState<LatLng[]>([]);
  if (!initialPositions.length && vehicles.length) {
    setInitialPositions(vehicles.map(({ lat, lng }) => ({ lat, lng })));
  }
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>();
  const mapVehicles = useMemo(
    () => vehicles.map((vehicle) => mapVehicle(vehicle.id, routeNumber, vehicle)),
    [routeNumber, vehicles],
  );
  const selectedVehicle = mapVehicles.find(({ marker }) => marker.id === selectedVehicleId);
  const path = useMemo(
    () => routeStops?.shape?.coordinates.map(([lng, lat]) => ({ lat, lng })) ?? [],
    [routeStops],
  );
  const routePoints = path.length ? path : routeStops?.stops;
  const fitPoints = routePoints?.length ? routePoints : initialPositions;
  const fit = useMemo(
    () => ({
      points: fitPoints,
      padding: PADDING,
    }),
    [fitPoints],
  );
  const scene = useMemo<MapScene>(
    () => ({
      blocked: [],
      routes: path.length ? [{ id: 'route', path, selected: true }] : [],
      markers: mapVehicles.map(({ marker }) => marker),
    }),
    [path, mapVehicles],
  );

  // Route data sets the viewport before GPS arrives. First observations are the fallback.
  if (!fitPoints.length) return null;
  return (
    <>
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
          center={fitPoints[0]}
          scene={scene}
          fit={fit}
          onMarkerPress={setSelectedVehicleId}
          onMapPress={() => setSelectedVehicleId(undefined)}
          hideZoomControls
          summary={t('bus.vehicles.a11y', { route: routeNumber, n: vehicles.length })}
          style={MAP_FILL}
        />
      </View>
      {selectedVehicle ? (
        <VehicleInfoCard
          vehicle={selectedVehicle}
          onClose={() => setSelectedVehicleId(undefined)}
        />
      ) : null}
    </>
  );
}
