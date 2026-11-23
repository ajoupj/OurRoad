import type {
  TransitJourney,
  TransitJourneyRequest,
  TransitJourneysResponse,
} from '@modu/contracts';
import { z } from 'zod';

const KAKAO_TRANSIT_URL = 'https://dapi.kakao.com/v2/routing/publictraffic';
const REQUEST_TIMEOUT_MS = 3_000;

const Seconds = z.number().int().nonnegative();
const Stop = z.object({ name: z.string() });

const KakaoRoute = z.object({
  properties: z.object({
    type: z.enum(['BUS', 'SUBWAY', 'BUS_AND_SUBWAY']),
    totalTime: Seconds.positive(),
    transfers: z.number().int().nonnegative(),
  }),
  steps: z
    .array(
      z.object({
        properties: z.object({
          type: z.enum(['WALKING', 'BUS', 'SUBWAY']),
          time: Seconds,
          stops: z.array(Stop).optional(),
          vehicles: z.array(Stop).optional(),
        }),
      }),
    )
    .min(1),
});

const KakaoResponse = z.object({
  status: z.enum(['OK', 'STARTNODES_NULL', 'ENDNODES_NULL', 'EQUAL_POINTS', 'NO_RESULTS']),
  routes: z.array(z.unknown()).optional(),
});

const minutes = (seconds: number) => Math.ceil(seconds / 60);
const unavailable = (): TransitJourneysResponse => ({ status: 'unavailable', journeys: [] });

function parseJourney(value: unknown, index: number): TransitJourney | null {
  const result = KakaoRoute.safeParse(value);
  if (!result.success) return null;

  const { properties, steps } = result.data;
  const hasBus = steps.some((step) => step.properties.type === 'BUS');
  const hasSubway = steps.some((step) => step.properties.type === 'SUBWAY');
  const mode = hasBus && hasSubway ? 'BUS_AND_SUBWAY' : hasBus ? 'BUS' : 'SUBWAY';
  if ((!hasBus && !hasSubway) || mode !== properties.type) return null;

  const walkingSeconds = steps.reduce(
    (seconds, step) => seconds + (step.properties.type === 'WALKING' ? step.properties.time : 0),
    0,
  );
  if (walkingSeconds > properties.totalTime) return null;

  return {
    id: `kakao-${index}`,
    mode,
    total_min: minutes(properties.totalTime),
    walking_min: minutes(walkingSeconds),
    transfers: properties.transfers,
    legs: steps.map(({ properties: step }) => ({
      mode: step.type,
      label: step.vehicles?.[0]?.name || null,
      from: step.stops?.[0]?.name || null,
      to: step.stops?.at(-1)?.name || null,
      duration_min: minutes(step.time),
    })),
  };
}

export type TransitJourneySource = (
  request: TransitJourneyRequest,
) => Promise<TransitJourneysResponse>;

export function createKakaoJourneySource(opts: {
  restKey: string;
  fetch?: typeof fetch;
}): TransitJourneySource {
  const request = opts.fetch ?? fetch;
  return async ({ origin, destination }) => {
    const url = new URL(KAKAO_TRANSIT_URL);
    url.search = new URLSearchParams({
      start_x: String(origin.lng),
      start_y: String(origin.lat),
      end_x: String(destination.lng),
      end_y: String(destination.lat),
    }).toString();

    try {
      const response = await request(url, {
        headers: { Authorization: `KakaoAK ${opts.restKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) return unavailable();
      const result = KakaoResponse.safeParse(await response.json());
      if (!result.success) return unavailable();
      if (result.data.status !== 'OK') return { status: 'ok', journeys: [] };
      const routes = result.data.routes;
      if (!routes) return unavailable();
      const journeys = routes.map(parseJourney).filter((journey) => journey !== null);
      if (routes.length > 0 && journeys.length === 0) return unavailable();
      return { status: 'ok', journeys: journeys.sort((a, b) => a.total_min - b.total_min) };
    } catch {
      return unavailable();
    }
  };
}
