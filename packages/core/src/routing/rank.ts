import { PREFERENCE_DETOUR_CAP, type PreferenceKey } from '@modu/contracts';

export { PREFERENCE_DETOUR_CAP, TIRED_DETOUR_CAP } from '@modu/contracts';

export const WALKING_SPEED_MPS = 1.0;
export const CROSSING_DELAY_S = 20;
export const DURATION_TIE_RATIO = 0.1;

export const REST_SPACING_FULL_M = 300;
export const REST_SPACING_CAP_M = 800;
export const TIRED_SPEED_FACTOR = 0.8;
export const WHEELCHAIR_WIDTH_MARGIN_M = 0.3;

export interface RankCandidate {
  index: number;
  durationS: number;
  preferenceScore: number;
  pavedRatio: number;
}

export function estimateDurationS(
  distanceM: number,
  crossingCount: number,
  speedMps: number = WALKING_SPEED_MPS,
): number {
  return distanceM / speedMps + crossingCount * CROSSING_DELAY_S;
}

export interface PreferenceInput {
  preferences: readonly PreferenceKey[];
  envRankingEnabled: boolean;
  restCount: number;
  greenPercentile: number | null;
  heatPercentile: number | null;
  shadePercentile?: number | null;
  restMaxGapM?: number | null;
  tactileRatio?: number;
  maxSlopePct?: number | null;
  slopeLimitPct?: number;
  crossingCount?: number;
  smoothRatio?: number;
}

export function restSpacingScore(maxGapM: number | null | undefined): number {
  if (maxGapM === null || maxGapM === undefined || !Number.isFinite(maxGapM)) return 0;
  if (maxGapM <= REST_SPACING_FULL_M) return 1;
  if (maxGapM >= REST_SPACING_CAP_M) return 0;
  return 1 - (maxGapM - REST_SPACING_FULL_M) / (REST_SPACING_CAP_M - REST_SPACING_FULL_M);
}

export function gentleScore(maxSlopePct: number | null | undefined, limitPct: number): number {
  if (!(limitPct > 0)) return 0;
  const slope =
    maxSlopePct === null || maxSlopePct === undefined ? limitPct : Math.abs(maxSlopePct);
  return Math.max(0, 1 - Math.min(slope, limitPct) / limitPct);
}

export function maxRestGapM(restDistancesM: readonly number[], totalM: number): number {
  const stops = [
    0,
    ...restDistancesM.filter((d) => d > 0 && d < totalM).sort((a, b) => a - b),
    totalM,
  ];
  let gap = 0;
  for (let i = 1; i < stops.length; i++) gap = Math.max(gap, stops[i]! - stops[i - 1]!);
  return gap;
}

export function preferenceScore(p: PreferenceInput): number {
  const on = new Set(p.preferences);
  let score = 0;
  if (on.has('PREFER_REST')) score += p.restCount;
  if (on.has('PREFER_REST_SPACING')) score += restSpacingScore(p.restMaxGapM);
  if (on.has('PREFER_TACTILE')) score += clamp01(p.tactileRatio ?? 0);
  if (on.has('PREFER_GENTLE')) score += gentleScore(p.maxSlopePct, p.slopeLimitPct ?? 0);
  if (on.has('PREFER_FEW_CROSSINGS')) score += 1 / (1 + Math.max(0, p.crossingCount ?? 0));
  if (on.has('PREFER_SMOOTH')) score += clamp01(p.smoothRatio ?? 0);
  if (p.envRankingEnabled) {
    if (on.has('PREFER_GREEN') && p.greenPercentile !== null) score += p.greenPercentile;
    if (on.has('HEAT_REFERENCE') && p.heatPercentile !== null) score += 1 - p.heatPercentile;
    if (on.has('PREFER_SHADE') && p.shadePercentile !== null && p.shadePercentile !== undefined)
      score += clamp01(p.shadePercentile);
  }
  return score;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

const SCORE_EPS = 1e-9;

function pickBest(pool: readonly RankCandidate[]): RankCandidate {
  const top = Math.max(...pool.map((c) => c.preferenceScore));
  const byScore = pool.filter((c) => c.preferenceScore >= top - SCORE_EPS);
  const fastest = Math.min(...byScore.map((c) => c.durationS));
  const tied = byScore.filter((c) => c.durationS <= fastest * (1 + DURATION_TIE_RATIO));
  return [...tied].sort(
    (a, b) => b.pavedRatio - a.pavedRatio || a.durationS - b.durationS || a.index - b.index,
  )[0]!;
}

export function rankRoutes(
  candidates: readonly RankCandidate[],
  opts: { detourCap?: number } = {},
): number[] {
  if (candidates.length === 0) return [];
  const cap = opts.detourCap ?? PREFERENCE_DETOUR_CAP;
  const shortest = Math.min(...candidates.map((c) => c.durationS));
  const order: number[] = [];
  let remaining = [...candidates];
  while (remaining.length > 0) {
    const pool =
      order.length === 0 ? remaining.filter((c) => c.durationS <= shortest * (1 + cap)) : remaining;
    const best = pickBest(pool);
    order.push(best.index);
    remaining = remaining.filter((c) => c !== best);
  }
  return order;
}
