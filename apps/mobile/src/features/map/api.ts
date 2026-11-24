import {
  EnvTilesMetaResponse,
  FACILITY_NEARBY_RADIUS,
  FacilitiesNearbyResponse,
  type FacilitiesNearbyRequestInput,
} from '@modu/contracts';
import { isJinjuPoint } from '@modu/nav-core';
import { api, ApiError, apiBaseUrl, type ApiClient } from '../../api/client.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { isOffline, withOfflineFallback } from '../offline/fallback.ts';
import { nearbyOfflineFacilities } from '../offline/facilities.ts';
import { postWithLegacySupport } from '../routes/compatibility.ts';

export const MAX_FACILITY_LOCATION_ERROR_M = FACILITY_NEARBY_RADIUS.default;

export const isFacilityOutsideArea = (error: unknown): boolean =>
  error instanceof ApiError && error.detail === 'center-outside-service-area';

export async function fetchEnvMeta(): Promise<EnvTilesMetaResponse> {
  if (usesDirectNativeApi) throw new ApiError(503, 'direct-api-unavailable');
  if (await isOffline()) throw new ApiError(0, 'network');
  const res = await fetch(`${apiBaseUrl()}/v1/env-tiles/meta`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new ApiError(res.status, 'env-meta');
  return EnvTilesMetaResponse.parse(await res.json());
}

export function fetchNearbyFacilities(
  body: FacilitiesNearbyRequestInput,
  client: ApiClient = api,
  signal?: AbortSignal,
) {
  const [lng, lat] = body.center.coordinates;
  if (client === api && (usesDirectNativeApi || isJinjuPoint({ lng, lat }))) {
    if (signal?.aborted) return Promise.reject(new ApiError(0, 'aborted'));
    return Promise.resolve(nearbyOfflineFacilities(body));
  }
  const { level: _level, ...legacy } = body;
  if (legacy.radius_m !== undefined) legacy.radius_m = Math.min(legacy.radius_m, 500);
  return withOfflineFallback(
    () =>
      postWithLegacySupport(
        client,
        '/v1/facilities/nearby',
        body,
        FacilitiesNearbyResponse,
        legacy,
        signal,
      ),
    () => nearbyOfflineFacilities(body),
    client === api,
    signal,
  );
}
