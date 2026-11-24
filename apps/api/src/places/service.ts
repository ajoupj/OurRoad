import {
  normalizePlaceQuery,
  PLACE_LIMIT_MAX,
  type Place,
  type PlaceSearchResponse,
  type ReverseGeocodeResponse,
} from '@modu/contracts';
import type { Pool } from '@modu/db';
import { isJinjuPoint } from '@modu/nav-core';
import { withTimeout, type LatLng, type PlaceProvider } from './provider.ts';
import { distanceM } from './providers/mock.ts';
import { hasNameMatch, mergeRetry, rankPlaces, retryQuery } from './rank.ts';

export const PLACE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const PLACE_CACHE_MAX = 500;
export const PROVIDER_TIMEOUT_MS = 5_000;
const GRID_LAT = 0.0045;
const GRID_LNG = 0.0056;

export interface PlaceServiceOptions {
  provider: PlaceProvider;
  pool: Pool;
  now?: () => number;
  cacheTtlMs?: number;
  timeoutMs?: number;
}

const SERVICE_AREA_SQL = `
select p.i::int as i, exists (
  select 1 from core.region r
  where r.is_active and r.boundary is not null
    and st_dwithin(r.boundary::geography, st_setsrid(st_makepoint(p.lng, p.lat), 4326)::geography, r.service_buffer_m)
) as inside
from unnest($1::float8[], $2::float8[]) with ordinality as p(lng, lat, i)`;

const REGION_ANCHOR_SQL = `
select st_y(p) as lat, st_x(p) as lng
from (select st_pointonsurface(r.boundary) as p from core.region r
      where r.is_active and r.boundary is not null) s`;
export const REGION_ANCHOR_TTL_MS = 10 * 60 * 1000;

export function gridKey(near: LatLng | undefined): string {
  if (!near) return '-';
  return `${Math.round(near.lat / GRID_LAT)}:${Math.round(near.lng / GRID_LNG)}`;
}

export function createPlaceService(opts: PlaceServiceOptions) {
  const now = opts.now ?? Date.now;
  const ttl = opts.cacheTtlMs ?? PLACE_CACHE_TTL_MS;
  const timeoutMs = opts.timeoutMs ?? PROVIDER_TIMEOUT_MS;
  const cache = new Map<string, { at: number; items: Place[] }>();
  let anchor: { at: number; point: LatLng | undefined } | null = null;

  async function regionAnchor(): Promise<LatLng | undefined> {
    if (anchor && now() - anchor.at < REGION_ANCHOR_TTL_MS) return anchor.point;
    const { rows } = await opts.pool.query<{ lat: number; lng: number }>(REGION_ANCHOR_SQL);
    const one = rows.length === 1 ? rows[0] : undefined;
    anchor = { at: now(), point: one ? { lat: Number(one.lat), lng: Number(one.lng) } : undefined };
    return anchor.point;
  }

  async function inServiceArea(points: LatLng[]): Promise<boolean[]> {
    if (points.length === 0) return [];
    const { rows } = await opts.pool.query<{ i: number; inside: boolean }>(SERVICE_AREA_SQL, [
      points.map((p) => p.lng),
      points.map((p) => p.lat),
    ]);
    const out = points.map(isJinjuPoint);
    for (const r of rows) if (r.inside) out[r.i - 1] = true;
    return out;
  }

  function remember(key: string, items: Place[]): void {
    if (ttl <= 0) return;
    cache.delete(key);
    cache.set(key, { at: now(), items });
    while (cache.size > PLACE_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  return {
    providerName: opts.provider.name,

    async search(input: { q: string; near?: LatLng; limit: number }): Promise<PlaceSearchResponse> {
      const q = normalizePlaceQuery(input.q);
      const { near } = input;
      const bias = near ?? (await regionAnchor());
      const key = `${q}|${near ? gridKey(near) : `r${gridKey(bias)}`}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttl) {
        const items = hit.items.slice(0, input.limit);
        return {
          items: near
            ? items.map((place) => ({ ...place, distance_m: Math.round(distanceM(near, place)) }))
            : items,
          provider: opts.provider.name,
          cached: true,
        };
      }
      const raw = await withTimeout(opts.provider.search(q, bias, PLACE_LIMIT_MAX * 2), timeoutMs);
      const first = rankPlaces(q, raw, bias);
      let ranked = first.items;
      if (first.intent === 'NAME' && !hasNameMatch(q, raw)) {
        const again = retryQuery(q);
        if (again) {
          const more = await withTimeout(
            opts.provider.search(again, bias, PLACE_LIMIT_MAX * 2),
            timeoutMs,
          );
          ranked = mergeRetry(again, ranked, more);
        }
      }
      const inside = await inServiceArea(ranked);
      const items: Place[] = ranked
        .map((p, rank) => ({
          rank,
          place: {
            place_id: `poi:${opts.provider.name}:${p.id}`,
            name: p.name,
            address: p.address,
            lat: p.lat,
            lng: p.lng,
            category: p.category,
            in_service_area: inside[rank] ?? false,
            distance_m: near ? Math.round(distanceM(near, p)) : null,
          },
        }))
        .slice(0, PLACE_LIMIT_MAX)
        .map((x) => x.place);
      remember(key, items);
      return { items: items.slice(0, input.limit), provider: opts.provider.name, cached: false };
    },

    async reverse(point: LatLng): Promise<ReverseGeocodeResponse> {
      const addr = await withTimeout(opts.provider.reverse(point), timeoutMs);
      const [inside] = await inServiceArea([point]);
      return {
        label: addr.label,
        address: addr.address,
        lat: point.lat,
        lng: point.lng,
        in_service_area: inside ?? false,
      };
    },

    clearCache(): void {
      cache.clear();
    },
  };
}

export type PlaceService = ReturnType<typeof createPlaceService>;
