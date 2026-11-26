import {
  JINJU_BF_PLACES,
  JINJU_OVERPASSES,
  JINJU_PUBLIC_COOLING_SHELTERS,
  JINJU_PUBLIC_TOILETS,
  JINJU_WHEELCHAIR_CHARGERS,
} from './jinju-facility-data.ts';
import type { UnverifiedFacility } from './unverified-facilities.ts';

function facility(
  [id, name, lat, lng]: readonly [string, string, number, number],
  group: string,
  interest: UnverifiedFacility['interest'],
  type: UnverifiedFacility['type'],
  source: string,
  accessibleToilet = false,
): UnverifiedFacility {
  return {
    facility_id: `jinju-${group}-${id}`,
    name,
    lat,
    lng,
    interest,
    type,
    access_status: 'UNVERIFIED',
    access_walk_m: null,
    access_info: {
      ramp: type === 'RAMP' ? 'PRESENT' : 'UNKNOWN',
      elevator: 'UNKNOWN',
      accessible_toilet: accessibleToilet ? 'PRESENT' : 'UNKNOWN',
      entrance_kerb_cm: null,
      verified_at: null,
    },
    source_label_key: source,
    verified_at: null,
    is_demo: false,
  };
}

export const jinjuOverpasses = JINJU_OVERPASSES.map(
  ([id, name, lat, lng, hasRecordedRamp, notice]) => ({
    ...facility(
      [id, name, lat, lng],
      'overpass',
      'DISABILITY_FACILITY',
      hasRecordedRamp ? 'RAMP' : 'OTHER',
      'fac.source.jinju_overpass',
    ),
    ...(notice ? { notice } : {}),
  }),
);

export const jinjuPublicFacilities: readonly UnverifiedFacility[] = [
  ...JINJU_BF_PLACES.map((row) =>
    facility(row, 'bf', 'DISABILITY_FACILITY', 'OTHER', 'fac.source.jinju_bf'),
  ),
  ...jinjuOverpasses.filter((overpass) => overpass.access_info.ramp === 'PRESENT'),
  ...JINJU_PUBLIC_TOILETS.map(([id, name, lat, lng, evidence]) =>
    facility(
      [id, name, lat, lng],
      'toilet',
      'TOILET',
      evidence > 0 ? 'TOILET_ACCESSIBLE' : 'TOILET_PUBLIC',
      evidence === 2 ? 'fac.source.gyeongnam_accessible_toilet' : 'fac.source.jinju_public_toilet',
      evidence > 0,
    ),
  ),
  ...JINJU_WHEELCHAIR_CHARGERS.map((row) =>
    facility(
      row,
      'charger',
      'DISABILITY_FACILITY',
      'WHEELCHAIR_CHARGER',
      'fac.source.jinju_charger',
    ),
  ),
  ...JINJU_PUBLIC_COOLING_SHELTERS.map((row) =>
    facility(row, 'shelter', 'COOLING_SHELTER', 'SHELTER', 'fac.source.jinju_cooling_shelter'),
  ),
];
