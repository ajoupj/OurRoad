import { z } from 'zod';
import { ArrivalStatus, NoRouteReason } from './enums.ts';
import { LegacyWalkRoute } from './legacy-routes.ts';
import { WalkRoute, WalkRouteRequest } from './routes.ts';

export const TransitSourceMode = z.enum(['mock', 'live']).meta({ id: 'TransitSourceMode' });
export type TransitSourceMode = z.infer<typeof TransitSourceMode>;

const GbisId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

export const TransitArrivalsQuery = z
  .strictObject({
    station_id: GbisId,
    route_id: GbisId,
    sta_order: z.coerce.number().int().min(1).max(500).optional(),
  })
  .meta({ id: 'TransitArrivalsQuery' });
export type TransitArrivalsQuery = z.infer<typeof TransitArrivalsQuery>;

export const TransitArrival = z
  .strictObject({
    order: z.number().int().min(1),
    predict_min: z.number().int().nonnegative().nullable(),
    remaining_stops: z.number().int().nonnegative().nullable(),
    plate_no: z.string().nullable(),
    low_floor: z.boolean().nullable(),
    stable: z.boolean(),
  })
  .meta({ id: 'TransitArrival' });

export const TransitArrivalsResponse = z
  .strictObject({
    status: ArrivalStatus,
    fetched_at: z.string().nullable(),
    source_time: z.string().nullable(),
    source_age_s: z.number().int().nonnegative().nullable(),
    poll_after_s: z.number().int().positive(),
    arrivals: z.array(TransitArrival),
    source_mode: TransitSourceMode.default('mock'),
  })
  .meta({ id: 'TransitArrivalsResponse' });
export type TransitArrivalsResponse = z.infer<typeof TransitArrivalsResponse>;

export const TransitStationArrivalsParams = z.strictObject({ stationId: GbisId });
export const TransitStationArrivalsQuery = z.object({
  vehicle_types: z.literal('1').optional(),
});

export const TransitStationArrival = z.strictObject({
  route_id: GbisId,
  route_no: z.string().min(1),
  direction: z.string().nullable(),
  stop_sequence: z.number().int().positive().optional(),
  eta_seconds: z.number().int().nonnegative(),
  eta_precision: z.enum(['seconds', 'minutes']).optional(),
  low_floor: z.boolean().nullable().optional(),
  low_floor_eta_seconds: z.number().int().nonnegative().nullable().optional(),
  low_floor_eta_precision: z.enum(['seconds', 'minutes']).optional(),
});
export type TransitStationArrival = z.infer<typeof TransitStationArrival>;

export const STATION_ARRIVAL_LIMIT = 40;
const stationArrivalBase = {
  station_id: GbisId,
  poll_after_s: z.number().int().positive(),
};

export const TransitStationArrivalsResponse = z
  .discriminatedUnion('status', [
    z.strictObject({
      ...stationArrivalBase,
      status: z.literal('live'),
      fetched_at: z.iso.datetime(),
      items: z.array(TransitStationArrival).min(1).max(STATION_ARRIVAL_LIMIT),
    }),
    z.strictObject({
      ...stationArrivalBase,
      status: z.literal('none'),
      fetched_at: z.iso.datetime(),
      items: z.tuple([]),
    }),
    z.strictObject({
      ...stationArrivalBase,
      status: z.literal('unavailable'),
      fetched_at: z.null(),
      items: z.tuple([]),
    }),
  ])
  .meta({ id: 'TransitStationArrivalsResponse' });
export type TransitStationArrivalsResponse = z.infer<typeof TransitStationArrivalsResponse>;

export const NearbyStopsRequest = z
  .strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radius_m: z.number().int().min(100).max(1000).default(500),
  })
  .meta({ id: 'NearbyStopsRequest' });
export type NearbyStopsRequest = z.infer<typeof NearbyStopsRequest>;

export const NearbyStop = z
  .strictObject({
    station_id: z.string(),
    name: z.string(),
    mobile_no: z.string().nullable(),
    lat: z.number(),
    lng: z.number(),
    distance_m: z.number().int().nonnegative(),
    route_count: z.number().int().nonnegative(),
  })
  .meta({ id: 'NearbyStop' });

