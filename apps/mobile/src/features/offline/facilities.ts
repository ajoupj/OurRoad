import {
  FACILITY_TYPES_BY_INTEREST,
  FacilityType,
  type FacilitiesAlongRouteRequest,
  type FacilitiesAlongRouteResponse,
  type FacilitiesNearbyRequestInput,
  type FacilitiesNearbyResponse,
  type FacilityInterest,
} from '@modu/contracts';
import {
  findUnverifiedFacilitiesAlongRoute,
  findUnverifiedFacilitiesNearby,
  isJinjuPoint,
  jinjuPublicFacilities,
  type UnverifiedFacility,
} from '@modu/nav-core';
import pack from '../../../assets/offline/suwon-places.json';
import { OFFLINE_POLICY_VERSION } from './solver.ts';

function availableSuwonFacilities(interests: readonly FacilityInterest[]): UnverifiedFacility[] {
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

export function nearbyOfflineFacilities(
  body: FacilitiesNearbyRequestInput,
): FacilitiesNearbyResponse {
  const [lng, lat] = body.center.coordinates;
  const facilities = isJinjuPoint({ lng, lat })
    ? jinjuPublicFacilities
    : availableSuwonFacilities(body.interests);
  return findUnverifiedFacilitiesNearby(body, facilities, OFFLINE_POLICY_VERSION);
}

export function alongOfflineFacilities(
  body: FacilitiesAlongRouteRequest,
): FacilitiesAlongRouteResponse {
  const first = body.route.geometry.coordinates[0];
  const facilities =
    first && isJinjuPoint({ lng: first[0], lat: first[1] })
      ? jinjuPublicFacilities
      : availableSuwonFacilities(body.interests);
  return findUnverifiedFacilitiesAlongRoute(body, facilities, OFFLINE_POLICY_VERSION);
}
