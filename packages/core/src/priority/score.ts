import type {
  EvidenceAttribute,
  EvidenceSourceType,
  PriorityCategory,
  PriorityPolicy,
  ReportCategory,
  VulnerabilityLevel,
} from '@modu/contracts';

export const PRIORITY_CATEGORIES = [
  'STAIRS_SLOPE',
  'DAMAGE_DISCONTINUITY',
  'HEAT_SHELTER',
] as const;

export const CATEGORY_ATTRIBUTES: Record<PriorityCategory, readonly EvidenceAttribute[]> = {
  STAIRS_SLOPE: ['STAIRS', 'SLOPE', 'KERB'],
  DAMAGE_DISCONTINUITY: [
    'DISCONTINUITY',
    'WIDTH',
    'SURFACE',
    'CONSTRUCTION',
    'PASSABLE',
    'TACTILE',
  ],
  HEAT_SHELTER: [],
};

export const CATEGORY_REPORT_TYPES: Record<PriorityCategory, readonly ReportCategory[]> = {
  STAIRS_SLOPE: ['STAIRS_STEP', 'STEEP_SLOPE', 'KERB_GAP'],
  DAMAGE_DISCONTINUITY: [
    'SIDEWALK_DAMAGE',
    'SIDEWALK_DISCONTINUITY',
    'CONSTRUCTION',
    'OBSTRUCTION',
    'TACTILE_PAVING',
    'RAMP_ELEVATOR_FAULT',
  ],
  HEAT_SHELTER: ['REST_FACILITY'],
};

export function priorityCategoryOf(type: ReportCategory): PriorityCategory | null {
  for (const c of PRIORITY_CATEGORIES) if (CATEGORY_REPORT_TYPES[c].includes(type)) return c;
  return null;
}

export function priorityCategoryOfAttribute(attribute: EvidenceAttribute): PriorityCategory | null {
  for (const c of PRIORITY_CATEGORIES) if (CATEGORY_ATTRIBUTES[c].includes(attribute)) return c;
  return null;
}

export const FIELD_SOURCES: readonly EvidenceSourceType[] = ['INSPECTION', 'FIELD_SURVEY'];
export const SECONDARY_SOURCES: readonly EvidenceSourceType[] = ['PUBLIC_DATA', 'OSM'];

export interface CategoryInputs {
  hasEvidence: boolean;
  fieldViolation: boolean;
  secondaryViolation: boolean;
  latestSeverity: 1 | 2 | 3 | null;
  inspected: boolean;
  reportCount: number;
}

export interface GroupInputs {
  categories: Record<PriorityCategory, CategoryInputs>;
  usageAvgDaily: number | null;
  usagePercentile: number | null;
  heatPercentile: number | null;
  greenPercentile: number | null;
  shelterNearby: boolean | null;
}

export const FACTOR_KEYS = [
  'defect_confirmed',
  'traffic_impact',
  'report_frequency',
  'usage_demand',
  'env_burden',
] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];

export interface Factor {
  value: number;
  points: number;
  missing: boolean;
}

export interface CategoryScore {
  category: PriorityCategory;
  score: number;
  level: VulnerabilityLevel;
  factors: Record<FactorKey, Factor>;
  report_count: number;
}

export type UsageDisplay =
  { kind: 'NONE' } | { kind: 'LOW' } | { kind: 'VALUE'; avg_daily: number };

export interface GroupScore {
  category: PriorityCategory | null;
  score: number;
  level: VulnerabilityLevel;
  categories: Record<PriorityCategory, CategoryScore>;
  usage: UsageDisplay;
}

export type PolicyCheck = { ok: true } | { ok: false; reason: 'weights_sum' | 'grade_cuts' };

export function validatePriorityPolicy(p: PriorityPolicy): PolicyCheck {
  const w = p.weights;
  const sum =
    w.defect_confirmed + w.traffic_impact + w.report_frequency + w.usage_demand + w.env_burden;
  if (Math.abs(sum - 100) > 1e-9) return { ok: false, reason: 'weights_sum' };
  const c = p.grade_cuts;
  if (!(c.caution > 0 && c.caution < c.high && c.high < c.very_high && c.very_high <= 100)) {
    return { ok: false, reason: 'grade_cuts' };
  }
  return { ok: true };
}

