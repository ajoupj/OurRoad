import {
  LegacyTransitPlansResponse,
  LegacyWalkRoute,
  LegacyWalkRouteResponse,
  TransitPlansResponse,
  WalkRoute,
  WalkRouteResponse,
  type PreferenceKey,
  type RouteLevel,
  type ValidationIssue,
} from '@modu/contracts';
import { z } from 'zod';
import { ApiError, type ApiClient } from '../../api/client.ts';

const LEGACY_ROUTE_LEVEL: RouteLevel = 'ADVANCED';
const LEGACY_PREFERENCES = new Set<PreferenceKey>([
  'HEAT_REFERENCE',
  'PREFER_GREEN',
  'PREFER_REST',
]);

function adaptLegacyWalkRoute(route: LegacyWalkRoute): WalkRoute {
  return WalkRoute.parse({
    ...route,
    verified_ratio: 1,
    unverified_spans: [],
    condition_violations: [],
    connectors: [],
  });
}

export const CompatibleWalkRoute = z.union([
  WalkRoute,
  LegacyWalkRoute.transform(adaptLegacyWalkRoute),
]);

export const CompatibleWalkRouteResponse = z.union([
  WalkRouteResponse,
  LegacyWalkRouteResponse.transform((response) => ({
    ...response,
    requested_level: LEGACY_ROUTE_LEVEL,
    level: LEGACY_ROUTE_LEVEL,
    fallback: [],
    conditions_relaxed: false,
    handoff: null,
    routes: response.routes.map(adaptLegacyWalkRoute),
  })),
]);

export const CompatibleTransitPlansResponse = z.union([
  TransitPlansResponse,
  LegacyTransitPlansResponse.transform((response) => ({
    ...response,
    plans: response.plans.map((plan) => ({
      ...plan,
      access_walk: plan.access_walk ? adaptLegacyWalkRoute(plan.access_walk) : null,
      egress_walk: plan.egress_walk ? adaptLegacyWalkRoute(plan.egress_walk) : null,
      transfer: plan.transfer
        ? {
            ...plan.transfer,
            walk: plan.transfer.walk ? adaptLegacyWalkRoute(plan.transfer.walk) : null,
          }
        : null,
    })),
  })),
]);

type RouteOptions = {
  level?: RouteLevel | undefined;
  pace?: 'NORMAL' | 'TIRED' | undefined;
  preferences?: PreferenceKey[] | undefined;
  min_width_m?: number | undefined;
};

export function legacyRouteBody<T extends RouteOptions>(body: T) {
  const { level: _level, pace: _pace, min_width_m, preferences, ...common } = body;
  // Legacy routing cannot check a custom required width.
  if (min_width_m !== undefined) return null;
  return {
    ...common,
    ...(preferences
      ? { preferences: preferences.filter((pref) => LEGACY_PREFERENCES.has(pref)) }
      : {}),
  };
}

type CompatibleRequest = {
  preferences?: PreferenceKey[] | undefined;
  radius_m?: number | undefined;
};

function legacyValidationIssue(
  issue: ValidationIssue,
  body: CompatibleRequest,
  legacyBody: CompatibleRequest,
): boolean {
  if (issue.code === 'unrecognized_keys') {
    return Object.hasOwn(body, issue.path) && !Object.hasOwn(legacyBody, issue.path);
  }
  if (issue.code === 'too_big' && issue.path === 'radius_m') {
    return (
      body.radius_m !== undefined &&
      legacyBody.radius_m !== undefined &&
      body.radius_m > legacyBody.radius_m
    );
  }
  if (issue.code === 'too_big' && issue.path === 'preferences') {
    return (body.preferences?.length ?? 0) > 6 && (legacyBody.preferences?.length ?? 0) <= 6;
  }
  const prefIndex = /^preferences\.(\d+)$/.exec(issue.path)?.[1];
  const pref = prefIndex === undefined ? undefined : body.preferences?.[Number(prefIndex)];
  return issue.code === 'invalid_value' && pref !== undefined && !LEGACY_PREFERENCES.has(pref);
}

export async function postWithLegacySupport<S extends z.ZodType>(
  client: ApiClient,
  path: string,
  body: object,
  schema: S,
  legacyBody: object | null,
  signal?: AbortSignal,
): Promise<z.infer<S>> {
  try {
    return await client.post(path, body, schema, signal);
  } catch (error) {
    if (
      signal?.aborted ||
      legacyBody === null ||
      !(error instanceof ApiError) ||
      error.status !== 422 ||
      error.slug !== 'validation-failed' ||
      error.issues.length === 0 ||
      !error.issues.every((issue) => legacyValidationIssue(issue, body, legacyBody))
    ) {
      throw error;
    }
    return client.post(path, legacyBody, schema, signal);
  }
}
