import {
  nonSpaceLength,
  PlaceSearchRequest,
  PlaceSearchResponse,
  ReverseGeocodeRequest,
  ReverseGeocodeResponse,
} from '@modu/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { ProblemError, sendProblem } from '../platform/problem.ts';
import { ProviderError } from './provider.ts';
import type { PlaceService } from './service.ts';

async function rejectQueryString(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  if (req.url.includes('?')) {
    return sendProblem(req, reply, 'validation-failed', {
      errors: [
        {
          path: 'query',
          code: 'query_string_not_allowed',
          message: 'Send q, lat and lng in the JSON body.',
        },
      ],
    });
  }
}

function toProblem(err: unknown): never {
  if (err instanceof ProviderError) {
    throw new ProblemError(err.kind === 'timeout' ? 'upstream-timeout' : 'upstream-unavailable');
  }
  throw err;
}

export function registerPlaceRoutes(ctx: ServerContext, places: PlaceService): void {
  const { app, requireDevice, rateLimit } = ctx;
  const guards = [requireDevice, rateLimit(LIMITS['API-002-003'])];

  app.post(
    '/v1/places/search',
    {
      schema: { body: PlaceSearchRequest, response: { 200: PlaceSearchResponse } },
      onRequest: guards,
      preValidation: rejectQueryString,
    },
    async (req) => {
      const body = req.body as PlaceSearchRequest;
      const near =
        body.lat !== undefined && body.lng !== undefined
          ? { lat: body.lat, lng: body.lng }
          : undefined;
      const res = await places.search({ q: body.q, near, limit: body.limit }).catch(toProblem);
      req.log.info(
        { q_len: nonSpaceLength(body.q), results: res.items.length, cached: res.cached },
        'place search',
      );
      return res;
    },
  );

  app.post(
    '/v1/places/reverse',
    {
      schema: { body: ReverseGeocodeRequest, response: { 200: ReverseGeocodeResponse } },
      onRequest: guards,
      preValidation: rejectQueryString,
    },
    async (req) => {
      const body = req.body as ReverseGeocodeRequest;
      return places.reverse({ lat: body.lat, lng: body.lng }).catch(toProblem);
    },
  );
}
