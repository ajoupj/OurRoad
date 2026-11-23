import { z } from 'zod';
import { FacilityType, RouteStatus } from './enums.ts';
import {
  ConstraintCheck,
  RestFacility,
  ROUTE_MAX_ALTERNATIVES,
  RouteEnvironment,
  WalkRoute,
  WalkRouteResponse,
} from './routes.ts';

const LegacyConstraintCheck = z.strictObject({
  constraint: ConstraintCheck.shape.constraint,
  result: z.literal('CONFIRMED_OK'),
  unknown_edge_groups: z.literal(0),
});

export const LegacyRouteEnvironment = RouteEnvironment.pick({
  heat_percentile: true,
  green_percentile: true,
  lst_observed_date: true,
  ndvi_observed_date: true,
  note_key: true,
  ranking_applied: true,
});

export const LegacyWalkRoute = z
  .strictObject(WalkRoute.shape)
  .pick({
    route_id: true,
    rank: true,
    distance_m: true,
    duration_s: true,
    geometry: true,
    unknown_segments: true,
    report_flags: true,
    segment_attributes: true,
    maneuvers: true,
  })
  .extend({
    status: RouteStatus.extract(['CONDITIONS_MET', 'NOT_EVALUATED']),
    constraint_checks: z.array(LegacyConstraintCheck),
    environment: LegacyRouteEnvironment.nullable(),
    rest_facilities: z.array(
      RestFacility.extend({ type: FacilityType.exclude(['WHEELCHAIR_CHARGER']) }),
    ),
  })
  .meta({ id: 'LegacyWalkRoute' });
export type LegacyWalkRoute = z.infer<typeof LegacyWalkRoute>;

export const LegacyWalkRouteResponse = z
  .strictObject(WalkRouteResponse.shape)
  .pick({
    request_id: true,
    policy_version: true,
    generated_at: true,
    blocked_segments: true,
    no_route_reason: true,
    unverified_summary: true,
    data_freshness: true,
    warnings: true,
    demo_network: true,
  })
  .extend({ routes: z.array(LegacyWalkRoute).max(ROUTE_MAX_ALTERNATIVES) })
  .refine((response) => (response.routes.length === 0) === (response.no_route_reason !== null), {
    path: ['no_route_reason'],
  })
  .refine(
    (response) =>
      (response.unverified_summary !== null) === (response.no_route_reason === 'ONLY_UNVERIFIED'),
    { path: ['unverified_summary'] },
  )
  .refine((response) => response.routes.length > 0 || !response.demo_network, {
    path: ['demo_network'],
  })
  .refine((response) => response.routes.every((route, i) => route.rank === i + 1), {
    path: ['routes'],
  })
  .meta({ id: 'LegacyWalkRouteResponse' });
export type LegacyWalkRouteResponse = z.infer<typeof LegacyWalkRouteResponse>;

// Clients opt in to the richer response by sending an explicit level.
export const WalkRouteWireResponse = z
  .union([WalkRouteResponse, LegacyWalkRouteResponse])
  .meta({ id: 'WalkRouteWireResponse' });
