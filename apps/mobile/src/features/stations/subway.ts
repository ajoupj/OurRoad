import { STATION_NEARBY_RADIUS, type StationGuide } from '@modu/contracts';
import type { LatLng } from '@modu/ui/map';
import catalog from '../../../assets/offline/suwon-subway-stations.json';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { subwayLines } from '../bus/subway-network.ts';
import { distanceM } from '../map/geo.ts';
import { isOffline } from '../offline/fallback.ts';
import { fetchNearbyStations } from './stations.ts';

export interface SubwayStation extends LatLng {
  id: string;
  name: string;
  address?: string;
  lines: readonly string[];
  distance_m: number;
  guide?: StationGuide;
}

type StationCandidate = Omit<SubwayStation, 'distance_m'> & { aliases?: readonly string[] };

const NEARBY_RADIUS_M = 2_000;
const SAME_STATION_RADIUS_M = 350;
const RESULT_LIMIT = 12;
const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const stationKey = (name: string) =>
  normalized(name)
    .replace(/\([^()]*\)$/, '')
    .replace(/역$/, '');

function matchingStation(
  candidates: readonly StationCandidate[],
  point: LatLng & { name: string },
) {
  const key = stationKey(point.name);
  return candidates.find(
    (station) =>
      stationKey(station.name) === key && distanceM(station, point) <= SAME_STATION_RADIUS_M,
  );
}

function buildStationCatalog(): StationCandidate[] {
  const candidates: StationCandidate[] = catalog.items.map((station) => ({ ...station }));
  for (const [line, stops] of Object.entries(subwayLines)) {
    for (const [name, lat, lng] of stops) {
      const point = { name, lat, lng };
      const existing = matchingStation(candidates, point);
      if (existing) {
        if (!existing.lines.includes(line)) existing.lines = [...existing.lines, line];
      } else {
        candidates.push({ ...point, id: `rail:network:${line}:${name}`, lines: [line] });
      }
    }
  }
  return candidates;
}

const stationCatalog = buildStationCatalog();

function findStations(
  candidates: readonly StationCandidate[],
  query: string,
  center: LatLng,
): SubwayStation[] {
  const term = normalized(query);
  return candidates
    .flatMap(({ aliases, ...station }) => {
      const distance_m = Math.round(distanceM(center, station));
      if (!term) {
        return distance_m <= NEARBY_RADIUS_M ? [{ ...station, distance_m, rank: 0 }] : [];
      }
      const names = [
        station.name,
        stationKey(station.name),
        ...station.lines,
        ...(aliases ?? []),
      ].map(normalized);
      const rank = names.includes(term) ? 0 : names.some((name) => name.startsWith(term)) ? 1 : 2;
      return names.some((name) => name.includes(term)) ? [{ ...station, distance_m, rank }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.distance_m - b.distance_m)
    .slice(0, RESULT_LIMIT)
    .map(({ rank: _rank, ...station }) => station);
}

export function searchOfflineSubwayStations(query: string, center: LatLng): SubwayStation[] {
  return findStations(stationCatalog, query, center);
}

export async function searchSubwayStations(
  query: string,
  center: LatLng,
  signal?: AbortSignal,
): Promise<SubwayStation[]> {
  if (usesDirectNativeApi || (await isOffline())) return searchOfflineSubwayStations(query, center);
  const nearby = await fetchNearbyStations(center, undefined, {
    radiusM: STATION_NEARBY_RADIUS.max,
    signal,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    return undefined;
  });
  if (!nearby?.items.length) return searchOfflineSubwayStations(query, center);

  const candidates = stationCatalog.map((station) => ({ ...station }));
  for (const guide of nearby.items) {
    const existing = matchingStation(candidates, guide);
    if (existing) {
      existing.guide = guide;
    } else {
      candidates.push({
        id: guide.station_id,
        name: guide.name,
        lat: guide.lat,
        lng: guide.lng,
        lines: guide.lines,
        guide,
      });
    }
  }
  return findStations(candidates, query, center);
}
