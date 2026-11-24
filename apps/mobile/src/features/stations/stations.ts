import {
  STATION_NEARBY_RADIUS,
  StationsNearbyResponse,
  SubwayArrivalsResponse,
  type StationElevator,
  type StationGuide,
  type StationTransfer,
  type SubwayArrivalsRequest,
} from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { api, type ApiClient } from '../../api/client.ts';
import { fetchDirectSubwayArrivals } from '../../api/direct-transit.ts';
import { usesDirectNativeApi } from '../../api/runtime.ts';

export const fetchSubwayArrivals = (input: SubwayArrivalsRequest, signal: AbortSignal) =>
  usesDirectNativeApi
    ? fetchDirectSubwayArrivals(input, signal)
    : api.post('/v1/stations/arrivals', input, SubwayArrivalsResponse, signal);

export const fetchNearbyStations = (
  p: { lat: number; lng: number },
  client: ApiClient = api,
  options: { radiusM?: number; signal?: AbortSignal } = {},
) =>
  client.post(
    '/v1/stations/nearby',
    {
      center: { type: 'Point', coordinates: [p.lng, p.lat] },
      radius_m: options.radiusM ?? STATION_NEARBY_RADIUS.default,
    },
    StationsNearbyResponse,
    options.signal,
  );

const seen = new Map<string, StationGuide>();
const MAX = 20;

export const stationSession = {
  put(items: readonly StationGuide[]) {
    for (const s of items) {
      seen.delete(s.station_id);
      seen.set(s.station_id, s);
    }
    while (seen.size > MAX) seen.delete(seen.keys().next().value!);
  },
  find: (id: string) => seen.get(id) ?? null,
  reset() {
    seen.clear();
  },
};

export function elevatorText(e: StationElevator): {
  title: string;
  detail: string;
  speech: string;
} {
  const title = e.exit_no ? t('station.exit', { n: e.exit_no }) : t('station.inside');
  const speech =
    e.floor_from && e.floor_to
      ? t('station.elevator_speech', { title, from: e.floor_from, to: e.floor_to, loc: e.location })
      : t('station.elevator_speech_nofloor', { title, loc: e.location });
  return { title, detail: e.location, speech };
}

export function transferTitle(x: StationTransfer): { screen: string; speech: string } {
  return {
    screen: t('station.transfer_title', { from: x.from, to: x.to }),
    speech: tSpeech('station.transfer_title', { from: x.from, to: x.to }),
  };
}

export function stepText(i: number, text: string): { screen: string; speech: string } {
  return {
    screen: t('station.step', { i, text }),
    speech: tSpeech('station.step', { i, text }),
  };
}
