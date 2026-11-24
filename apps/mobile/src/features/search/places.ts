import {
  nonSpaceLength,
  PLACE_QUERY_MIN,
  PlaceSearchResponse,
  ReverseGeocodeResponse,
  type Place,
} from '@modu/contracts';
import { t } from '@modu/copy';
import { isJinjuPoint } from '@modu/nav-core';
import { api, ApiError, type ApiClient } from '../../api/client.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { locateOnce, type HereFix } from '../map/here.ts';
import { withOfflineFallback } from '../offline/fallback.ts';
import { containsOfflinePoint } from '../offline/pack.ts';
import { nearbyOfflinePlace, searchOfflinePlaces } from '../offline/places.ts';
import { loadOfflineWalkingGraph } from '../offline/walking-source.ts';

export const SEARCH_DEBOUNCE_MS = 300;
export const shouldSearch = (q: string): boolean => nonSpaceLength(q) >= PLACE_QUERY_MIN;

export interface LatLng {
  lat: number;
  lng: number;
}

export async function searchPlaces(
  q: string,
  near?: LatLng,
  client: ApiClient = api,
  signal?: AbortSignal,
): Promise<{ items: Place[]; offline: boolean }> {
  const stored = () => ({ items: searchOfflinePlaces(q, near), offline: true });
  if (client === api && usesDirectNativeApi) {
    if (signal?.aborted) throw new ApiError(0, 'aborted');
    return stored();
  }
  const body = near ? { q: q.trim(), lat: near.lat, lng: near.lng } : { q: q.trim() };
  return withOfflineFallback<{ items: Place[]; offline: boolean }>(
    async () => {
      const res = await client.post('/v1/places/search', body, PlaceSearchResponse, signal);
      const items = res.items.map((place) =>
        !place.in_service_area && isJinjuPoint(place) ? { ...place, in_service_area: true } : place,
      );
      return { items, offline: false };
    },
    stored,
    client === api,
    signal,
  );
}

export async function reverseGeocode(point: LatLng, client: ApiClient = api) {
  const stored = async () => {
    const graph = await loadOfflineWalkingGraph(point);
    const inService = containsOfflinePoint(graph, point);
    const nearby = inService ? nearbyOfflinePlace(point) : null;
    return {
      ...point,
      label: nearby
        ? t('search.offline.nearby', { name: nearby.name })
        : t('search.current_location'),
      address: '',
      in_service_area: inService,
    };
  };
  if (client === api && usesDirectNativeApi) return stored();
  return withOfflineFallback(
    async () => {
      const result = await client.post('/v1/places/reverse', point, ReverseGeocodeResponse);
      return { ...result, in_service_area: result.in_service_area || isJinjuPoint(point) };
    },
    stored,
    client === api,
  );
}

export type LocationResult =
  | { status: 'granted'; position: LatLng; fix: HereFix }
  | { status: 'denied' }
  | { status: 'unavailable'; reason?: 'services-disabled' };

export async function currentLocation(): Promise<LocationResult> {
  const fix = await locateOnce();
  if (fix.kind === 'ok')
    return { status: 'granted', position: { lat: fix.lat, lng: fix.lng }, fix };
  if (fix.kind === 'unavailable' && fix.reason)
    return { status: 'unavailable', reason: fix.reason };
  return { status: fix.kind };
}

export function distanceParts(m: number | null): {
  key: 'search.distance_m' | 'search.distance_km';
  params: Record<string, string | number>;
} | null {
  if (m === null) return null;
  if (m < 1000) return { key: 'search.distance_m', params: { m: Math.round(m / 10) * 10 } };
  return { key: 'search.distance_km', params: { km: (m / 1000).toFixed(1) } };
}
