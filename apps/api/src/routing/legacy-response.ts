import {
  LegacyRouteEnvironment,
  LegacyWalkRoute,
  LegacyWalkRouteResponse,
  type WalkRoute,
  type WalkRouteResponse,
} from '@modu/contracts';
import { RouteInvariantError } from '@modu/core';
import { z } from 'zod';

const LegacyRouteProjection = z.object({
  ...LegacyWalkRoute.shape,
  environment: z.object(LegacyRouteEnvironment.shape).nullable(),
});
const LegacyResponseProjection = z.object(LegacyWalkRouteResponse.shape);

export function legacyWalkRoute(route: WalkRoute): LegacyWalkRoute {
  if (
    route.status === 'PARTLY_UNVERIFIED' ||
    route.status === 'CONDITIONS_NOT_MET' ||
    route.unverified_spans.length > 0 ||
    route.condition_violations.length > 0 ||
    route.connectors.length > 0
  ) {
    // Legacy clients cannot show these route warnings or connectors.
    throw new RouteInvariantError(['②']);
  }
  return LegacyRouteProjection.parse({
    ...route,
    rest_facilities: route.rest_facilities.filter(
      (facility) => facility.type !== 'WHEELCHAIR_CHARGER',
    ),
  });
}

export function legacyWalkResponse(response: WalkRouteResponse): LegacyWalkRouteResponse {
  return LegacyResponseProjection.parse({
    ...response,
    routes: response.routes.map(legacyWalkRoute),
  });
}
