import type { SubwayArrivalsRequest, SubwayArrivalsResponse } from '@modu/contracts';
import {
  groupSeoulSubwayArrivals,
  parseSeoulSubwayRows,
  seoulSubwayArrivalUrl,
  seoulSubwayQuery,
  SUBWAY_ARRIVALS_ERROR,
  SUBWAY_ARRIVALS_UNAVAILABLE,
} from '../seoul-subway.ts';
import { withProviderTimeout } from './provider-http.ts';

const CACHE_TTL_MS = 20_000;
const CACHE_MAX = 128;

export function createSubwayArrivalsSource(options: {
  apiKey?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const apiKey = options.apiKey?.trim();
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; data: Promise<readonly unknown[] | null> }>();

  async function load(station: string): Promise<readonly unknown[] | null> {
    if (!apiKey) return null;
    return withProviderTimeout(4_000, async (signal) => {
      const response = await request(seoulSubwayArrivalUrl(apiKey, station), {
        signal,
        redirect: 'error',
      });
      return response.ok ? parseSeoulSubwayRows(await response.json()) : null;
    });
  }

  return async (input: SubwayArrivalsRequest): Promise<SubwayArrivalsResponse> => {
    if (!apiKey) return { ...SUBWAY_ARRIVALS_UNAVAILABLE, status: 'unconfigured' };
    const query = seoulSubwayQuery(input);
    if (!query) return SUBWAY_ARRIVALS_UNAVAILABLE;
    const { station, lines } = query;

    const at = now();
    let cached = cache.get(station);
    if (!cached || cached.expires <= at) {
      cached = { expires: at + CACHE_TTL_MS, data: load(station).catch(() => null) };
      cache.delete(station);
      cache.set(station, cached);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    const rows = await cached.data;
    return rows ? groupSeoulSubwayArrivals(rows, station, lines, now()) : SUBWAY_ARRIVALS_ERROR;
  };
}
