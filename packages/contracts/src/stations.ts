import { z } from 'zod';

export const STATION_NEARBY_RADIUS = { min: 100, max: 1000, default: 500 } as const;
export const STATION_NEARBY_MAX = 5;

const LngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const StationsNearbyRequest = z
  .strictObject({
    center: z.strictObject({ type: z.literal('Point'), coordinates: LngLat }),
    radius_m: z
      .number()
      .int()
      .min(STATION_NEARBY_RADIUS.min)
      .max(STATION_NEARBY_RADIUS.max)
      .default(STATION_NEARBY_RADIUS.default),
  })
  .meta({ id: 'StationsNearbyRequest' });
export type StationsNearbyRequest = z.infer<typeof StationsNearbyRequest>;
export type StationsNearbyRequestInput = z.input<typeof StationsNearbyRequest>;

export const StationElevator = z
  .strictObject({
    line: z.string().nullable(),
    exit_no: z.string().nullable(),
    location: z.string(),
    floor_from: z.string().nullable(),
    floor_to: z.string().nullable(),
  })
  .meta({ id: 'StationElevator' });
export type StationElevator = z.infer<typeof StationElevator>;

export const StationTransfer = z
  .strictObject({
    from: z.string(),
    to: z.string(),
    steps: z.array(z.string()).min(1).max(20),
  })
  .meta({ id: 'StationTransfer' });
export type StationTransfer = z.infer<typeof StationTransfer>;

export const StationGuide = z
  .strictObject({
    station_id: z.string().regex(/^st_[0-9A-HJKMNP-TV-Z]{26}$/),
    name: z.string(),
    lines: z.array(z.string()),
    lat: z.number(),
    lng: z.number(),
    distance_m: z.number().int().nonnegative(),
    elevators: z.array(StationElevator).max(30),
    transfers: z.array(StationTransfer).max(30),
    source_label_key: z.literal('station.source'),
    observed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .meta({ id: 'StationGuide' });
export type StationGuide = z.infer<typeof StationGuide>;

export const StationsNearbyResponse = z
  .strictObject({ items: z.array(StationGuide).max(STATION_NEARBY_MAX) })
  .meta({ id: 'StationsNearbyResponse' });
export type StationsNearbyResponse = z.infer<typeof StationsNearbyResponse>;

export const SubwayArrivalsRequest = z
  .strictObject({
    station: z.string().trim().min(1).max(80),
    lines: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
  })
  .meta({ id: 'SubwayArrivalsRequest' });
export type SubwayArrivalsRequest = z.infer<typeof SubwayArrivalsRequest>;

const SubwayDirection = z.enum(['상행', '하행', '내선', '외선']);
const SubwayArrival = z.strictObject({
  id: z.string().min(1),
  destination: z.string(),
  express: z.boolean(),
  arrives_at: z.iso.datetime().nullable(),
  detail: z.string().nullable(),
});

export const SubwayArrivalGroup = z.strictObject({
  line: z.string().min(1),
  direction: SubwayDirection,
  toward: z.string().nullable(),
  trains: z.array(SubwayArrival).max(3),
});
export type SubwayArrivalGroup = z.infer<typeof SubwayArrivalGroup>;

export const SubwayArrivalsResponse = z
  .strictObject({
    status: z.enum(['live', 'none', 'unavailable', 'unconfigured', 'error']),
    groups: z.array(SubwayArrivalGroup).max(48),
    poll_after_s: z.number().int().min(30).max(180).nullable(),
  })
  .meta({ id: 'SubwayArrivalsResponse' });
export type SubwayArrivalsResponse = z.infer<typeof SubwayArrivalsResponse>;
