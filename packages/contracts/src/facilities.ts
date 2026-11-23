import { z } from 'zod';
import { ConstraintKey, FacilityInterest, FacilityType, RouteLevel } from './enums.ts';

export const FACILITY_RADIUS_M = 100;

export const FACILITY_UNVERIFIED_LIST_LEVELS: readonly RouteLevel[] = ['GENERAL', 'BASIC'];
export const listsUnverifiedFacilities = (level: RouteLevel | undefined): boolean =>
  level !== undefined && FACILITY_UNVERIFIED_LIST_LEVELS.includes(level);
export const FACILITY_ROUTE_MAX_COORDS = 2000;
export const FACILITY_ROUTE_MAX_LENGTH_M = 10_000;

export const FACILITY_TYPES_BY_INTEREST: Record<FacilityInterest, (FacilityType | 'BUS_STOP')[]> = {
  DISABILITY_FACILITY: ['RAMP', 'ELEVATOR', 'ACCESSIBLE_ENTRANCE', 'WHEELCHAIR_CHARGER'],
  TOILET: ['TOILET_ACCESSIBLE', 'TOILET_PUBLIC'],
  COOLING_SHELTER: ['SHELTER', 'REST_AREA'],
  BUS_STOP: ['BUS_STOP'],
};

const LngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const FacilitiesAlongRouteRequest = z
  .strictObject({
    route: z.strictObject({
      geometry: z.strictObject({
        type: z.literal('LineString'),
        coordinates: z.array(LngLat).min(2).max(FACILITY_ROUTE_MAX_COORDS),
      }),
      route_id: z.string().max(64).optional(),
    }),
    interests: z
      .array(FacilityInterest)
      .min(1)
      .max(4)
      .transform((xs) => [...new Set(xs)]),
    constraints: z.array(ConstraintKey).max(4),
    level: RouteLevel.optional().describe(
      '길 찾기 단계. 일반·초급이면 확인 안 된 시설도 목록(access_status=UNVERIFIED). 없으면 확인된 시설만',
    ),
    client_policy_version: z.string().max(32).optional(),
  })
  .meta({ id: 'FacilitiesAlongRouteRequest' });
export type FacilitiesAlongRouteRequest = z.infer<typeof FacilitiesAlongRouteRequest>;

const Presence = z.enum(['PRESENT', 'ABSENT', 'UNKNOWN']);

export const RouteFacilityItem = z.strictObject({
  facility_id: z.string(),
  interest: FacilityInterest,
  type: z.union([FacilityType, z.literal('BUS_STOP')]),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  distance_from_start_m: z.number().int().nonnegative(),
  side: z.enum(['LEFT', 'RIGHT', 'ON_ROUTE']),
  offset_m: z.number().int().nonnegative(),
  access_status: z.enum(['VERIFIED', 'UNVERIFIED']),
  access_walk_m: z.number().int().nonnegative().nullable(),
  access_info: z.strictObject({
    ramp: Presence,
    elevator: Presence,
    accessible_toilet: Presence,
    entrance_kerb_cm: z.number().nullable(),
    verified_at: z.string().nullable(),
  }),
  source_label_key: z.string(),
  verified_at: z.string().nullable(),
  is_demo: z.boolean(),
});
export type RouteFacilityItem = z.infer<typeof RouteFacilityItem>;

export const FacilitiesAlongRouteResponse = z
  .strictObject({
    radius_m: z.literal(FACILITY_RADIUS_M),
    policy_version: z.string(),
    items: z.array(RouteFacilityItem),
    unverified_count: z.number().int().nonnegative(),
    unverified_count_by_interest: z.partialRecord(FacilityInterest, z.number().int()),
    counts_by_interest: z.partialRecord(FacilityInterest, z.number().int()),
  })
  .meta({ id: 'FacilitiesAlongRouteResponse' });
export type FacilitiesAlongRouteResponse = z.infer<typeof FacilitiesAlongRouteResponse>;

export const FACILITY_NEARBY_RADIUS = { min: 100, max: 1000, default: 300 } as const;

export const FacilitiesNearbyRequest = z
  .strictObject({
    center: z.strictObject({ type: z.literal('Point'), coordinates: LngLat }),
    radius_m: z
      .number()
      .int()
      .min(FACILITY_NEARBY_RADIUS.min)
      .max(FACILITY_NEARBY_RADIUS.max)
      .default(FACILITY_NEARBY_RADIUS.default),
    interests: z
      .array(FacilityInterest)
      .min(1)
      .max(4)
      .transform((xs) => [...new Set(xs)]),
    constraints: z.array(ConstraintKey).max(4),
    level: RouteLevel.optional().describe(
      '길 찾기 단계. 일반·초급이면 확인 안 된 시설도 목록(access_status=UNVERIFIED). 없으면 확인된 시설만',
    ),
    client_policy_version: z.string().max(32).optional(),
  })
  .meta({ id: 'FacilitiesNearbyRequest' });
export type FacilitiesNearbyRequest = z.infer<typeof FacilitiesNearbyRequest>;
export type FacilitiesNearbyRequestInput = z.input<typeof FacilitiesNearbyRequest>;

export const NearbyFacilityItem = RouteFacilityItem.omit({
  distance_from_start_m: true,
  side: true,
  offset_m: true,
}).extend({ distance_m: z.number().int().nonnegative() });
export type NearbyFacilityItem = z.infer<typeof NearbyFacilityItem>;

export const FacilitiesNearbyResponse = z
  .strictObject({
    radius_m: z.number().int().min(FACILITY_NEARBY_RADIUS.min).max(FACILITY_NEARBY_RADIUS.max),
    policy_version: z.string(),
    items: z.array(NearbyFacilityItem),
    unverified_count: z.number().int().nonnegative(),
    unverified_count_by_interest: z.partialRecord(FacilityInterest, z.number().int()),
    counts_by_interest: z.partialRecord(FacilityInterest, z.number().int()),
  })
  .meta({ id: 'FacilitiesNearbyResponse' });
export type FacilitiesNearbyResponse = z.infer<typeof FacilitiesNearbyResponse>;
