import { FACILITY_NEARBY_RADIUS, type FacilityInterest, type StationGuide } from '@modu/contracts';
import { t } from '@modu/copy';
import type { LatLng } from '@modu/ui/map';
import { servingRouteSummary } from '../bus/serving-routes.ts';
import { statusText, typeName } from '../facilities/present.ts';
import { searchSubwayStations } from '../stations/subway.ts';
import { fetchNearbyBusBoard, fetchNearbyFacilities } from './api.ts';
import { distanceText } from './geo.ts';

export interface MapSearchResult extends LatLng {
  id: string;
  name: string;
  detail: string;
  address?: string;
  interest?: FacilityInterest;
  stationGuide?: StationGuide;
  stopCode?: string;
}

export const MAP_FACILITY_INTERESTS = [
  'COOLING_SHELTER',
  'TOILET',
  'DISABILITY_FACILITY',
] as const satisfies readonly FacilityInterest[];
export type MapFacilityFilter = 'ALL' | (typeof MAP_FACILITY_INTERESTS)[number];

const RESULT_LIMIT = 12;

function resultDistance(metres: number): string {
  return metres < 10 ? t('map.dir.HERE') : distanceText(metres).screen;
}

function limitedResults(items: MapSearchResult[]): MapSearchResult[] {
  const distinct = new Map<string, MapSearchResult>();
  for (const item of items) {
    const name = item.name.trim();
    if (!name || distinct.has(item.id)) continue;
    distinct.set(item.id, { ...item, name });
    if (distinct.size === RESULT_LIMIT) break;
  }
  return [...distinct.values()];
}

export async function searchMapStops(center: LatLng): Promise<MapSearchResult[]> {
  const { items } = await fetchNearbyBusBoard(center);
  return items.map((stop) => ({
    id: stop.station_id,
    name: stop.name,
    lat: stop.lat,
    lng: stop.lng,
    ...(stop.mobile_no ? { stopCode: stop.mobile_no } : {}),
    detail: [
      t('fac.type.BUS_STOP'),
      stop.mobile_no ? t('bus.home.stop_number', { number: stop.mobile_no }) : '',
      resultDistance(stop.distance_m),
      servingRouteSummary(stop.routeNumbers),
    ]
      .filter(Boolean)
      .join(' · '),
  }));
}

export async function searchMapSubway(
  query: string,
  center: LatLng,
  signal: AbortSignal,
): Promise<MapSearchResult[]> {
  const stations = await searchSubwayStations(query, center, signal);
  return stations.map(({ id, name, lat, lng, address, lines, distance_m, guide }) => ({
    id,
    name,
    lat,
    lng,
    address,
    detail: [...lines, resultDistance(distance_m)].join(' · '),
    stationGuide: guide,
  }));
}

export async function searchMapDiscover(
  center: LatLng,
  filter: MapFacilityFilter,
): Promise<MapSearchResult[]> {
  const interests = filter === 'ALL' ? [...MAP_FACILITY_INTERESTS] : [filter];
  async function searchWithin(radius: number): Promise<MapSearchResult[]> {
    const nearby = await fetchNearbyFacilities({
      center: { type: 'Point', coordinates: [center.lng, center.lat] },
      radius_m: radius,
      interests,
      constraints: [],
      level: 'GENERAL',
    });
    return limitedResults(
      nearby.items
        .filter((item) => !item.is_demo)
        .map((item) => ({
          id: item.facility_id,
          name: item.name,
          interest: item.interest,
          lat: item.lat,
          lng: item.lng,
          detail: [typeName(item), resultDistance(item.distance_m), statusText(item).screen].join(
            ' · ',
          ),
        })),
    );
  }
  const near = await searchWithin(FACILITY_NEARBY_RADIUS.default);
  return near.length > 0 ? near : searchWithin(FACILITY_NEARBY_RADIUS.max);
}
