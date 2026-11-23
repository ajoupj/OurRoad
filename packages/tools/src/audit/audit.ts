import type { ConstraintKey, LegacyWalkRouteResponse, WalkRouteResponse } from '@modu/contracts';
import { distToSegmentM, lineLengthM, projector, resample, type LngLat } from './geo.ts';
import type { SurveySegment } from './survey.ts';

export interface Thresholds {
  maxAbsSlopePct: number;
  maxKerbCm: number;
  minWidthM: number;
}

export interface OdPair {
  id: string;
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
  constraints: ConstraintKey[];
}

export interface Violation {
  segment_id: string;
  reason: 'PASSABLE' | 'CONSTRUCTION' | 'DISCONTINUITY' | 'STAIRS' | 'SLOPE' | 'KERB' | 'WIDTH';
}

export interface RouteCheck {
  rank: number;
  status: string;
  length_m: number;
  surveyed_ok_m: number;
  off_survey_m: number;
  expired_m: number;
  passable_unrecorded_m: number;
  missing_for_constraint_m: number;
  violation_m: number;
  violations: Violation[];
  api_unverified: boolean;
}

export interface AuditRow {
  pair_id: string;
  constraints: ConstraintKey[];
  routes: RouteCheck[];
  no_route_reason: string | null;
  reasonless_no_route: boolean;
  contract_break: string | null;
}

export const MATCH_RADIUS_M = 15;
export const STEP_M = 5;

const CONSTRAINT_FIELD: Record<string, Violation['reason']> = {
  AVOID_STAIRS: 'STAIRS',
  AVOID_STEEP_SLOPE: 'SLOPE',
  AVOID_KERB: 'KERB',
  AVOID_NARROW: 'WIDTH',
};

function segmentVerdict(
  s: SurveySegment,
  constraints: readonly ConstraintKey[],
  t: Thresholds,
  asOf: string,
): {
  kind: 'ok' | 'expired' | 'no_passable' | 'missing' | 'violation';
  reason?: Violation['reason'];
} {
  if (s.constructionUntil && s.constructionUntil >= asOf && s.constructionUntil >= s.surveyedDate)
    return { kind: 'violation', reason: 'CONSTRUCTION' };
  if (s.validUntil < asOf) return { kind: 'expired' };
  if (s.discontinuity === true) return { kind: 'violation', reason: 'DISCONTINUITY' };
  if (s.passable === false) return { kind: 'violation', reason: 'PASSABLE' };
  if (s.passable !== true) return { kind: 'no_passable' };
  for (const c of constraints) {
    const f = CONSTRAINT_FIELD[c];
    if (!f) continue;
    const v =
      f === 'STAIRS' ? s.stairs : f === 'SLOPE' ? s.slopePct : f === 'KERB' ? s.kerbCm : s.widthM;
    if (v === null) return { kind: 'missing' };
    const bad =
      f === 'STAIRS'
        ? v === true
        : f === 'SLOPE'
          ? Math.abs(v as number) > t.maxAbsSlopePct
          : f === 'KERB'
            ? (v as number) > t.maxKerbCm
            : (v as number) < t.minWidthM;
    if (bad) return { kind: 'violation', reason: f };
  }
  return { kind: 'ok' };
}