export const NearbyStopsResponse = z
  .strictObject({ items: z.array(NearbyStop).max(20) })
  .meta({ id: 'NearbyStopsResponse' });
export type NearbyStopsResponse = z.infer<typeof NearbyStopsResponse>;

export const BusRoutesSearchRequest = NearbyStopsRequest.extend({
  query: z.string().trim().max(64).default(''),
}).meta({ id: 'BusRoutesSearchRequest' });
export type BusRoutesSearchRequest = z.infer<typeof BusRoutesSearchRequest>;

const BusServiceHours = z.strictObject({
  first: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  last: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
const BusHeadway = z.tuple([z.number().int().positive(), z.number().int().positive()]);

export const BusRouteHit = z.strictObject({
  id: GbisId,
  number: z.string().min(1),
  type: z.string().nullable(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  nearestStop: NearbyStop.pick({
    station_id: true,
    name: true,
    lat: true,
    lng: true,
    distance_m: true,
  }).nullable(),
  schedule: z
    .strictObject({
      asOf: z.iso.date(),
      weekday: BusHeadway.optional(),
      weekend: BusHeadway.optional(),
      outbound: BusServiceHours.optional(),
      return: BusServiceHours.optional(),
    })
    .optional(),
});
export type BusRouteHit = z.infer<typeof BusRouteHit>;

export const BusRoutesSearchResponse = z
  .strictObject({ items: z.array(BusRouteHit).max(20) })
  .meta({ id: 'BusRoutesSearchResponse' });
export type BusRoutesSearchResponse = z.infer<typeof BusRoutesSearchResponse>;

export const TransitPlanRequest = WalkRouteRequest.omit({ max_alternatives: true })
  .extend({ max_plans: z.number().int().min(1).max(3).default(3) })
  .meta({ id: 'TransitPlanRequest' });
export type TransitPlanRequest = z.infer<typeof TransitPlanRequest>;

const PlanStation = z.strictObject({
  station_id: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  seq: z.number().int().min(1),
  distance_m: z.number().int().nonnegative(),
});

export const TransitPlanNoReason = z.enum([
  'NO_DIRECT_ROUTE',
  'ACCESS_ALL_VIOLATE',
  'OUT_OF_SERVICE_AREA',
  'REFERENCE_DATA_STALE',
]);

export const TransitTransfer = z
  .strictObject({
    route_id: z.string(),
    route_no: z.string(),
    direction_name: z.string(),
    board_station: PlanStation,
    alight_station: PlanStation,
    stops_count: z.number().int().positive(),
    est_ride_min: z.number().int().positive(),
    walk: WalkRoute.nullable(),
    walk_m: z.number().int().nonnegative(),
  })
  .meta({ id: 'TransitTransfer' });
export type TransitTransfer = z.infer<typeof TransitTransfer>;

export const TransitPlan = z
  .strictObject({
    plan_id: z.string(),
    route_id: z.string(),
    route_no: z.string(),
    direction_name: z.string(),
    board_station: PlanStation,
    alight_station: PlanStation,
    stops_count: z.number().int().positive(),
    est_ride_min: z.number().int().positive(),
    access_walk: WalkRoute.nullable(),
    access_status: NoRouteReason.nullable(),
    egress_walk: WalkRoute.nullable(),
    egress_status: NoRouteReason.nullable(),
    low_floor_hint: z.literal('UNKNOWN'),
    note_key: z.literal('transit.estimate_only'),
    transfer: TransitTransfer.nullable().default(null),
  })
  .meta({ id: 'TransitPlan' });
export type TransitPlan = z.infer<typeof TransitPlan>;

export const TransitPlansResponse = z
  .strictObject({
    policy_version: z.string(),
    plans: z.array(TransitPlan).max(5),
    no_plan_reason: TransitPlanNoReason.nullable(),
    source_mode: TransitSourceMode.default('mock'),
    demo_network: z.boolean().default(false),
  })
  .meta({ id: 'TransitPlansResponse' });
export type TransitPlansResponse = z.infer<typeof TransitPlansResponse>;

const LegacyTransitTransfer = z.strictObject(TransitTransfer.shape).extend({
  walk: LegacyWalkRoute.nullable(),
});

const LegacyTransitPlan = z.strictObject(TransitPlan.shape).extend({
  access_walk: LegacyWalkRoute.nullable(),
  egress_walk: LegacyWalkRoute.nullable(),
  transfer: LegacyTransitTransfer.nullable().default(null),
});

export const LegacyTransitPlansResponse = z
  .strictObject(TransitPlansResponse.shape)
  .extend({ plans: z.array(LegacyTransitPlan).max(5) })
  .meta({ id: 'LegacyTransitPlansResponse' });
export type LegacyTransitPlansResponse = z.infer<typeof LegacyTransitPlansResponse>;

export const TransitPlansWireResponse = z
  .union([TransitPlansResponse, LegacyTransitPlansResponse])
  .meta({ id: 'TransitPlansWireResponse' });

export const TransitJourneyRequest = WalkRouteRequest.pick({
  origin: true,
  destination: true,
}).meta({ id: 'TransitJourneyRequest' });
export type TransitJourneyRequest = z.infer<typeof TransitJourneyRequest>;

export const TransitJourneyLeg = z
  .strictObject({
    mode: z.enum(['WALKING', 'BUS', 'SUBWAY']),
    label: z.string().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
    duration_min: z.number().int().nonnegative(),
  })
  .meta({ id: 'TransitJourneyLeg' });
export type TransitJourneyLeg = z.infer<typeof TransitJourneyLeg>;

export const TransitJourney = z
  .strictObject({
    id: z.string(),
    mode: z.enum(['BUS', 'SUBWAY', 'BUS_AND_SUBWAY']),
    total_min: z.number().int().positive(),
    walking_min: z.number().int().nonnegative(),
    transfers: z.number().int().nonnegative(),
    legs: z.array(TransitJourneyLeg).min(1),
  })
  .meta({ id: 'TransitJourney' });
export type TransitJourney = z.infer<typeof TransitJourney>;

export const TransitJourneysResponse = z
  .discriminatedUnion('status', [
    z.strictObject({ status: z.literal('ok'), journeys: z.array(TransitJourney) }),
    z.strictObject({ status: z.literal('unavailable'), journeys: z.tuple([]) }),
  ])
  .meta({ id: 'TransitJourneysResponse' });
export type TransitJourneysResponse = z.infer<typeof TransitJourneysResponse>;

export const RouteStopsParams = z.strictObject({ routeId: GbisId });

export const RouteStopsResponse = z
  .strictObject({
    route_id: z.string(),
    route_no: z.string(),
    reference_synced_at: z.string(),
    stops: z.array(
      z.strictObject({
        seq: z.number().int().min(1),
        station_id: z.string(),
        name: z.string(),
        lat: z.number(),
        lng: z.number(),
        turn_point: z.boolean(),
      }),
    ),
    shape: z
      .strictObject({
        coordinates: z.array(z.tuple([z.number(), z.number()])).min(2),
        synced_at: z.string(),
      })
      .nullable()
      .default(null),
  })
  .meta({ id: 'RouteStopsResponse' });
export type RouteStopsResponse = z.infer<typeof RouteStopsResponse>;

const RouteVehiclePosition = z.strictObject({
  id: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  observed_at: z.iso.datetime(),
  low_floor: z.boolean().nullable(),
  direction: z.string().nullable(),
});

export const RouteVehiclePositionsQuery = z.strictObject({
  route_no: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,14}$/)
    .optional(),
});

const routeVehiclePositionsBase = {
  poll_after_s: z.number().int().positive(),
};

export const RouteVehiclePositionsResponse = z
  .discriminatedUnion('status', [
    z.strictObject({
      ...routeVehiclePositionsBase,
      status: z.literal('live'),
      fetched_at: z.iso.datetime(),
      vehicles: z.array(RouteVehiclePosition).min(1).max(50),
    }),
    z.strictObject({
      ...routeVehiclePositionsBase,
      status: z.literal('none'),
      fetched_at: z.iso.datetime(),
      vehicles: z.tuple([]),
    }),
    z.strictObject({
      ...routeVehiclePositionsBase,
      status: z.literal('unavailable'),
      fetched_at: z.null(),
      vehicles: z.tuple([]),
    }),
  ])
  .meta({ id: 'RouteVehiclePositionsResponse' });

export type RouteVehiclePositionsResponse = z.infer<typeof RouteVehiclePositionsResponse>;
