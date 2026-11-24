import {
  FACILITY_NEARBY_RADIUS,
  FACILITY_RADIUS_M,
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
import { dist, localFrame, projectOnSegment } from './geo.ts';

export type UnverifiedFacility = Omit<NearbyFacilityItem, 'distance_m'> & {
  access_status: 'UNVERIFIED';
  access_walk_m: null;
};

const MAX_LISTED_FACILITIES = 30;

function counts(items: readonly { interest: FacilityInterest }[]) {
  const values: Partial<Record<FacilityInterest, number>> = {};
  for (const item of items) values[item.interest] = (values[item.interest] ?? 0) + 1;
  return values;
}

function result<T extends { interest: FacilityInterest }>(
  found: T[],
  policyVersion: string,
  level?: RouteLevel,
) {
  const items = listsUnverifiedFacilities(level) ? found.slice(0, MAX_LISTED_FACILITIES) : [];
  const hidden = found.slice(items.length);
  return {
    policy_version: policyVersion,
    items,
    counts_by_interest: counts(items),
    unverified_count: hidden.length,
    unverified_count_by_interest: counts(hidden),
  };
}

export function findUnverifiedFacilitiesNearby(
  body: FacilitiesNearbyRequestInput,
  facilities: readonly UnverifiedFacility[],
  policyVersion: string,
): FacilitiesNearbyResponse {
  const [lng, lat] = body.center.coordinates;
  const frame = localFrame({ lng, lat });
  const radius = body.radius_m ?? FACILITY_NEARBY_RADIUS.default;
  const found = facilities.flatMap((place): NearbyFacilityItem[] => {
    if (!body.interests.includes(place.interest)) return [];
    const xy = frame.toXY(place);
    const d = Math.hypot(xy.x, xy.y);
    return d <= radius ? [{ ...place, distance_m: Math.round(d) }] : [];
  });
  found.sort((a, b) => a.distance_m - b.distance_m);
  return { radius_m: radius, ...result(found, policyVersion, body.level) };
}

export function findUnverifiedFacilitiesAlongRoute(
  body: FacilitiesAlongRouteRequest,
  facilities: readonly UnverifiedFacility[],
  policyVersion: string,
): FacilitiesAlongRouteResponse {
  const coordinates = body.route.geometry.coordinates;
  const first = coordinates[0];
  if (!first)
    return {
      radius_m: FACILITY_RADIUS_M,
      ...result<RouteFacilityItem>([], policyVersion, body.level),
    };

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
  const found = facilities.flatMap((place): RouteFacilityItem[] => {
    if (!body.interests.includes(place.interest)) return [];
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
  return { radius_m: FACILITY_RADIUS_M, ...result(found, policyVersion, body.level) };
}