export function levelOf(score: number, cuts: PriorityPolicy['grade_cuts']): VulnerabilityLevel {
  if (score >= cuts.very_high) return 'VERY_HIGH';
  if (score >= cuts.high) return 'HIGH';
  if (score >= cuts.caution) return 'CAUTION';
  return 'GOOD';
}

export function usageDisplay(avgDaily: number | null, kMin: number): UsageDisplay {
  if (avgDaily === null) return { kind: 'NONE' };
  if (avgDaily < kMin) return { kind: 'LOW' };
  return { kind: 'VALUE', avg_daily: Math.round(avgDaily) };
}

export function usagePercentiles(avgByGroup: ReadonlyMap<string, number>): Map<string, number> {
  const values = [...avgByGroup.values()].sort((a, b) => a - b);
  const n = values.length;
  const out = new Map<string, number>();
  for (const [id, v] of avgByGroup) {
    if (n <= 1) {
      out.set(id, 0);
      continue;
    }
    let less = 0;
    while (less < n && values[less]! < v) less++;
    out.set(id, round3(less / (n - 1)));
  }
  return out;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function factor(weight: number, value: number | null): Factor {
  if (value === null) return { value: 0, points: 0, missing: true };
  const v = round3(clamp01(value));
  return { value: v, points: Math.round(weight * v * 10) / 10, missing: false };
}

export function scoreCategory(
  category: PriorityCategory,
  input: CategoryInputs,
  group: GroupInputs,
  policy: PriorityPolicy,
): CategoryScore {
  const w = policy.weights;
  const d = input.fieldViolation ? 1 : input.secondaryViolation ? 0.5 : 0;
  const i = input.latestSeverity !== null ? input.latestSeverity / 3 : d > 0 ? 0.5 : 0;
  const f = Math.min(1, input.reportCount / policy.report_saturation);
  const usage = usageDisplay(group.usageAvgDaily, policy.usage_k_min);
  const u = usage.kind === 'VALUE' ? (group.usagePercentile ?? 0) : null;
  let e: number | null = null;
  if (
    category === 'HEAT_SHELTER' &&
    group.heatPercentile !== null &&
    group.greenPercentile !== null
  ) {
    const bonus = group.shelterNearby === false ? policy.shelter_bonus : 0;
    e = Math.min(1, group.heatPercentile * (1 - group.greenPercentile) + bonus);
  }
  const factors: Record<FactorKey, Factor> = {
    defect_confirmed: factor(w.defect_confirmed, input.hasEvidence ? d : null),
    traffic_impact: factor(w.traffic_impact, input.latestSeverity !== null || d > 0 ? i : null),
    report_frequency: factor(w.report_frequency, input.reportCount > 0 ? f : null),
    usage_demand: factor(w.usage_demand, u),
    env_burden:
      category === 'HEAT_SHELTER'
        ? factor(w.env_burden, e)
        : { value: 0, points: 0, missing: true },
  };
  const tenths = FACTOR_KEYS.reduce((acc, k) => acc + Math.round(factors[k].points * 10), 0);
  const score = Math.min(100, tenths / 10);
  const noData = !input.hasEvidence && !input.inspected && input.reportCount === 0 && e === null;
  return {
    category,
    score: noData ? 0 : score,
    level: noData ? 'NO_DATA' : levelOf(score, policy.grade_cuts),
    factors,
    report_count: input.reportCount,
  };
}

export function scoreGroup(group: GroupInputs, policy: PriorityPolicy): GroupScore {
  const categories = Object.fromEntries(
    PRIORITY_CATEGORIES.map((c) => [c, scoreCategory(c, group.categories[c], group, policy)]),
  ) as Record<PriorityCategory, CategoryScore>;
  let best: CategoryScore | null = null;
  for (const c of PRIORITY_CATEGORIES) {
    const s = categories[c];
    if (s.level === 'NO_DATA') continue;
    if (!best || s.score > best.score) best = s;
  }
  return {
    category: best?.category ?? null,
    score: best?.score ?? 0,
    level: best?.level ?? 'NO_DATA',
    categories,
    usage: usageDisplay(group.usageAvgDaily, policy.usage_k_min),
  };
}

export const EMPTY_CATEGORY_INPUTS: CategoryInputs = {
  hasEvidence: false,
  fieldViolation: false,
  secondaryViolation: false,
  latestSeverity: null,
  inspected: false,
  reportCount: 0,
};
