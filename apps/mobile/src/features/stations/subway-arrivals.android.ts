import type { SubwayArrivalsRequest, SubwayArrivalsResponse } from '@modu/contracts';
import {
  groupSeoulSubwayArrivals,
  parseSeoulSubwayRows,
  seoulSubwayArrivalUrl,
  seoulSubwayQuery,
  SUBWAY_ARRIVALS_ERROR,
  SUBWAY_ARRIVALS_UNAVAILABLE,
} from '@modu/nav-core';
import { requireOptionalNativeModule } from 'expo';
import { fetch } from 'expo/fetch';
import { fetchSubwayArrivalsFromServer } from './stations.ts';

const nativeSubway = requireOptionalNativeModule<{ getApiKey(): string | null }>(
  'OurRoadSeoulSubway',
);

export async function fetchSubwayArrivals(
  input: SubwayArrivalsRequest,
  signal: AbortSignal,
): Promise<SubwayArrivalsResponse> {
  if (signal.aborted) return SUBWAY_ARRIVALS_ERROR;
  const apiKey = nativeSubway?.getApiKey();
  if (!apiKey) return fetchSubwayArrivalsFromServer(input, signal);

  const query = seoulSubwayQuery(input);
  if (!query) return SUBWAY_ARRIVALS_UNAVAILABLE;

  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 4_000);
  const canceled = new Promise<never>((_, reject) => {
    request.signal.addEventListener('abort', () => reject(new Error('subway request aborted')), {
      once: true,
    });
  });
  const receive = async () => {
    const response = await fetch(seoulSubwayArrivalUrl(apiKey, query.station), {
      credentials: 'omit',
      redirect: 'error',
      signal: request.signal,
    });
    const rows = response.ok ? parseSeoulSubwayRows(await response.json()) : null;
    return rows ? groupSeoulSubwayArrivals(rows, query.station, query.lines, Date.now()) : null;
  };
  try {
    const direct = await Promise.race([receive(), canceled]);
    if (signal.aborted) return SUBWAY_ARRIVALS_ERROR;
    if (direct) return direct;
  } catch {
    // A failed direct lookup can still be served by the app's API.
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }

  if (signal.aborted) return SUBWAY_ARRIVALS_ERROR;
  try {
    const response = await fetchSubwayArrivalsFromServer(input, signal);
    // An unconfigured backup must not disable retries of the direct provider.
    return signal.aborted || response.status === 'unconfigured' ? SUBWAY_ARRIVALS_ERROR : response;
  } catch {
    return SUBWAY_ARRIVALS_ERROR;
  }
}
