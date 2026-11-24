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
  const apiKey = nativeSubway?.getApiKey();
  if (!apiKey) return fetchSubwayArrivalsFromServer(input, signal);

  const query = seoulSubwayQuery(input);
  if (!query) return SUBWAY_ARRIVALS_UNAVAILABLE;
  if (signal.aborted) return SUBWAY_ARRIVALS_ERROR;

  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 4_000);
  try {
    const response = await fetch(seoulSubwayArrivalUrl(apiKey, query.station), {
      credentials: 'omit',
      redirect: 'error',
      signal: request.signal,
    });
    const rows = response.ok ? parseSeoulSubwayRows(await response.json()) : null;
    return rows
      ? groupSeoulSubwayArrivals(rows, query.station, query.lines, Date.now())
      : SUBWAY_ARRIVALS_ERROR;
  } catch {
    return SUBWAY_ARRIVALS_ERROR;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
