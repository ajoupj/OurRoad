import { FACILITY_NEARBY_RADIUS, type FacilityInterest, type StationGuide } from '@modu/contracts';
import { t } from '@modu/copy';
import { isJinjuPoint, jinjuOverpasses } from '@modu/nav-core';
import type { LatLng } from '@modu/ui/map';
import { api } from '../../api/client.ts';
import { fetchNearbyBusBoard } from '../bus/nearby-stops.ts';
import { servingRouteSummary } from '../bus/serving-routes.ts';
import { statusText, typeName } from '../facilities/present.ts';
import { busStopQuery, searchStoredBusStops, type NearbyBusStop } from '../offline/bus-stops.ts';
import { searchPlaces } from '../search/places.ts';
import { searchSubwayStations } from '../stations/subway.ts';
import { fetchNearbyFacilities } from './api.ts';
import { distanceM, distanceText } from './geo.ts';

export interface MapSearchResult extends LatLng {
  id: string;
  name: string;
  detail: string;
  address?: string;
  lines?: readonly string[];
  interest?: FacilityInterest;
  stationGuide?: StationGuide;
  stopCode?: string;
  directionsUnavailable?: true;
}

export type StopSearchLandmark = LatLng & { name: string };

export const MAP_FACILITY_INTERESTS = [
  'COOLING_SHELTER',
  'TOILET',
  'DISABILITY_FACILITY',
] as const satisfies readonly FacilityInterest[];
export type MapFacilityFilter = 'ALL' | 'OVERPASS' | (typeof MAP_FACILITY_INTERESTS)[number];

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

function stopResult(stop: NearbyBusStop): MapSearchResult {
  return {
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
  };
}

export async function searchMapStops(
  keyword: string,
  center: LatLng,
  signal: AbortSignal,
  previousLandmark: StopSearchLandmark | undefined,
): Promise<{ items: MapSearchResult[]; landmark?: StopSearchLandmark }> {
  if (!keyword)
    return { items: (await fetchNearbyBusBoard(center, api, signal)).items.map(stopResult) };

  const { isNumber, matches } = busStopQuery(keyword);
  const landmark = isNumber ? previousLandmark : undefined;
  const stopsCenter = landmark ?? center;
  const live = await fetchNearbyBusBoard(stopsCenter, api, signal).then(
    ({ items }) => ({ items }),
    (error: unknown) => ({ error }),
  );
  const candidates = new Map<string, NearbyBusStop>();
  for (const stop of searchStoredBusStops(stopsCenter, matches))
    candidates.set(stop.station_id, stop);
  if ('items' in live) {
    for (const stop of live.items) {
      if (matches(stop)) candidates.set(stop.station_id, stop);
      else candidates.delete(stop.station_id);
    }
  }
  if (candidates.size || isNumber) {
    if (!candidates.size && 'error' in live) throw live.error;
    return {
      items: [...candidates.values()].sort((a, b) => a.distance_m - b.distance_m).map(stopResult),
      landmark,
    };
  }

  // If the name refers to a landmark, continue showing stops around that place.
  const place = (await searchPlaces(keyword, center, api, signal)).items[0];
  if (!place) {
    if ('error' in live) throw live.error;
    return { items: [] };
  }
  const { items } = await fetchNearbyBusBoard(place, api, signal);
  return {
    items: items.map(stopResult),
    landmark: { lat: place.lat, lng: place.lng, name: place.name },
  };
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
    lines,
    detail: resultDistance(distance_m),
    stationGuide: guide,
  }));
}

export async function searchMapDiscover(
  center: LatLng,
  filter: MapFacilityFilter,
  signal: AbortSignal,
): Promise<MapSearchResult[]> {
  if (filter === 'OVERPASS') {
    if (!isJinjuPoint(center)) return [];
    return jinjuOverpasses
      .map((place) => ({ place, metres: distanceM(center, place) }))
      .sort((a, b) => a.metres - b.metres)
      .map(({ place, metres }) => ({
        id: place.facility_id,
        name: place.name,
        lat: place.lat,
        lng: place.lng,
        ...(place.notice ? { directionsUnavailable: true as const } : {}),
        detail: [
          resultDistance(metres),
          place.access_info.ramp === 'PRESENT' && t('fac.overpass.recorded_ramp'),
          place.notice === 'REMOVAL_ANNOUNCED' && t('fac.overpass.removal_announced'),
          t('fac.source.jinju_overpass'),
        ]
          .filter(Boolean)
          .join(' · '),
      }));
  }
  const interests = filter === 'ALL' ? [...MAP_FACILITY_INTERESTS] : [filter];
  async function searchWithin(radius: number): Promise<MapSearchResult[]> {
    const nearby = await fetchNearbyFacilities(
      {
        center: { type: 'Point', coordinates: [center.lng, center.lat] },
        radius_m: radius,
        interests,
        constraints: [],
        level: 'GENERAL',
      },
      undefined,
      signal,
    );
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
