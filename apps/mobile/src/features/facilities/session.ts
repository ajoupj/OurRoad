import { FacilitiesAlongRouteResponse, type FacilitiesAlongRouteRequest } from '@modu/contracts';
import { api, type ApiClient } from '../../api/client.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { withOfflineFallback } from '../offline/fallback.ts';
import { alongOfflineFacilities } from '../offline/facilities.ts';
import { isOfflineRouteId } from '../offline/solver.ts';
import { postWithLegacySupport } from '../routes/compatibility.ts';

const MAX_ENTRIES = 8;
const cache = new Map<string, FacilitiesAlongRouteResponse>();

export const requestKey = (body: FacilitiesAlongRouteRequest) =>
  JSON.stringify([
    body.route.route_id,
    body.interests,
    [...body.constraints].sort(),
    body.level ?? null,
  ]);

export const facilitySession = {
  get: (key: string) => cache.get(key) ?? null,
  put(key: string, res: FacilitiesAlongRouteResponse) {
    cache.delete(key);
    cache.set(key, res);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  },
  find(facilityId: string) {
    for (const res of [...cache.values()].reverse()) {
      const item = res.items.find((i) => i.facility_id === facilityId);
      if (item) return item;
    }
    return null;
  },
  reset() {
    cache.clear();
  },
};

export async function fetchFacilities(body: FacilitiesAlongRouteRequest, client: ApiClient = api) {
  if (client === api && (usesDirectNativeApi || isOfflineRouteId(body.route.route_id ?? '')))
    return alongOfflineFacilities(body);
  const { level: _level, ...legacy } = body;
  return withOfflineFallback(
    () =>
      postWithLegacySupport(
        client,
        '/v1/facilities/along-route',
        body,
        FacilitiesAlongRouteResponse,
        legacy,
      ),
    () => alongOfflineFacilities(body),
    client === api,
  );
}
