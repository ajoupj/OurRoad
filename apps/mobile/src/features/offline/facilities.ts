import {
  FACILITY_NEARBY_RADIUS,
  FACILITY_RADIUS_M,
  FACILITY_TYPES_BY_INTEREST,
  FacilityType,
  listsUnverifiedFacilities,
  type FacilitiesAlongRouteRequest,
  type FacilitiesAlongRouteResponse,
  type FacilitiesNearbyRequestInput,
  type FacilitiesNearbyResponse,
  type FacilityInterest,
  type NearbyFacilityItem,
  type RouteFacilityItem,
  type RouteLevel,
} from '@modu/contracts';
import { dist, localFrame, projectOnSegment } from '@modu/nav-core';
import pack from '../../../assets/offline/suwon-places.json';
import { OFFLINE_POLICY_VERSION } from './solver.ts';

type Facility = Omit<NearbyFacilityItem, 'distance_m'>;
const MAX_FACILITIES = 30;

function availableFacilities(interests: readonly FacilityInterest[]): Facility[] {
  return pack.places.flatMap((place) => {
    const raw = (place as { facilityType?: string }).facilityType;
    const type = raw === 'BUS_STOP' ? raw : FacilityType.safeParse(raw).data;
    if (!type) return [];
    const interest = interests.find((item) => FACILITY_TYPES_BY_INTEREST[item].includes(type));
    if (!interest) return [];
    return [
      {
        facility_id: place.id,
        name: place.name,
        lat: place.lat,
        lng: place.lng,
        interest,
        type,
        access_status: 'UNVERIFIED',
        access_walk_m: null,
        access_info: {
          ramp: 'UNKNOWN',
          elevator: 'UNKNOWN',
          accessible_toilet: 'UNKNOWN',
          entrance_kerb_cm: null,
          verified_at: null,
        },
        source_label_key: 'fac.source.osm',
        verified_at: null,
        is_demo: false,
      },
    ];
  });
}

function counts(items: readonly { interest: FacilityInterest }[]) {
  const values: Partial<Record<FacilityInterest, number>> = {};
  for (const item of items) values[item.interest] = (values[item.interest] ?? 0) + 1;
  return values;
}

function result<T extends { interest: FacilityInterest }>(found: T[], level?: RouteLevel) {
  const items = listsUnverifiedFacilities(level) ? found.slice(0, MAX_FACILITIES) : [];
  const hidden = found.slice(items.length);
  return {
    policy_version: OFFLINE_POLICY_VERSION,
    items,
    counts_by_interest: counts(items),
    unverified_count: hidden.length,
    unverified_count_by_interest: counts(hidden),
  };
}

export function nearbyOfflineFacilities(
  body: FacilitiesNearbyRequestInput,
): FacilitiesNearbyResponse {
  const [lng, lat] = body.center.coordinates;
  const frame = localFrame({ lng, lat });
  const radius = body.radius_m ?? FACILITY_NEARBY_RADIUS.default;
  const found = availableFacilities(body.interests).flatMap((place): NearbyFacilityItem[] => {
    const xy = frame.toXY(place);
    const d = Math.hypot(xy.x, xy.y);
    return d <= radius ? [{ ...place, distance_m: Math.round(d) }] : [];
  });
  found.sort((a, b) => a.distance_m - b.distance_m);
  return { radius_m: radius, ...result(found, body.level) };
}

export function alongOfflineFacilities(
  body: FacilitiesAlongRouteRequest,
): FacilitiesAlongRouteResponse {
  const coordinates = body.route.geometry.coordinates;
  const first = coordinates[0];
  if (!first) return { radius_m: FACILITY_RADIUS_M, ...result<RouteFacilityItem>([], body.level) };

  const frame = localFrame({ lng: first[0], lat: first[1] });
  const xy = coordinates.map(([lng, lat]) => frame.toXY({ lng, lat }));
  let accumulated = 0;
  const segments = xy.slice(1).map((b, index) => {
    const a = xy[index]!;
    const length = dist(a, b);
    const entry = { a, b, length, start: accumulated };
    accumulated += length;
    return entry;
  });
  const found = availableFacilities(body.interests).flatMap((place): RouteFacilityItem[] => {
    const p = frame.toXY(place);
    let nearest: { metres: number; along: number; side: RouteFacilityItem['side'] } | undefined;
    for (const { a, b, length, start } of segments) {
      if (length === 0) continue;
      const projection = projectOnSegment(p, a, b);
      if (projection.d > FACILITY_RADIUS_M || (nearest && nearest.metres <= projection.d)) continue;
      const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      nearest = {
        metres: projection.d,
        along: start + projection.t * length,
        side: projection.d < 2 ? 'ON_ROUTE' : cross > 0 ? 'LEFT' : 'RIGHT',
      };
    }
    return nearest
      ? [
          {
            ...place,
            distance_from_start_m: Math.round(nearest.along),
            side: nearest.side,
            offset_m: Math.round(nearest.metres),
          },
        ]
      : [];
  });
  found.sort(
    (a, b) => a.distance_from_start_m - b.distance_from_start_m || a.offset_m - b.offset_m,
  );
  return { radius_m: FACILITY_RADIUS_M, ...result(found, body.level) };
}
