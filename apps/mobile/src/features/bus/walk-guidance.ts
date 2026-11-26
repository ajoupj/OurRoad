import type { ConstraintKey, WalkRoute } from '@modu/contracts';
import { router } from 'expo-router';
import { requestHeadingPermission } from '../navigate/heading.ts';
import { routeSession, type RouteSession } from '../routes/session.ts';
import {
  routeRequestOptions,
  withExtraConstraints,
  type DeviceSettings,
} from '../settings/index.ts';
import type { TripPoint } from '../search/stores.ts';

type TransitWalk = NonNullable<RouteSession['transitWalk']>;

export function transitWalkGuidance(
  leg: TransitWalk['leg'],
  route: WalkRoute | null,
  destination: Pick<TripPoint, 'name' | 'lat' | 'lng'> | null,
  settings: DeviceSettings | null,
  companion: readonly ConstraintKey[],
): TransitWalk | null {
  if (
    !route ||
    !settings ||
    destination?.lat === undefined ||
    destination.lng === undefined ||
    route.distance_m <= 0 ||
    route.geometry.coordinates.length < 2 ||
    route.connectors.length > 0 ||
    (route.status !== 'CONDITIONS_MET' && route.status !== 'NOT_EVALUATED')
  )
    return null;
  const { constraints, min_width_m, level } = routeRequestOptions(
    withExtraConstraints(settings, companion),
    false,
  );
  if (constraints.length > 0 && route.status !== 'CONDITIONS_MET') return null;
  if (
    constraints.some(
      (key) =>
        !route.constraint_checks.some(
          (check) => check.constraint === key && check.result === 'CONFIRMED_OK',
        ),
    )
  )
    return null;
  if (
    min_width_m !== undefined &&
    (!route.segment_attributes.length ||
      route.segment_attributes.some(
        (segment) => segment.min_width_m === null || segment.min_width_m < min_width_m,
      ))
  )
    return null;
  return {
    leg,
    route,
    destination: { name: destination.name, lat: destination.lat, lng: destination.lng },
    level,
  };
}

export function openTransitWalk(walk: TransitWalk) {
  routeSession.setTransitWalk(walk);
  requestHeadingPermission();
  const target = { pathname: '/navigate' as const, params: { transitRoute: walk.route.route_id } };
  if (walk.leg === 'access') router.push(target);
  else router.replace(target);
}
