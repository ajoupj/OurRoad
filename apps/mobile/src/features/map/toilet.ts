import type { ConstraintKey, NearbyFacilityItem, RouteLevel } from '@modu/contracts';
import { t } from '@modu/copy';
import { router } from 'expo-router';
import { api, type ApiClient } from '../../api/client.ts';
import { tripStore } from '../search/stores.ts';
import { fetchNearbyFacilities } from './api.ts';

export const TOILET_RADIUS_M = 500;

export type ToiletResult =
  { kind: 'ok'; item: NearbyFacilityItem } | { kind: 'none' } | { kind: 'failed' };

export async function findNearestToilet(
  here: { lat: number; lng: number },
  constraints: readonly ConstraintKey[],
  level?: RouteLevel,
  client: ApiClient = api,
): Promise<ToiletResult> {
  try {
    const res = await fetchNearbyFacilities(
      {
        center: { type: 'Point', coordinates: [here.lng, here.lat] },
        radius_m: TOILET_RADIUS_M,
        interests: ['TOILET'],
        constraints: [...constraints],
        ...(level ? { level } : {}),
      },
      client,
    );
    const rank = (x: NearbyFacilityItem) => (x.access_status === 'VERIFIED' ? 0 : 1);
    const best = [...res.items].sort((a, b) => rank(a) - rank(b) || a.distance_m - b.distance_m)[0];
    return best ? { kind: 'ok', item: best } : { kind: 'none' };
  } catch {
    return { kind: 'failed' };
  }
}

export function goToToilet(item: NearbyFacilityItem): void {
  tripStore.setField('origin', { kind: 'current', name: t('search.current_location') });
  tripStore.setField('destination', {
    kind: 'place',
    name: item.name,
    lat: item.lat,
    lng: item.lng,
  });
  router.push('/routes');
}
