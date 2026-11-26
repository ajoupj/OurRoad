import {
  PREFERENCE_DETOUR_CAP,
  TIRED_DETOUR_CAP,
  type PreferenceKey,
  type WalkRoute,
} from '@modu/contracts';
import type { OfflineWalkingGraph } from './pack.ts';

type EdgePart = { edge: number; from: number; to: number };
type Metric = 'worldcover' | 'model' | 'shade';
type EdgeEnvironment = ReturnType<OfflineWalkingGraph['edgeEnvironment']>;

export function knownCover(percent: number | undefined): number | undefined {
  return percent !== undefined && percent >= 0 && percent <= 100 ? percent : undefined;
}

export function edgeGreenCover(environment: EdgeEnvironment): number | undefined {
  return knownCover(environment?.model) ?? knownCover(environment?.worldcover);
}

export function environmentForEdges(
  graph: OfflineWalkingGraph,
  parts: readonly EdgePart[],
): WalkRoute['environment'] {
  let total = 0;
  const known = { worldcover: 0, model: 0, shade: 0 };
  const weighted = { worldcover: 0, model: 0, shade: 0 };
  const metrics: readonly Metric[] = ['worldcover', 'model', 'shade'];
  for (const { edge, from, to } of parts) {
    if (from === to) continue;
    const estimates = graph.edgeEnvironment(edge);
    if (!estimates) return null;
    const length = graph.edgeLengthM(edge) * Math.abs(to - from);
    total += length;
    for (const metric of metrics) {
      const value = knownCover(estimates[metric]);
      if (value === undefined) continue;
      known[metric] += length;
      weighted[metric] += length * value;
    }
  }
  if (total === 0) return null;
  const percent = (metric: Metric) =>
    known[metric] >= total - 1e-6 ? Math.round(weighted[metric] / total) : undefined;
  const model = percent('model');
  const green = model ?? percent('worldcover');
  const shade = percent('shade');
  if (green === undefined && shade === undefined) return null;
  return {
    heat_percentile: null,
    green_percentile: null,
    lst_observed_date: null,
    ndvi_observed_date: null,
    note_key: 'env.reference_only',
    ranking_applied: false,
    shade_percent: shade ?? null,
    shade_percentile: null,
    canopy_percent: null,
    canopy_observed_date: null,
    hot_spans: [],
    ...(green === undefined
      ? {}
      : {
          green_cover_percent: green,
          green_cover_source: model === undefined ? 'ESA_WORLDCOVER' : 'LANDCOVER_MODEL',
        }),
  };
}

export function prioritizePreferredRoutes(
  routes: WalkRoute[],
  preferences: readonly PreferenceKey[],
  tired: boolean,
  additionalScores: ReadonlyMap<string, number>,
): WalkRoute[] {
  const green = preferences.includes('PREFER_GREEN');
  const shade = preferences.includes('PREFER_SHADE');
  const fewCrossings = preferences.includes('PREFER_FEW_CROSSINGS');
  const hasAdditional = [...additionalScores.values()].some((score) => score !== 0);
  const baseline = routes[0];
  if (!baseline || routes.length < 2 || (!green && !shade && !fewCrossings && !hasAdditional))
    return routes;

  const environmentScore = (env: WalkRoute['environment']) => {
    if (
      !env ||
      (green &&
        (env.green_cover_percent === undefined ||
          env.green_cover_source !== baseline.environment?.green_cover_source)) ||
      (shade && (env.shade_percent === null || env.shade_percent === undefined))
    ) {
      return null;
    }
    return (green ? (env.green_cover_percent ?? 0) : 0) + (shade ? (env.shade_percent ?? 0) : 0);
  };

  const baselineEnvironmentScore = green || shade ? environmentScore(baseline.environment) : null;
  if (baselineEnvironmentScore === null && !fewCrossings && !hasAdditional) return routes;

  const score = (route: WalkRoute) => {
    const environment = baselineEnvironmentScore === null ? 0 : environmentScore(route.environment);
    if (environment === null) return null;
    const additional = additionalScores.get(route.route_id) ?? 0;
    if (!fewCrossings) return environment + additional;
    const crossings = route.maneuvers.filter((maneuver) => maneuver.type === 'CROSSING').length;
    return environment + additional + 100 / (1 + crossings);
  };
  const baselineScore = score(baseline)!;
  const fastest = Math.min(...routes.map((route) => route.duration_s));
  const detourCap = tired ? TIRED_DETOUR_CAP : PREFERENCE_DETOUR_CAP;
  let preferred: WalkRoute | null = null;
  let bestScore = baselineScore;
  for (const route of routes.slice(1)) {
    if (route.duration_s > fastest * (1 + detourCap)) continue;
    const candidateScore = score(route);
    if (
      candidateScore !== null &&
      (candidateScore > bestScore ||
        (candidateScore === bestScore && preferred && route.duration_s < preferred.duration_s))
    ) {
      preferred = route;
      bestScore = candidateScore;
    }
  }
  if (!preferred) return routes;
  const preferredEnvironment = preferred.environment;
  const improvedEnvironment =
    baselineEnvironmentScore !== null &&
    (environmentScore(preferredEnvironment) ?? 0) > baselineEnvironmentScore;
  const recommended =
    improvedEnvironment && preferredEnvironment
      ? { ...preferred, environment: { ...preferredEnvironment, ranking_applied: true } }
      : preferred;
  return [recommended, ...routes.filter((route) => route !== preferred)].map((route, index) => ({
    ...route,
    rank: index + 1,
  }));
}