export function checkRoute(
  coords: readonly LngLat[],
  constraints: readonly ConstraintKey[],
  segments: readonly SurveySegment[],
  t: Thresholds,
  asOf: string,
  opts: { radiusM?: number; stepM?: number } = {},
): Omit<RouteCheck, 'rank' | 'status' | 'api_unverified'> {
  const radius = opts.radiusM ?? MATCH_RADIUS_M;
  const xy = projector(coords[0]?.[1] ?? 37.5);
  const out = {
    length_m: lineLengthM(coords),
    surveyed_ok_m: 0,
    off_survey_m: 0,
    expired_m: 0,
    passable_unrecorded_m: 0,
    missing_for_constraint_m: 0,
    violation_m: 0,
    violations: [] as Violation[],
  };
  const seen = new Set<string>();
  for (const { at, len } of resample(coords, opts.stepM ?? STEP_M)) {
    let best: SurveySegment | null = null;
    let bestD = Infinity;
    for (const s of segments) {
      const d = distToSegmentM(at, s.line[0]!, s.line[s.line.length - 1]!, xy);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (!best || bestD > radius) {
      out.off_survey_m += len;
      continue;
    }
    const v = segmentVerdict(best, constraints, t, asOf);
    if (v.kind === 'ok') out.surveyed_ok_m += len;
    else if (v.kind === 'expired') out.expired_m += len;
    else if (v.kind === 'no_passable') out.passable_unrecorded_m += len;
    else if (v.kind === 'missing') out.missing_for_constraint_m += len;
    else {
      out.violation_m += len;
      const key = `${best.id}:${v.reason}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.violations.push({ segment_id: best.id, reason: v.reason! });
      }
    }
  }
  return out;
}

export function auditResponse(
  pair: OdPair,
  res: LegacyWalkRouteResponse | WalkRouteResponse,
  segments: readonly SurveySegment[],
  t: Thresholds,
  asOf: string,
  opts: { radiusM?: number; stepM?: number } = {},
): AuditRow {
  const routes = res.routes.map((r) => ({
    rank: r.rank,
    status: r.status,
    api_unverified:
      r.unknown_segments.length > 0 || r.constraint_checks.some((c) => c.unknown_edge_groups !== 0),
    ...checkRoute(r.geometry.coordinates as LngLat[], pair.constraints, segments, t, asOf, opts),
  }));
  let contract_break: string | null = null;
  if (res.routes.length === 0 && res.no_route_reason === null)
    contract_break = 'no-route-without-reason';
  else if (res.no_route_reason === 'ONLY_UNVERIFIED' && res.unverified_summary === null)
    contract_break = 'only-unverified-without-summary';
  else if (res.routes.length > 0 && res.no_route_reason !== null)
    contract_break = 'routes-with-reason';
  return {
    pair_id: pair.id,
    constraints: pair.constraints,
    routes,
    no_route_reason: res.no_route_reason,
    reasonless_no_route: res.routes.length === 0 && res.no_route_reason === null,
    contract_break,
  };
}

export const VIOLATION_TOLERANCE_M = 3;

export interface AuditSummary {
  pairs: number;
  pairs_with_route: number;
  routes: number;
  violation_routes: number;
  api_unverified_routes: number;
  reasonless_no_route: number;
  contract_breaks: number;
  total_route_m: number;
  surveyed_ok_m: number;
  off_survey_m: number;
  expired_m: number;
  passable_unrecorded_m: number;
  missing_for_constraint_m: number;
  no_route_reasons: Record<string, number>;
}

export function summarize(rows: readonly AuditRow[], tolM = VIOLATION_TOLERANCE_M): AuditSummary {
  const routes = rows.flatMap((r) => r.routes);
  const sum = (k: keyof RouteCheck) => Math.round(routes.reduce((a, r) => a + (r[k] as number), 0));
  const reasons: Record<string, number> = {};
  for (const r of rows)
    if (r.no_route_reason) reasons[r.no_route_reason] = (reasons[r.no_route_reason] ?? 0) + 1;
  return {
    pairs: rows.length,
    pairs_with_route: rows.filter((r) => r.routes.length > 0).length,
    routes: routes.length,
    violation_routes: routes.filter((r) => r.violation_m > tolM).length,
    api_unverified_routes: routes.filter((r) => r.api_unverified).length,
    reasonless_no_route: rows.filter((r) => r.reasonless_no_route).length,
    contract_breaks: rows.filter((r) => r.contract_break).length,
    total_route_m: sum('length_m'),
    surveyed_ok_m: sum('surveyed_ok_m'),
    off_survey_m: sum('off_survey_m'),
    expired_m: sum('expired_m'),
    passable_unrecorded_m: sum('passable_unrecorded_m'),
    missing_for_constraint_m: sum('missing_for_constraint_m'),
    no_route_reasons: reasons,
  };
}

export const FORBIDDEN_PATTERNS = [
  /include_unverified/i,
  /show_unverified/i,
  /allow_unverified/i,
  /unverified_route/i,
  /미확인\s*(경로\s*)?(포함|보기)/,
];

export function scanForbidden(
  files: readonly { path: string; text: string }[],
): { path: string; pattern: string }[] {
  const hits: { path: string; pattern: string }[] = [];
  for (const f of files)
    for (const p of FORBIDDEN_PATTERNS)
      if (p.test(f.text)) hits.push({ path: f.path, pattern: String(p) });
  return hits;
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : '-');

export function rowsCsv(rows: readonly AuditRow[]): string {
  const head = [
    'pair_id',
    'constraints',
    'route_rank',
    'status',
    'length_m',
    'surveyed_ok_m',
    'off_survey_m',
    'expired_m',
    'passable_unrecorded_m',
    'missing_for_constraint_m',
    'violation_m',
    'violations',
    'api_unverified',
    'no_route_reason',
    'contract_break',
  ];
  const lines = [head.join(',')];
  for (const r of rows) {
    const base = [r.pair_id, r.constraints.join('|')];
    if (r.routes.length === 0)
      lines.push(
        [
          ...base,
          ...Array<string>(head.length - 4).fill(''),
          r.no_route_reason ?? '',
          r.contract_break ?? '',
        ].join(','),
      );
    for (const x of r.routes)
      lines.push(
        [
          ...base,
          x.rank,
          x.status,
          Math.round(x.length_m),
          Math.round(x.surveyed_ok_m),
          Math.round(x.off_survey_m),
          Math.round(x.expired_m),
          Math.round(x.passable_unrecorded_m),
          Math.round(x.missing_for_constraint_m),
          Math.round(x.violation_m),
          x.violations.map((v) => `${v.segment_id}:${v.reason}`).join('|'),
          x.api_unverified,
          '',
          r.contract_break ?? '',
        ].join(','),
      );
  }
  return `${lines.join('\n')}\n`;
}

export function summaryMarkdown(s: AuditSummary, forbiddenHits: number): string {
  return [
    `| 항목 | 값 | 목표 |`,
    `|---|---|---|`,
    `| OD 쌍 | ${s.pairs} | 20 이상(PROPOSED) |`,
    `| 경로가 나온 OD | ${s.pairs_with_route} (${pct(s.pairs_with_route, s.pairs)}) | 정보 |`,
    `| 추천 경로 수 | ${s.routes} | 정보 |`,
    `| **위반 추천**(현장 기록상 위반 구간 포함) | ${s.violation_routes} | 0 |`,
    `| **미확인 구간 포함 추천**(API 응답 기준) | ${s.api_unverified_routes} | 0 |`,
    `| **이유 없는 안내 불가** | ${s.reasonless_no_route} | 0 |`,
    `| 계약 어긋남(경로·이유·요약 짝) | ${s.contract_breaks} | 0 |`,
    `| 앱 소스의 '미확인 경로 보기·포함' 흔적 | ${forbiddenHits} | 0 |`,
    `| 추천 경로 총길이 | ${s.total_route_m} m | 정보 |`,
    `| 현장 기록으로 확인된 길이 | ${s.surveyed_ok_m} m (${pct(s.surveyed_ok_m, s.total_route_m)}) | 커버리지 |`,
    `| 현장 기록 밖(조사 안 된 곳) | ${s.off_survey_m} m | 정보 |`,
    `| 현장 기록 만료(12개월 지남) | ${s.expired_m} m | 정보 |`,
    `| 현장 기록에 통행 확인 없음(공공자료 확인 등) | ${s.passable_unrecorded_m} m | 정보 |`,
    `| 조건 확인 값이 기록에 없음 | ${s.missing_for_constraint_m} m | 정보 |`,
    `| 안내 불가 이유 분포 | ${
      Object.entries(s.no_route_reasons)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ') || '없음'
    } | 정보 |`,
  ].join('\n');
}
